//! A change of incident state and the corresponding delivery jobs commit together.
use crate::queue::{AsyncJob, JobExecutorDeps};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;
use xboard_core::error::{AppError, AppResult};
use xboard_core::services::mail::SendMailRequest;
use xboard_core::services::monitoring::{LiveNode, alert_env, live_nodes};
use xboard_core::services::node_registry::NodeRegistry;
use xboard_core::services::telegram::escape_markdown;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub enum Delivery {
    Telegram,
    Email,
    Webhook,
}
impl Delivery {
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

impl NodeAlert {
    pub async fn send(&self, deps: &JobExecutorDeps) -> AppResult<()> {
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
        match self.channel {
            Delivery::Telegram => {
                if deps
                    .telegram
                    .send_message_with_admin(&escape_markdown(&msg), false)
                    .await?
                    == 0
                {
                    return Err(AppError::validation("Telegram alert delivery failed"));
                }
            }
            Delivery::Email => {
                let email = alert_env("OPS_ALERT_EMAIL")
                    .ok_or_else(|| AppError::validation("Alert email missing"))?;
                let request = SendMailRequest {
                    email,
                    subject: title.into(),
                    template_name: "nodeAlert".into(),
                    template_vars: HashMap::from([("content".into(), msg)]),
                };
                if deps.mail.send_email(request).await?.is_some() {
                    return Err(AppError::validation("Email delivery failed"));
                }
            }
            Delivery::Webhook => {
                let raw = alert_env("OPS_ALERT_WEBHOOK_URL")
                    .ok_or_else(|| AppError::validation("Alert webhook missing"))?;
                let url =
                    xboard_core::security::ensure_safe_outbound_url(&raw, false, true).await?;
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
                let result = client
                    .post(url)
                    .json(self)
                    .send()
                    .await
                    .map_err(|_| AppError::validation("Webhook delivery failed"))?;
                if !result.status().is_success() {
                    return Err(AppError::validation(format!(
                        "Webhook HTTP {}",
                        result.status().as_u16()
                    )));
                }
            }
        }
        Ok(())
    }
}

fn restored(node: &LiveNode, reason: &str, now: i64) -> bool {
    if !node.online {
        return false;
    }
    if reason == "心跳中断" {
        return true;
    }
    if node.sample_at.is_none_or(|s| s < now - 600) {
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

pub async fn observe(
    db: &PgPool,
    registry: &NodeRegistry,
    now: DateTime<Utc>,
    telegram: bool,
) -> AppResult<u64> {
    let mut channels = Vec::new();
    if telegram {
        channels.push(Delivery::Telegram);
    }
    if alert_env("OPS_ALERT_EMAIL").is_some() {
        channels.push(Delivery::Email);
    }
    if alert_env("OPS_ALERT_WEBHOOK_URL").is_some() {
        channels.push(Delivery::Webhook);
    }
    let nodes = live_nodes(db, registry, now.timestamp()).await?;
    let mut tx = db.begin().await?;
    let slot = now.timestamp() / 300;
    sqlx::query("DELETE FROM v2_node_observation WHERE slot <= $1")
        .bind(slot - 30 * 288)
        .execute(&mut *tx)
        .await?;
    let (ids, states): (Vec<_>, Vec<_>) = nodes
        .iter()
        .filter(|n| !n.initializing)
        .map(|n| (n.id, n.online))
        .unzip();
    sqlx::query(
        "INSERT INTO v2_node_observation(server_id,slot,online,uploaded,downloaded,push_at)
        SELECT t.id,$1,t.ok,s.u,s.d,st.last_push_at
        FROM unnest($2::bigint[],$3::boolean[]) AS t(id,ok)
        JOIN v2_server s ON s.id=t.id
        LEFT JOIN v2_server_runtime_state st ON st.server_id=s.id
        ON CONFLICT DO NOTHING",
    )
    .bind(slot)
    .bind(ids)
    .bind(states)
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
    for node in nodes {
        let (incident_id, reason, recovered) = match (active.get(&node.id), node.issue.as_deref()) {
            (None, None) => continue,
            (Some((id, why)), None) => {
                if !restored(&node, why, now.timestamp()) {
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
                    "INSERT INTO v2_node_incident(server_id,server_name,reason,opened_at)
                    VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",
                )
                .bind(node.id)
                .bind(&node.name)
                .bind(reason)
                .bind(now)
                .fetch_optional(&mut *tx)
                .await?;
                let Some(id) = id else { continue };
                (id, reason.to_owned(), false)
            }
        };
        changes += 1;
        for &channel in &channels {
            let job = AsyncJob::NodeAlert(NodeAlert {
                incident_id,
                node_id: node.id,
                name: node.name.clone(),
                reason: reason.clone(),
                recovered,
                at: now,
                channel,
            });
            sqlx::query("INSERT INTO v2_async_job(queue_name,job_name,payload,dedup_key) VALUES($1,$2,$3,$4)
                         ON CONFLICT(dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING")
                .bind(job.queue_name()).bind(job.job_name()).bind(sqlx::types::Json(&job))
                .bind(format!("node-alert:{incident_id}:{recovered}:{channel:?}")).execute(&mut *tx).await?;
        }
    }
    tx.commit().await?;
    Ok(changes)
}
