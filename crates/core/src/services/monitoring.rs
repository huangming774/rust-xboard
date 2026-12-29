pub mod deliveries;
pub mod dispatch;
pub mod timeline;

use crate::error::{AppError, AppResult};
use crate::services::node_registry::NodeRegistry;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{FromRow, PgPool};
use utoipa::ToSchema;

#[derive(Debug, Deserialize, Serialize, ToSchema)]
pub struct NodePosition {
    pub label: String,
    pub latitude: f64,
    pub longitude: f64,
}

#[derive(Deserialize, ToSchema)]
pub struct NodeLocationUpdate {
    pub server_id: i64,
    pub position: Option<NodePosition>,
    pub clear: bool,
}

pub async fn set_node_location(db: &PgPool, update: NodeLocationUpdate) -> AppResult<bool> {
    match (update.clear, update.position) {
        (true, None) => {
            sqlx::query("DELETE FROM v2_node_map_location WHERE server_id=$1")
                .bind(update.server_id)
                .execute(db)
                .await?;
        }
        (false, Some(pos)) => {
            let label = pos.label.trim();
            if label.is_empty()
                || label.chars().count() > 40
                || label.chars().any(char::is_control)
                || !(-90.0..=90.0).contains(&pos.latitude)
                || !(-180.0..=180.0).contains(&pos.longitude)
            {
                return Err(AppError::validation("请检查地点名称、纬度和经度"));
            }
            let saved = sqlx::query(
                "INSERT INTO v2_node_map_location(server_id,label,latitude,longitude)
                 SELECT id,$2,$3,$4 FROM v2_server WHERE id=$1
                 ON CONFLICT(server_id) DO UPDATE SET label=excluded.label,
                 latitude=excluded.latitude,longitude=excluded.longitude",
            )
            .bind(update.server_id)
            .bind(label)
            .bind(pos.latitude)
            .bind(pos.longitude)
            .execute(db)
            .await?;
            if saved.rows_affected() != 1 {
                return Err(AppError::validation("节点不存在"));
            }
        }
        _ => return Err(AppError::validation("请选择设置或清除位置")),
    }
    Ok(true)
}

