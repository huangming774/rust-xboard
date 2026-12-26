use super::{AlertTest, Delivery, NodeAlert};
use crate::queue::AsyncJob;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;
use xboard_core::error::{AppError, AppResult};
use xboard_core::services::monitoring::{
    Incident,
    deliveries::{self, AlertDelivery},
};

fn conflict() -> AppError {
    AppError::business(409, 40951, "请求已处理，或当前状态不允许重试")
}

async fn check_channel(conn: &mut PgConnection, channel: Delivery) -> AppResult<()> {
    let channels = deliveries::configured(conn).await?;
    let ready = match channel {
        Delivery::Telegram => channels.telegram,
        Delivery::Email => channels.email,
        Delivery::Webhook => channels.webhook,
    };
    if !ready {
        return Err(AppError::validation(match channel {
            Delivery::Telegram => "请配置 Telegram 机器人并绑定管理员",
            Delivery::Email => "请配置 SMTP 与 OPS_ALERT_EMAIL",
            Delivery::Webhook => "请配置 OPS_ALERT_WEBHOOK_URL",
        }));
    }
    Ok(())
}

pub(super) async fn enqueue(
    conn: &mut PgConnection,
    delivery_id: i64,
    job: &AsyncJob,
) -> AppResult<()> {
    let key = match job {
        AsyncJob::NodeAlert(a) => format!(
            "node-alert:{}:{}:{:?}",
            a.incident_id, a.recovered, a.channel
        ),
        AsyncJob::AlertTest(t) => format!("alert-test:{}", t.test_id),
        _ => return Err(AppError::validation("无效的通知任务")),
    };
    let job_id:i64=sqlx::query_scalar(
        "INSERT INTO v2_async_job(queue_name,job_name,payload,dedup_key) VALUES($1,$2,$3,$4) RETURNING id"
    ).bind(job.queue_name()).bind(job.job_name()).bind(sqlx::types::Json(job)).bind(key)
        .fetch_one(&mut *conn).await?;
    sqlx::query("UPDATE v2_ops_alert_delivery SET job_id=$1,status='queued',error_code=NULL,
        finished_at=NULL,sent_at=NULL,success_count=NULL,target_count=NULL,updated_at=now(),next_attempt_at=now()
        WHERE id=$2").bind(job_id).bind(delivery_id).execute(conn).await?;
    Ok(())
}

// Serialize an administrator's short enqueue transactions across replicas.
// No network requests or external sends occur inside this transaction.
async fn previous(
    conn: &mut PgConnection,
    admin: i64,
    key: Uuid,
    action: &str,
) -> AppResult<Option<i64>> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('ops-alert:'||$1::bigint::text,0))")
        .bind(admin)
        .execute(&mut *conn)
        .await?;
    let row: Option<(String, i64)> = sqlx::query_as(
        "SELECT action,delivery_id FROM v2_ops_alert_request WHERE admin_id=$1 AND request_id=$2",
    )
    .bind(admin)
    .bind(key)
    .fetch_optional(conn)
    .await?;
    match row {
        Some((saved, id)) if saved == action => Ok(Some(id)),
        Some(_) => Err(conflict()),
        None => Ok(None),
    }
}

async fn record(
    conn: &mut PgConnection,
    admin: i64,
    key: Uuid,
    action: &str,
    channel: Delivery,
    id: i64,
) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO v2_ops_alert_request(admin_id,request_id,action,channel,delivery_id)
        VALUES($1,$2,$3,$4,$5)",
    )
    .bind(admin)
    .bind(key)
    .bind(action)
    .bind(channel.name())
    .bind(id)
    .execute(conn)
    .await?;
    Ok(())
}

async fn limit_test(conn: &mut PgConnection, admin: i64, channel: Delivery) -> AppResult<()> {
    let limited:bool=sqlx::query_scalar(
        "SELECT EXISTS(SELECT FROM v2_ops_alert_request r JOIN v2_ops_alert_delivery d ON d.id=r.delivery_id
           WHERE r.admin_id=$1 AND r.channel=$2 AND d.event='test' AND r.created_at>now()-interval '1 minute')"
    ).bind(admin).bind(channel.name()).fetch_one(conn).await?;
    if limited {
        return Err(AppError::TooManyRequests(
            "每个渠道每分钟只能测试一次".into(),
        ));
    }
    Ok(())
}

