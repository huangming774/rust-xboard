use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use serde::Deserialize;

use crate::error::{AppError, AppResult};
use crate::settings::SettingService;

type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Canonical captcha action for `POST /passport/comm/sendEmailVerify`.
pub const CAPTCHA_ACTION_SEND_CODE: &str = "send_code";
/// Canonical captcha action for `POST /passport/auth/register`.
pub const CAPTCHA_ACTION_REGISTER: &str = "register";

/// Captcha tokens extracted from an incoming Guest/Passport request.
#[derive(Debug, Clone, Default)]
pub struct CaptchaPayload {
    pub turnstile_token: Option<String>,
    pub recaptcha_data: Option<String>,
    pub recaptcha_v3_token: Option<String>,
    pub remote_ip: Option<String>,
    /// Expected action tag (e.g. `CAPTCHA_ACTION_SEND_CODE`, `CAPTCHA_ACTION_REGISTER`),
    /// enforced strictly on reCAPTCHA v3 and whenever present on Turnstile.
    pub expected_action: Option<String>,
}

/// Outcome returned by a remote Captcha verification API.
#[derive(Debug, Clone, Default)]
pub struct CaptchaRemoteResult {
    pub success: bool,
    /// Score in basis points (`0..=10000`, where `5000` represents `0.50`) for reCAPTCHA v3.
    pub score_bps: Option<u32>,
    /// Verified hostname returned by Turnstile / Google reCAPTCHA `siteverify`.
    pub hostname: Option<String>,
    /// Verified action tag returned by Turnstile / Google reCAPTCHA v3 `siteverify`.
    pub action: Option<String>,
}

/// Remote HTTP adapter trait for Turnstile and Google reCAPTCHA v2/v3.
pub trait CaptchaProvider: Send + Sync {
    fn verify_turnstile<'a>(
        &'a self,
        secret: &'a str,
        token: &'a str,
        remote_ip: Option<&'a str>,
    ) -> BoxFuture<'a, AppResult<CaptchaRemoteResult>>;

    fn verify_recaptcha<'a>(
        &'a self,
        secret: &'a str,
        token: &'a str,
        remote_ip: Option<&'a str>,
    ) -> BoxFuture<'a, AppResult<CaptchaRemoteResult>>;
}

#[derive(Debug, Deserialize)]
struct SiteVerifyResponse {
    #[serde(default)]
    success: bool,
    /// Parsed via `serde_json::Number` string representation to avoid float arithmetic in business logic.
    score: Option<serde_json::Number>,
    hostname: Option<String>,
    action: Option<String>,
}

/// Normalizes a raw hostname or URL (`https://Panel.Example.com:8443/path` or `panel.example.com.`)
/// into a lowercase host string without brackets or trailing dot.
pub fn extract_expected_host(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = if trimmed.contains("://") {
        url::Url::parse(trimmed).ok()?
    } else {
        url::Url::parse(&format!("https://{trimmed}")).ok()?
    };
    let host = parsed.host_str()?;
    normalize_hostname(host)
}

fn normalize_hostname(raw: &str) -> Option<String> {
    let stripped = raw
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.');
    if stripped.is_empty() {
        return None;
    }
    Some(stripped.to_ascii_lowercase())
}

fn verify_hostname(expected_host: Option<&str>, actual_hostname: Option<&str>) -> AppResult<()> {
    let Some(expected) = expected_host else {
        return Ok(());
    };
    let actual = actual_hostname.and_then(normalize_hostname);
    if actual.as_deref() != Some(expected) {
        return Err(AppError::business(400, 400001, "Invalid code is incorrect"));
    }
    Ok(())
}

fn verify_action(
    expected_action: Option<&str>,
    actual_action: Option<&str>,
    require_present: bool,
) -> AppResult<()> {
    let Some(expected) = expected_action.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(());
    };
    let actual = actual_action.map(str::trim).filter(|s| !s.is_empty());
    match actual {
        Some(act) if act == expected => Ok(()),
        Some(_) => Err(AppError::business(400, 400001, "Invalid code is incorrect")),
        None if require_present => {
            Err(AppError::business(400, 400001, "Invalid code is incorrect"))
        }
        None => Ok(()),
    }
}