#[derive(Debug, FromRow)]
struct NodeRow {
    id: i64,
    heartbeat_id: i64,
    location: Option<sqlx::types::Json<NodePosition>>,
    machine_id: Option<i64>,
    name: String,
    created_at: DateTime<Utc>,
    seen: Option<i64>,
    node_load: Option<Value>,
    machine_load: Option<Value>,
    mean_rx: Option<f64>,
    mean_tx: Option<f64>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct LiveNode {
    pub id: i64,
    pub location: Option<NodePosition>,
    pub machine_id: Option<i64>,
    pub load_source: Option<String>,
    pub name: String,
    pub last_seen: Option<i64>,
    pub online: bool,
    pub cpu: Option<f64>,
    pub memory: Option<f64>,
    pub disk: Option<f64>,
    pub rx: Option<f64>,
    pub tx: Option<f64>,
    pub averaged: bool,
    pub sample_at: Option<i64>,
    pub issue: Option<String>,
    pub initializing: bool,
}

fn usage(load: &Value, key: &str) -> Option<f64> {
    let used = load[key]["used"].as_f64()?;
    let total = load[key]["total"].as_f64()?;
    (total > 0.0).then(|| (100.0 * used / total).clamp(0.0, 100.0))
}

impl NodeRow {
    fn snapshot(self, now: i64, local_heartbeat: Option<i64>) -> LiveNode {
        // Observing a socket or an unexpired cache key is not a fresh heartbeat.
        let last_seen = self.seen.max(local_heartbeat);
        let online = last_seen.is_some_and(|s| (now - 300..=now).contains(&s));
        let initializing = last_seen.is_none() && self.created_at.timestamp() > now - 1800;
        let (source, load) = [
            ("node", self.node_load.as_ref()),
            ("machine", self.machine_load.as_ref()),
        ]
        .into_iter()
        .filter_map(|(source, load)| load.map(|l| (source, l)))
        .max_by_key(|(_, l)| l["updated_at"].as_i64().unwrap_or_default())
        .unwrap_or(("", &Value::Null));
        let sample_at = load["updated_at"].as_i64();
        let load_source = sample_at.map(|_| source.to_owned());
        let cpu = load["cpu"].as_f64();
        let memory = usage(load, "mem");
        let disk = usage(load, "disk");
        let machine = self.machine_load.as_ref().unwrap_or(&Value::Null);
        let net = if machine["updated_at"]
            .as_i64()
            .is_some_and(|s| s >= now - 600)
        {
            &machine["net"]
        } else {
            &Value::Null
        };
        let (rx, tx, averaged) = match (net["in_speed"].as_f64(), net["out_speed"].as_f64()) {
            (Some(rx), Some(tx)) if rx >= 0.0 && tx >= 0.0 => (Some(rx), Some(tx), false),
            _ if online && self.mean_rx.is_some() && self.mean_tx.is_some() => {
                (self.mean_rx, self.mean_tx, true)
            }
            _ => (None, None, false),
        };
        let issue = if !online {
            (!initializing && last_seen.is_none_or(|s| s <= now - 1800)).then_some("心跳中断")
        } else if sample_at.is_some_and(|s| (now - 600..=now).contains(&s)) {
            [
                (cpu, "CPU 过高"),
                (memory, "内存不足"),
                (disk, "磁盘空间不足"),
            ]
            .into_iter()
            .find_map(|(v, msg)| v.filter(|n| *n >= 90.0).map(|_| msg))
        } else {
            None
        };
        LiveNode {
            id: self.id,
            location: self.location.map(|p| p.0),
            machine_id: self.machine_id,
            load_source,
            name: self.name,
            last_seen,
            online,
            cpu,
            memory,
            disk,
            rx,
            tx,
            averaged,
            sample_at,
            issue: issue.map(String::from),
            initializing,
        }
    }
}

pub async fn live_nodes<'e>(
    db: impl sqlx::Executor<'e, Database = sqlx::Postgres>,
    registry: &NodeRegistry,
    now: i64,
) -> AppResult<Vec<LiveNode>> {
    // Only use consecutive observations with fresh traffic reports and monotone byte
    // counters. Missing samples and counter resets must not appear as zero bandwidth.
    let rows: Vec<NodeRow> = sqlx::query_as(
        "SELECT s.id,coalesce(s.parent_id,s.id) AS heartbeat_id,s.name,m.id AS machine_id,s.created_at,
            greatest(st.last_check_at,st.last_push_at,st.last_load_at) AS seen,
            st.load_status node_load, m.load_status machine_load, to_jsonb(loc) AS location,
            (last.uploaded-prev.uploaded)::float8 / nullif(last.push_at-prev.push_at,0) AS mean_rx,
            (last.downloaded-prev.downloaded)::float8 / nullif(last.push_at-prev.push_at,0) AS mean_tx
         FROM v2_server s LEFT JOIN v2_server_runtime_state st ON st.server_id=coalesce(s.parent_id,s.id)
         LEFT JOIN v2_node_map_location loc ON loc.server_id=s.id
         LEFT JOIN v2_server_machine m ON m.id=s.machine_id AND m.is_active
         LEFT JOIN LATERAL (
            SELECT * FROM v2_node_observation WHERE server_id=s.id AND slot >= $1 AND push_at >= $2
            ORDER BY slot DESC LIMIT 1
         ) last ON true
         LEFT JOIN v2_node_observation prev ON prev.server_id=s.id AND prev.slot=last.slot-1
              AND last.push_at > prev.push_at AND last.push_at-prev.push_at<=600
              AND last.uploaded>=prev.uploaded AND last.downloaded>=prev.downloaded
         WHERE s.enabled IS NOT FALSE ORDER BY s.id",
    ).bind(now/300-1).bind(now-600).fetch_all(db).await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let local = registry.last_heartbeat_at(r.heartbeat_id);
            r.snapshot(now, local)
        })
        .collect())
}

#[derive(Serialize, ToSchema, FromRow)]
pub struct Incident {
    pub id: i64,
    pub server_id: i64,
    pub server_name: String,
    pub reason: String,
    pub opened_at: DateTime<Utc>,
    pub closed_at: Option<DateTime<Utc>>,
    pub resolution: Option<String>,
}

#[derive(Serialize, ToSchema, FromRow)]
pub struct Availability {
    pub server_id: i64,
    pub samples: i64,
    pub online: i64,
}
#[derive(Serialize, ToSchema, FromRow)]
pub struct QueueInfo {
    pub name: String,
    pub pending: i64,
    pub running: i64,
    pub failed: i64,
    pub wait_seconds: Option<i64>,
}
#[derive(Serialize, ToSchema, FromRow)]
pub struct FailedTask {
    pub id: i64,
    pub name: String,
    pub attempts: i32,
    pub updated_at: DateTime<Utc>,
    pub cause: String,
    pub retryable: bool,
}

#[derive(Serialize, ToSchema)]
pub struct MonitorDetails {
    pub nodes: Vec<LiveNode>,
    pub availability: Vec<Availability>,
    pub incidents: Vec<Incident>,
    pub queues: Vec<QueueInfo>,
    pub failed: Vec<FailedTask>,
    pub telegram: bool,
    pub email: bool,
    pub webhook: bool,
}