pub async fn request_test(
    pool: &PgPool,
    admin: i64,
    key: Uuid,
    channel: Delivery,
) -> AppResult<AlertDelivery> {
    let mut tx = pool.begin().await?;
    let action = format!("test:{}", channel.name());
    if let Some(id) = previous(&mut tx, admin, key, &action).await? {
        tx.commit().await?;
        return deliveries::find(pool, id).await;
    }
    check_channel(&mut tx, channel).await?;
    limit_test(&mut tx, admin, channel).await?;
    let (id, at) = sqlx::query_as(
        "INSERT INTO v2_ops_alert_delivery(event,channel,status,requested_by)
         VALUES('test',$1,'queued',$2) RETURNING id,created_at",
    )
    .bind(channel.name())
    .bind(admin)
    .fetch_one(&mut *tx)
    .await?;
    let job = AsyncJob::AlertTest(AlertTest {
        test_id: id,
        at,
        channel,
    });
    enqueue(&mut tx, id, &job).await?;
    record(&mut tx, admin, key, &action, channel, id).await?;
    tx.commit().await?;
    deliveries::find(pool, id).await
}

async fn rebuild(
    conn: &mut PgConnection,
    row: &AlertDelivery,
    channel: Delivery,
) -> AppResult<AsyncJob> {
    let Some(id) = row.incident_id else {
        return Ok(AsyncJob::AlertTest(AlertTest {
            test_id: row.id,
            at: row.created_at,
            channel,
        }));
    };
    let incident = sqlx::query_as::<_, Incident>("SELECT * FROM v2_node_incident WHERE id=$1")
        .bind(id)
        .fetch_one(conn)
        .await?;
    let recovered = row.event == "recovered";
    let at = if recovered {
        incident.closed_at.ok_or_else(conflict)?
    } else {
        incident.opened_at
    };
    Ok(AsyncJob::NodeAlert(NodeAlert {
        incident_id: id,
        node_id: incident.server_id,
        name: incident.server_name,
        reason: incident.reason,
        recovered,
        at,
        channel,
    }))
}

pub async fn retry_delivery(
    pool: &PgPool,
    admin: i64,
    key: Uuid,
    id: i64,
) -> AppResult<AlertDelivery> {
    let mut tx = pool.begin().await?;
    let action = format!("retry:{id}");
    if previous(&mut tx, admin, key, &action).await?.is_none() {
        let row = sqlx::query_as::<_, AlertDelivery>(
            "SELECT * FROM v2_ops_alert_delivery WHERE id=$1 FOR UPDATE",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(deliveries::missing)?;
        if !matches!(row.status.as_str(), "failed" | "partial")
            || row.error_code.as_deref() == Some("corrupt")
        {
            return Err(conflict());
        }
        let channel = Delivery::parse(&row.channel)?;
        check_channel(&mut tx, channel).await?;
        if row.event == "test" {
            limit_test(&mut tx, admin, channel).await?;
        }
        let job = rebuild(&mut tx, &row, channel).await?;
        // Only the original event and its snapshotted channel can be dispatched.
        let existing:Option<(i64,serde_json::Value)>=sqlx::query_as(
            "SELECT j.id,j.payload FROM v2_async_job j JOIN v2_ops_alert_delivery d ON d.job_id=j.id
             WHERE d.id=$1 FOR UPDATE OF j"
        ).bind(id).fetch_optional(&mut *tx).await?;
        if let Some((job_id, payload)) = existing {
            let stored = serde_json::from_value::<AsyncJob>(payload).map_err(|_| conflict())?;
            let same = match (&job, &stored) {
                (AsyncJob::NodeAlert(a), AsyncJob::NodeAlert(b)) => {
                    a.incident_id == b.incident_id
                        && a.recovered == b.recovered
                        && a.node_id == b.node_id
                }
                (AsyncJob::AlertTest(a), AsyncJob::AlertTest(b)) => a.test_id == b.test_id,
                _ => false,
            };
            if !same || stored.queue_name() != job.queue_name() {
                return Err(conflict());
            }
            let changed=sqlx::query(
                "UPDATE v2_async_job SET status=0,attempts=0,available_at=now(),locked_at=NULL,
                 lease_token=NULL,last_error=NULL,alert_success=NULL,alert_targets=NULL,updated_at=now()
                 WHERE id=$1 AND status=$2 AND job_name=$3 AND coalesce(last_error,'') NOT LIKE 'Corrupted%'"
            ).bind(job_id).bind(if row.status=="partial" {2} else {3}).bind(job.job_name())
                .execute(&mut *tx).await?.rows_affected();
            if changed != 1 {
                return Err(conflict());
            }
        } else {
            enqueue(&mut tx, id, &job).await?;
        }
        record(&mut tx, admin, key, &action, channel, id).await?;
    }
    tx.commit().await?;
    deliveries::find(pool, id).await
}