/// Parses a decimal string like `"0.5"` or `"0.75"` into basis points (`0..=10000`, `1.0` = `10000`)
/// using pure integer arithmetic.
pub fn parse_decimal_to_bps(raw: &str, default_bps: u32) -> u32 {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return default_bps;
    }
    let Some((whole_str, frac_str)) = trimmed.split_once('.') else {
        return trimmed
            .parse::<u32>()
            .ok()
            .map(|w| w.saturating_mul(10_000))
            .unwrap_or(default_bps);
    };
    let Ok(whole) = whole_str.parse::<u32>() else {
        return default_bps;
    };
    let mut padded = String::with_capacity(4);
    for ch in frac_str.chars().take(4) {
        if !ch.is_ascii_digit() {
            return default_bps;
        }
        padded.push(ch);
    }
    while padded.len() < 4 {
        padded.push('0');
    }
    let frac = padded.parse::<u32>().unwrap_or(0);
    whole.saturating_mul(10_000).saturating_add(frac)
}

/// Production Captcha verifier sharing a single pooled `reqwest::Client` (`rustls`).
#[derive(Clone)]
pub struct ReqwestCaptchaProvider {
    client: reqwest::Client,
}

impl ReqwestCaptchaProvider {
    pub fn new(client: reqwest::Client) -> Self {
        Self { client }
    }

    pub fn with_default_client() -> AppResult<Self> {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .map_err(|err| {
                AppError::Internal(anyhow::anyhow!("Failed to build reqwest client: {err}"))
            })?;
        Ok(Self { client })
    }
}

impl CaptchaProvider for ReqwestCaptchaProvider {
    fn verify_turnstile<'a>(
        &'a self,
        secret: &'a str,
        token: &'a str,
        remote_ip: Option<&'a str>,
    ) -> BoxFuture<'a, AppResult<CaptchaRemoteResult>> {
        Box::pin(async move {
            let mut form = vec![("secret", secret), ("response", token)];
            if let Some(ip) = remote_ip {
                form.push(("remoteip", ip));
            }
            let resp = self
                .client
                .post("https://challenges.cloudflare.com/turnstile/v0/siteverify")
                .form(&form)
                .send()
                .await
                .map_err(|err| {
                    AppError::Internal(anyhow::anyhow!("Turnstile verification HTTP error: {err}"))
                })?;

            let parsed: SiteVerifyResponse = resp.json().await.map_err(|err| {
                AppError::Internal(anyhow::anyhow!("Turnstile JSON decode error: {err}"))
            })?;

            Ok(CaptchaRemoteResult {
                success: parsed.success,
                score_bps: None,
                hostname: parsed.hostname,
                action: parsed.action,
            })
        })
    }

    fn verify_recaptcha<'a>(
        &'a self,
        secret: &'a str,
        token: &'a str,
        remote_ip: Option<&'a str>,
    ) -> BoxFuture<'a, AppResult<CaptchaRemoteResult>> {
        Box::pin(async move {
            let mut form = vec![("secret", secret), ("response", token)];
            if let Some(ip) = remote_ip {
                form.push(("remoteip", ip));
            }
            let resp = self
                .client
                .post("https://www.google.com/recaptcha/api/siteverify")
                .form(&form)
                .send()
                .await
                .map_err(|err| {
                    AppError::Internal(anyhow::anyhow!("reCAPTCHA verification HTTP error: {err}"))
                })?;

            let parsed: SiteVerifyResponse = resp.json().await.map_err(|err| {
                AppError::Internal(anyhow::anyhow!("reCAPTCHA JSON decode error: {err}"))
            })?;

            let score_bps = parsed
                .score
                .as_ref()
                .map(|num| parse_decimal_to_bps(&num.to_string(), 0));

            Ok(CaptchaRemoteResult {
                success: parsed.success,
                score_bps,
                hostname: parsed.hostname,
                action: parsed.action,
            })
        })
    }
}