pub const RETRYABLE: &[&str] = &[
    "SendEmailJob",
    "SendTelegramJob",
    "SendTelegramAdminJob",
    "NodeAlertJob",
    "AlertTestJob",
    "StatDailyJob",
    "OrderHandleJob",
];
pub fn alert_env(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|v| !v.is_empty())
}
pub async fn monitor(
    db: &PgPool,
    registry: &NodeRegistry,
    days: i64,
    page: i64,
) -> AppResult<MonitorDetails> {
    if ![1, 7, 30].contains(&days) || !(1..=100000).contains(&page) {
        return Err(AppError::validation("无效的监控范围"));
    }
    let now = Utc::now();
    let nodes = live_nodes(db, registry, now.timestamp()).await?;
    let availability = sqlx::query_as(
        "SELECT server_id,count(*) samples,count(*) FILTER(WHERE online) online
        FROM v2_node_observation WHERE slot>$1 GROUP BY server_id",
    )
    .bind(now.timestamp() / 300 - days * 288)
    .fetch_all(db)
    .await?;
    let incidents=sqlx::query_as("SELECT id,server_id,server_name,reason,opened_at,closed_at,resolution FROM v2_node_incident
        WHERE closed_at IS NULL OR closed_at >= $1 ORDER BY closed_at IS NULL DESC, opened_at DESC LIMIT 300")
        .bind(now-chrono::Duration::days(days)).fetch_all(db).await?;
    let queues=sqlx::query_as("SELECT queue_name AS name,count(*) FILTER(WHERE status=0) pending,
        count(*) FILTER(WHERE status=1) running,count(*) FILTER(WHERE status=3) failed,
        extract(epoch FROM now() - min(available_at) FILTER(WHERE status=0 AND available_at<=now()))::bigint wait_seconds
        FROM v2_async_job WHERE status IN(0,1,3) GROUP BY queue_name ORDER BY pending DESC,name").fetch_all(db).await?;
    // Avoid exposing payloads, provider tokens or customer data in worker exceptions.
    let failed = sqlx::query_as(
        "SELECT id,job_name AS name,attempts,updated_at,
        CASE WHEN last_error LIKE 'Corrupted%' THEN '数据格式错误'
             WHEN last_error ILIKE '%lease%' THEN '执行租约过期'
             WHEN last_error ILIKE '%timeout%' THEN '执行超时'
             WHEN last_error ILIKE '%email%' THEN '邮件投递失败'
             ELSE '任务执行失败' END AS cause,
        job_name=ANY($1) AND coalesce(last_error,'') NOT LIKE 'Corrupted%' AS retryable
        FROM v2_async_job WHERE status=3 ORDER BY updated_at DESC,id DESC LIMIT 20 OFFSET $2",
    )
    .bind(RETRYABLE)
    .bind((page - 1) * 20)
    .fetch_all(db)
    .await?;
    let configured = deliveries::configured(&mut *db.acquire().await?).await?;
    Ok(MonitorDetails {
        nodes,
        availability,
        incidents,
        queues,
        failed,
        telegram: configured.telegram,
        email: configured.email,
        webhook: configured.webhook,
    })
}

pub async fn retry_task(db: &PgPool, id: i64) -> AppResult<bool> {
    let result = sqlx::query(
        "UPDATE v2_async_job SET status=0,attempts=0,available_at=now(),locked_at=NULL,
        lease_token=NULL,last_error=NULL,updated_at=now() WHERE id=$1 AND status=3
        AND job_name=ANY($2) AND coalesce(last_error,'') NOT LIKE 'Corrupted%'",
    )
    .bind(id)
    .bind(RETRYABLE)
    .execute(db)
    .await?;
    if result.rows_affected() != 1 {
        return Err(AppError::validation("该任务不可重试或已被处理"));
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stale_samples_and_missing_telemetry_are_not_valid_alerts() {
        let now = Utc::now();
        let row = |offset| NodeRow {
            id: 1,
            heartbeat_id: 1,
            location: None,
            machine_id: None,
            name: "test".into(),
            created_at: now,
            seen: Some(now.timestamp()),
            node_load: Some(serde_json::json!({"cpu":95,"updated_at":now.timestamp()-offset})),
            machine_load: None,
            mean_rx: None,
            mean_tx: None,
        };
        assert!(row(601i64).snapshot(now.timestamp(), None).issue.is_none());
        let fresh = row(0).snapshot(now.timestamp(), None);
        assert_eq!(fresh.issue.as_deref(), Some("CPU 过高"));
        assert!(fresh.memory.is_none());
    }
}
