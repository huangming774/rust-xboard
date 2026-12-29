//! A change of incident state and the corresponding delivery jobs commit together.
mod actions;
use crate::queue::{AsyncJob, JobExecutorDeps};
pub use actions::{request_test, retry_delivery};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;
use xboard_core::error::{AppError, AppResult};
use xboard_core::services::mail::SendMailRequest;
use xboard_core::services::monitoring::{LiveNode, alert_env, dispatch, live_nodes};
use xboard_core::services::node_registry::NodeRegistry;
use xboard_core::services::telegram::escape_markdown;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub enum Delivery {
    Telegram,
    Email,
    Webhook,
}
impl Delivery {
    pub fn name(self) -> &'static str {
        match self {
            Self::Telegram => "telegram",
            Self::Email => "email",
            Self::Webhook => "webhook",
        }
    }

    pub fn parse(value: &str) -> AppResult<Self> {
        match value {
            "telegram" => Ok(Self::Telegram),
            "email" => Ok(Self::Email),
            "webhook" => Ok(Self::Webhook),
            _ => Err(AppError::validation("请选择有效的通知渠道")),
        }
    }

    pub fn queue(self) -> &'static str {
        match self {
            Self::Telegram => "send_telegram",
            Self::Email => "send_email",
            Self::Webhook => "send_webhook",
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NodeAlert {
    pub incident_id: i64,
    pub node_id: i64,
    pub name: String,
    pub reason: String,
    pub recovered: bool,
    pub at: DateTime<Utc>,
    pub channel: Delivery,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlertTest {
    pub test_id: i64,
    pub at: DateTime<Utc>,
    pub channel: Delivery,
}

pub type Counts = (i32, i32);

impl AlertTest {
    pub async fn send(&self, deps: &JobExecutorDeps) -> AppResult<Counts> {
        let title = "运维通知测试";
        let message = format!("{title} · #{} · {}", self.test_id, self.at.to_rfc3339());
        let payload = serde_json::json!({"event":"test","test_id":self.test_id,"at":self.at,"message":message});
        self.channel.send(deps, title, message, &payload).await
    }
}

impl NodeAlert {
    pub async fn send(&self, deps: &JobExecutorDeps) -> AppResult<Counts> {
        let title = if self.recovered {
            "节点已恢复"
        } else {
            "节点异常"
        };
        let msg = format!(
            "{} · {} (#{}), {} · {}",
            title,
            self.name,
            self.node_id,
            self.reason,
            self.at.to_rfc3339()
        );
        self.channel.send(deps, title, msg, self).await
    }
}

impl Delivery {
    async fn send(
        self,
        deps: &JobExecutorDeps,
        title: &str,
        msg: String,
        payload: &impl Serialize,
    ) -> AppResult<Counts> {
        match self {
            Delivery::Telegram => {
                let (sent, total) = deps
                    .telegram
                    .admin_delivery_counts(&escape_markdown(&msg), false)
                    .await
                    .map_err(|_| AppError::validation("telegram_failed"))?;
                if total == 0 {
                    return Err(AppError::validation("telegram_unbound"));
                }
                if sent == 0 {
                    return Err(AppError::validation("telegram_failed"));
                }
                return Ok((sent as i32, total as i32));
            }
            Delivery::Email => {
                let email = alert_env("OPS_ALERT_EMAIL")
                    .ok_or_else(|| AppError::validation("channel_disabled"))?;
                let request = SendMailRequest {
                    email,
                    subject: title.into(),
                    template_name: "nodeAlert".into(),
                    template_vars: HashMap::from([("content".into(), msg)]),
                };
                if !matches!(deps.mail.send_email(request).await, Ok(None)) {
                    return Err(AppError::validation("email_failed"));
                }
            }
            Delivery::Webhook => {
                let raw = alert_env("OPS_ALERT_WEBHOOK_URL")
                    .ok_or_else(|| AppError::validation("channel_disabled"))?;
                let url = xboard_core::security::ensure_safe_outbound_url(&raw, false, true)
                    .await
                    .map_err(|_| AppError::validation("webhook_invalid"))?;
                static CLIENT: OnceLock<Result<reqwest::Client, reqwest::Error>> = OnceLock::new();
                let client = CLIENT
                    .get_or_init(|| {
                        reqwest::Client::builder()
                            .https_only(true)
                            .redirect(reqwest::redirect::Policy::none())
                            .timeout(Duration::from_secs(8))
                            .build()
                    })
                    .as_ref()
                    .map_err(|_| AppError::validation("Webhook client unavailable"))?;
                let result = client.post(url).json(payload).send().await.map_err(|e| {
                    AppError::validation(if e.is_timeout() {
                        "delivery_unknown"
                    } else {
                        "webhook_failed"
                    })
                })?;
                if !result.status().is_success() {
                    return Err(AppError::validation(format!(
                        "webhook_http_{}",
                        result.status().as_u16()
                    )));
                }
            }
        }
        Ok((1, 1))
    }
}

fn restored(node: &LiveNode, reason: &str, now: i64) -> bool {
    if !node.online {
        return false;
    }
    if reason == "心跳中断" {
        return true;
    }
    if node.sample_at.is_none_or(|s| !(now - 600..=now).contains(&s)) {
        return false;
    }
    match reason {
        "CPU 过高" => node.cpu,
        "内存不足" => node.memory,
        "磁盘空间不足" => node.disk,
        _ => None,
    }
    .is_some_and(|value| value < 85.0)
}

pub async fn observe(db: &PgPool, registry: &NodeRegistry, now: DateTime<Utc>) -> AppResult<u64> {
    let configured =
        xboard_core::services::monitoring::deliveries::configured(&mut *db.acquire().await?)
            .await?;
    let channels = [
        (Delivery::Telegram, configured.telegram),
        (Delivery::Email, configured.email),
        (Delivery::Webhook, configured.webhook),
    ];
    let mut tx = db.begin().await?;
    let slot = now.timestamp() / 300;
    let Some(policy) = dispatch::begin_check(&mut tx, slot).await? else {
        return Ok(0);
    };
    let nodes = live_nodes(&mut *tx, registry, now.timestamp()).await?;
    sqlx::query("DELETE FROM v2_ops_alert_request WHERE created_at < now() - interval '30 days'")
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM v2_ops_alert_delivery WHERE event='test' AND finished_at < now() - interval '30 days'")
        .execute(&mut *tx).await?;
    sqlx::query("DELETE FROM v2_node_observation WHERE slot <= $1")
        .bind(slot - 30 * 288)
        .execute(&mut *tx)
        .await?;
    let samples: Vec<_> = nodes.iter().filter(|n| !n.initializing).collect();
    sqlx::query(
        "INSERT INTO v2_node_observation(server_id,slot,online,uploaded,downloaded,push_at,
             machine_id,last_seen_at,sample_at,load_source,cpu_pct,memory_pct,disk_pct)
         SELECT t.id,$1,t.online,s.u,s.d,st.last_push_at,t.machine_id,t.last_seen,
            CASE WHEN fresh THEN sample_at END, CASE WHEN fresh THEN load_source END,
            CASE WHEN fresh THEN cpu END,CASE WHEN fresh THEN memory END,CASE WHEN fresh THEN disk END
         FROM jsonb_to_recordset($2) AS t(id bigint,online bool,machine_id bigint,last_seen bigint,
             sample_at bigint,load_source text,cpu float8,memory float8,disk float8)
         CROSS JOIN LATERAL (SELECT t.sample_at BETWEEN $3::bigint-600 AND $3 AS fresh) f
         JOIN v2_server s ON s.id=t.id
         LEFT JOIN v2_server_runtime_state st ON st.server_id=s.id
         ON CONFLICT DO NOTHING",
    )
    .bind(slot)
    .bind(sqlx::types::Json(&samples))
    .bind(now.timestamp())
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE v2_node_incident i SET closed_at=$1,resolution='节点已停用或删除'
        WHERE closed_at IS NULL AND NOT EXISTS(SELECT 1 FROM v2_server s WHERE s.id=i.server_id AND s.enabled IS NOT FALSE)")
        .bind(now).execute(&mut *tx).await?;
    let current: Vec<(i64, i64, String)> = sqlx::query_as(
        "SELECT server_id,id,reason FROM v2_node_incident WHERE closed_at IS NULL FOR UPDATE",
    )
    .fetch_all(&mut *tx)
    .await?;
    let active: HashMap<_, _> = current
        .into_iter()
        .map(|(server, id, reason)| (server, (id, reason)))
        .collect();
    let mut changes = 0;
    for node in &nodes {
        let (incident_id, reason, recovered) = match (active.get(&node.id), node.issue.as_deref()) {
            (None, None) => continue,
            (Some((id, why)), None) => {
                if !restored(node, why, now.timestamp()) {
                    continue;
                }
                sqlx::query(
                    "UPDATE v2_node_incident SET closed_at=$2,resolution='已恢复' WHERE id=$1",
                )
                .bind(id)
                .bind(now)
                .execute(&mut *tx)
                .await?;
                (*id, why.to_string(), true)
            }
            (prior, Some(reason)) => {
                if let Some((id, why)) = prior {
                    if why == reason {
                        continue;
                    }
                    sqlx::query("UPDATE v2_node_incident SET closed_at=$2,resolution='异常类型变更' WHERE id=$1")
                        .bind(id).bind(now).execute(&mut *tx).await?;
                }
                let id = sqlx::query_scalar(
                    "INSERT INTO v2_node_incident(server_id,server_name,reason,opened_at,machine_id_at_open)
                    VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id",
                )
                .bind(node.id)
                .bind(&node.name)
                .bind(reason)
                .bind(now)
                .bind(node.machine_id)
                .fetch_optional(&mut *tx)
                .await?;
                let Some(id) = id else { continue };
                (id, reason.to_owned(), false)
            }
        };
        changes += 1;
        for &(channel, enabled) in &channels {
            let delivery_id: i64 = sqlx::query_scalar(
                "INSERT INTO v2_ops_alert_delivery(incident_id,event,channel,status)
                 VALUES ($1,$2,$3,$4) RETURNING id",
            )
            .bind(incident_id)
            .bind(if recovered { "recovered" } else { "opened" })
            .bind(channel.name())
            .bind(if enabled { "queued" } else { "skipped" })
            .fetch_one(&mut *tx)
            .await?;
            if !enabled {
                continue;
            }
            let job = AsyncJob::NodeAlert(NodeAlert {
                incident_id,
                node_id: node.id,
                name: node.name.clone(),
                reason: reason.clone(),
                recovered,
                at: now,
                channel,
            });
            actions::enqueue(&mut tx, delivery_id, &job).await?;
        }
    }
    dispatch::reconcile(&mut tx, &policy, &nodes, now).await?;
    tx.commit().await?;
    Ok(changes)
}