/// Human verification service aligned 1:1 with `App\Services\CaptchaService`.
#[derive(Clone)]
pub struct CaptchaService {
    settings: SettingService,
    provider: Arc<dyn CaptchaProvider>,
}

impl CaptchaService {
    pub fn new(settings: SettingService, provider: Arc<dyn CaptchaProvider>) -> Self {
        Self { settings, provider }
    }

    pub async fn verify(&self, payload: &CaptchaPayload) -> AppResult<()> {
        if !self.settings.get_bool("captcha_enable", false).await? {
            return Ok(());
        }

        let captcha_type = self
            .settings
            .get_string("captcha_type", "recaptcha")
            .await?;
        let app_url = self.settings.get_string("app_url", "").await?;
        let expected_host = extract_expected_host(&app_url);

        match captcha_type.trim() {
            "turnstile" => {
                let token = payload
                    .turnstile_token
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| {
                        AppError::business(400, 400001, "Invalid code is incorrect")
                    })?;
                let secret = self
                    .settings
                    .get_string("turnstile_secret_key", "")
                    .await?;
                let res = self
                    .provider
                    .verify_turnstile(&secret, token, payload.remote_ip.as_deref())
                    .await?;
                if !res.success {
                    return Err(AppError::business(400, 400001, "Invalid code is incorrect"));
                }
                verify_hostname(expected_host.as_deref(), res.hostname.as_deref())?;
                verify_action(
                    payload.expected_action.as_deref(),
                    res.action.as_deref(),
                    false,
                )?;
                Ok(())
            }
            "recaptcha-v3" => {
                let token = payload
                    .recaptcha_v3_token
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| {
                        AppError::business(400, 400001, "Invalid code is incorrect")
                    })?;
                let secret = self
                    .settings
                    .get_string("recaptcha_v3_secret_key", "")
                    .await?;
                let res = self
                    .provider
                    .verify_recaptcha(&secret, token, payload.remote_ip.as_deref())
                    .await?;
                if !res.success {
                    return Err(AppError::business(400, 400001, "Invalid code is incorrect"));
                }
                verify_hostname(expected_host.as_deref(), res.hostname.as_deref())?;
                verify_action(
                    payload.expected_action.as_deref(),
                    res.action.as_deref(),
                    true,
                )?;
                let threshold_str = self
                    .settings
                    .get_string("recaptcha_v3_score_threshold", "0.5")
                    .await?;
                let threshold_bps = parse_decimal_to_bps(&threshold_str, 5000);
                if res.score_bps.unwrap_or(0) < threshold_bps {
                    return Err(AppError::business(400, 400001, "Invalid code is incorrect"));
                }
                Ok(())
            }
            "recaptcha" => {
                let token = payload
                    .recaptcha_data
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| {
                        AppError::business(400, 400001, "Invalid code is incorrect")
                    })?;
                let secret = self.settings.get_string("recaptcha_key", "").await?;
                let res = self
                    .provider
                    .verify_recaptcha(&secret, token, payload.remote_ip.as_deref())
                    .await?;
                if !res.success {
                    return Err(AppError::business(400, 400001, "Invalid code is incorrect"));
                }
                verify_hostname(expected_host.as_deref(), res.hostname.as_deref())?;
                Ok(())
            }
            _ => Err(AppError::business(400, 400001, "Invalid captcha type")),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use tokio::sync::Mutex;

    use super::*;
    use crate::settings::SettingStore;

    #[derive(Default)]
    struct MockSettings {
        entries: Mutex<HashMap<String, Option<String>>>,
        cache: Mutex<Option<HashMap<String, String>>>,
    }

    impl SettingStore for MockSettings {
        fn load_from_cache(&self) -> BoxFuture<'_, AppResult<Option<HashMap<String, String>>>> {
            Box::pin(async move { Ok(self.cache.lock().await.clone()) })
        }
        fn save_to_cache(&self, raw: &HashMap<String, String>) -> BoxFuture<'_, AppResult<()>> {
            let c = raw.clone();
            Box::pin(async move {
                *self.cache.lock().await = Some(c);
                Ok(())
            })
        }
        fn invalidate_cache(&self) -> BoxFuture<'_, AppResult<()>> {
            Box::pin(async move {
                *self.cache.lock().await = None;
                Ok(())
            })
        }
        fn load_all_from_db(&self) -> BoxFuture<'_, AppResult<HashMap<String, Option<String>>>> {
            Box::pin(async move { Ok(self.entries.lock().await.clone()) })
        }
        fn upsert_entries(
            &self,
            entries: &[(String, Option<String>)],
        ) -> BoxFuture<'_, AppResult<()>> {
            let owned = entries.to_vec();
            Box::pin(async move {
                let mut map = self.entries.lock().await;
                for (k, v) in owned {
                    map.insert(k, v);
                }
                Ok(())
            })
        }
        fn delete_entry(&self, name: &str) -> BoxFuture<'_, AppResult<()>> {
            let key = name.to_ascii_lowercase();
            Box::pin(async move {
                self.entries.lock().await.remove(&key);
                Ok(())
            })
        }
    }

    struct StubProvider {
        result: CaptchaRemoteResult,
        last_remote_ip: Mutex<Option<String>>,
    }

    impl StubProvider {
        fn new(result: CaptchaRemoteResult) -> Self {
            Self {
                result,
                last_remote_ip: Mutex::new(None),
            }
        }
    }

    impl CaptchaProvider for StubProvider {
        fn verify_turnstile<'a>(
            &'a self,
            _secret: &'a str,
            _token: &'a str,
            remote_ip: Option<&'a str>,
        ) -> BoxFuture<'a, AppResult<CaptchaRemoteResult>> {
            let ip = remote_ip.map(str::to_string);
            let res = self.result.clone();
            Box::pin(async move {
                *self.last_remote_ip.lock().await = ip;
                Ok(res)
            })
        }

        fn verify_recaptcha<'a>(
            &'a self,
            _secret: &'a str,
            _token: &'a str,
            remote_ip: Option<&'a str>,
        ) -> BoxFuture<'a, AppResult<CaptchaRemoteResult>> {
            let ip = remote_ip.map(str::to_string);
            let res = self.result.clone();
            Box::pin(async move {
                *self.last_remote_ip.lock().await = ip;
                Ok(res)
            })
        }
    }

    async fn build_settings(captcha_type: &str, app_url: &str) -> SettingService {
        let store = Arc::new(MockSettings::default());
        let svc = SettingService::with_store(store, std::time::Duration::from_secs(60));
        svc.set("captcha_enable", serde_json::json!(true))
            .await
            .unwrap();
        svc.set("captcha_type", serde_json::json!(captcha_type))
            .await
            .unwrap();
        if !app_url.is_empty() {
            svc.set("app_url", serde_json::json!(app_url))
                .await
                .unwrap();
        }
        svc
    }

    #[test]
    fn extract_expected_host_normalizes_urls_and_bare_hosts() {
        assert_eq!(
            extract_expected_host("https://Panel.Example.COM:8443/login"),
            Some("panel.example.com".to_string())
        );
        assert_eq!(
            extract_expected_host("panel.example.com."),
            Some("panel.example.com".to_string())
        );
        assert_eq!(extract_expected_host("   "), None);
    }

    #[tokio::test]
    async fn recaptcha_v3_enforces_hostname_action_and_score() {
        let settings = build_settings("recaptcha-v3", "https://panel.example.com").await;

        // 1. Mismatched attacker hostname must fail even with high score & matching action
        let bad_host = CaptchaService::new(
            settings.clone(),
            Arc::new(StubProvider::new(CaptchaRemoteResult {
                success: true,
                score_bps: Some(9500),
                hostname: Some("attacker.evil".to_string()),
                action: Some(CAPTCHA_ACTION_REGISTER.to_string()),
            })),
        );
        let payload = CaptchaPayload {
            recaptcha_v3_token: Some("tok".to_string()),
            expected_action: Some(CAPTCHA_ACTION_REGISTER.to_string()),
            ..Default::default()
        };
        assert!(bad_host.verify(&payload).await.is_err());

        // 2. Token minted for `send_code` must be rejected by `register`
        let wrong_action = CaptchaService::new(
            settings.clone(),
            Arc::new(StubProvider::new(CaptchaRemoteResult {
                success: true,
                score_bps: Some(9500),
                hostname: Some("panel.example.com".to_string()),
                action: Some(CAPTCHA_ACTION_SEND_CODE.to_string()),
            })),
        );
        assert!(wrong_action.verify(&payload).await.is_err());

        // 3. Missing action on v3 must be rejected
        let missing_action = CaptchaService::new(
            settings.clone(),
            Arc::new(StubProvider::new(CaptchaRemoteResult {
                success: true,
                score_bps: Some(9500),
                hostname: Some("panel.example.com".to_string()),
                action: None,
            })),
        );
        assert!(missing_action.verify(&payload).await.is_err());

        // 4. Matching hostname + action + score passes
        let ok_svc = CaptchaService::new(
            settings,
            Arc::new(StubProvider::new(CaptchaRemoteResult {
                success: true,
                score_bps: Some(9000),
                hostname: Some("PANEL.EXAMPLE.COM".to_string()),
                action: Some(CAPTCHA_ACTION_REGISTER.to_string()),
            })),
        );
        assert!(ok_svc.verify(&payload).await.is_ok());
    }

    #[tokio::test]
    async fn turnstile_enforces_hostname_and_blocks_mismatched_action() {
        let settings = build_settings("turnstile", "https://panel.example.com").await;
        let payload = CaptchaPayload {
            turnstile_token: Some("ts-tok".to_string()),
            expected_action: Some(CAPTCHA_ACTION_REGISTER.to_string()),
            ..Default::default()
        };

        // Missing hostname when app_url is set -> rejected
        let missing_host = CaptchaService::new(
            settings.clone(),
            Arc::new(StubProvider::new(CaptchaRemoteResult {
                success: true,
                score_bps: None,
                hostname: None,
                action: None,
            })),
        );
        assert!(missing_host.verify(&payload).await.is_err());

        // Mismatched non-empty action -> rejected
        let mismatched_action = CaptchaService::new(
            settings.clone(),
            Arc::new(StubProvider::new(CaptchaRemoteResult {
                success: true,
                score_bps: None,
                hostname: Some("panel.example.com".to_string()),
                action: Some(CAPTCHA_ACTION_SEND_CODE.to_string()),
            })),
        );
        assert!(mismatched_action.verify(&payload).await.is_err());

        // Matching hostname + empty action (shared dual-action widget) -> allowed
        let empty_action_ok = CaptchaService::new(
            settings,
            Arc::new(StubProvider::new(CaptchaRemoteResult {
                success: true,
                score_bps: None,
                hostname: Some("panel.example.com".to_string()),
                action: Some(String::new()),
            })),
        );
        assert!(empty_action_ok.verify(&payload).await.is_ok());
    }

    #[tokio::test]
    async fn recaptcha_v2_forwards_remote_ip_and_checks_hostname() {
        let settings = build_settings("recaptcha", "https://panel.example.com").await;
        let provider = Arc::new(StubProvider::new(CaptchaRemoteResult {
            success: true,
            score_bps: None,
            hostname: Some("panel.example.com".to_string()),
            action: None,
        }));
        let svc = CaptchaService::new(settings, provider.clone());
        let payload = CaptchaPayload {
            recaptcha_data: Some("v2-tok".to_string()),
            remote_ip: Some("198.51.100.7".to_string()),
            ..Default::default()
        };
        assert!(svc.verify(&payload).await.is_ok());
        assert_eq!(
            provider.last_remote_ip.lock().await.as_deref(),
            Some("198.51.100.7")
        );
    }
}
