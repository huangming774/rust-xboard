use crate::error::{AppError, AppResult};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{FromRow, PgConnection, PgPool};
use utoipa::ToSchema;

pub struct Channels {
    pub telegram: bool,
    pub email: bool,
    pub webhook: bool,
}

// Use the same readiness criteria for the overview, scheduler and manual sends.
pub async fn configured(conn: &mut PgConnection) -> AppResult<Channels> {
    let (telegram, smtp): (bool, bool) = sqlx::query_as(
        "SELECT EXISTS(SELECT FROM v2_settings WHERE name='telegram_bot_token' AND trim(value)<>'')
                AND EXISTS(SELECT FROM v2_user WHERE is_admin AND telegram_id IS NOT NULL),
                EXISTS(SELECT FROM v2_settings WHERE name='email_host' AND trim(value)<>'')",
    )
    .fetch_one(conn)
    .await?;
    Ok(Channels {
        telegram,
        email: smtp && super::alert_env("OPS_ALERT_EMAIL").is_some(),
        webhook: super::alert_env("OPS_ALERT_WEBHOOK_URL").is_some(),
    })
}

#[derive(Serialize, ToSchema, FromRow, Debug)]
pub struct AlertDelivery {
    pub id: i64,
    pub incident_id: Option<i64>,
    pub event: String,
    pub channel: String,
    pub status: String,
    pub attempts: i32,
    pub created_at: DateTime<Utc>,
    pub last_attempt_at: Option<DateTime<Utc>>,
    pub finished_at: Option<DateTime<Utc>>,
    pub sent_at: Option<DateTime<Utc>>,
    pub next_attempt_at: Option<DateTime<Utc>>,
    pub success_count: Option<i32>,
    pub target_count: Option<i32>,
    pub error_code: Option<String>,
    #[sqlx(default)]
    pub error_message: Option<String>,
    #[sqlx(default)]
    pub retryable: bool,
}

impl AlertDelivery {
    fn present(mut self) -> Self {
        self.retryable = matches!(self.status.as_str(), "failed" | "partial")
            && self.error_code.as_deref() != Some("corrupt");
        self.error_message = self.error_code.as_deref().map(|code| match code {
            "partial" => "仅部分管理员收到消息，再次发送可能重复".into(),
            "telegram_unbound" => "请检查机器人令牌及管理员绑定".into(),
            "telegram_failed" => "Telegram 发送失败，请检查机器人和接收权限".into(),
            "email_failed" => "邮件发送失败，请检查 SMTP 配置和收件地址".into(),
            "channel_disabled" => "渠道配置已失效".into(),
            "webhook_invalid" => "Webhook 地址不符合出站要求".into(),
            "webhook_failed" => "无法连接 Webhook".into(),
            "delivery_unknown" => "执行中断或超时，送达结果未知，重试可能重复发送".into(),
            "corrupt" => "任务数据损坏，请人工核查".into(),
            _ if code.starts_with("webhook_http_") => format!("Webhook 返回 HTTP {}", &code[13..]),
            _ => "渠道投递失败".into(),
        });
        self
    }
}

pub fn missing() -> AppError {
    AppError::NotFound("投递记录不存在".into())
}

pub async fn find(pool: &PgPool, id: i64) -> AppResult<AlertDelivery> {
    Ok(
        sqlx::query_as::<_, AlertDelivery>("SELECT * FROM v2_ops_alert_delivery WHERE id=$1")
            .bind(id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(missing)?
            .present(),
    )
}

pub async fn recent_tests(pool: &PgPool, channel: Option<&str>) -> AppResult<Vec<AlertDelivery>> {
    let rows = sqlx::query_as::<_, AlertDelivery>(
        "SELECT DISTINCT ON (channel) * FROM v2_ops_alert_delivery
         WHERE event='test' AND ($1::text IS NULL OR channel=$1) ORDER BY channel,id DESC",
    )
    .bind(channel)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(AlertDelivery::present).collect())
}

pub async fn for_incident(pool: &PgPool, id: i64) -> AppResult<Vec<AlertDelivery>> {
    let rows = sqlx::query_as::<_, AlertDelivery>(
        "SELECT * FROM v2_ops_alert_delivery WHERE incident_id=$1 ORDER BY id",
    )
    .bind(id)
    .fetch_all(pool)
    .await?;
    if rows.is_empty()
        && !sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT FROM v2_node_incident WHERE id=$1)")
            .bind(id)
            .fetch_one(pool)
            .await?
    {
        return Err(AppError::NotFound("故障记录不存在".into()));
    }
    Ok(rows.into_iter().map(AlertDelivery::present).collect())
}
