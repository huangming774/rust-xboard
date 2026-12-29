//! Subscription quarantine is independent of the operator's show/enabled switches.
//! Every writer takes the policy row first, including concurrent scheduler replicas.
mod engine;

use crate::{
    error::{AppError, AppResult},
    services::node_registry::NodeRegistry,
};
use chrono::{DateTime, Utc};
pub use engine::reconcile;
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgConnection, PgPool};
use utoipa::ToSchema;

#[derive(Debug, Serialize, Deserialize, ToSchema, FromRow)]
pub struct DispatchPolicy {
    pub mode: String,
    pub fail_checks: i32,
    pub recover_checks: i32,
    pub min_available: i32,
    pub revision: i64,
}

#[derive(Deserialize, ToSchema)]
pub struct DispatchDecision {
    pub id: i64,
    pub decision: String,
}

#[derive(Debug, Serialize, ToSchema, FromRow)]
pub struct DispatchAction {
    pub id: i64,
    pub server_id: Option<i64>,
    pub server_name: String,
    pub action: String,
    pub status: String,
    pub reason: String,
    pub actor_id: Option<i64>,
    pub created_at: DateTime<Utc>,
    pub decided_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize, ToSchema, FromRow)]
pub struct DispatchPause {
    pub id: i64,
    pub server_id: i64,
    pub server_name: String,
    pub reason: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, ToSchema, FromRow)]
pub struct DispatchBlock {
    pub server_id: i64,
    pub server_name: String,
    pub reason: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DispatchOverview {
    pub policy: DispatchPolicy,
    pub pending: Vec<DispatchAction>,
    pub paused: Vec<DispatchPause>,
    pub blocked: Vec<DispatchBlock>,
    pub history: Vec<DispatchAction>,
}

pub async fn overview(db: &PgPool) -> AppResult<DispatchOverview> {
    let mut tx = db.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let policy = sqlx::query_as("SELECT * FROM v2_node_dispatch_policy WHERE singleton")
        .fetch_one(&mut *tx)
        .await?;
    let pending =
        sqlx::query_as("SELECT * FROM v2_node_dispatch_action WHERE status='pending' ORDER BY id")
            .fetch_all(&mut *tx)
            .await?;
    let paused=sqlx::query_as("SELECT a.id,p.server_id,s.name AS server_name,a.reason,coalesce(a.decided_at,a.created_at) AS created_at
        FROM v2_node_dispatch_pause p JOIN v2_node_dispatch_action a ON a.id=p.action_id
        JOIN v2_server s ON s.id=p.server_id ORDER BY created_at DESC,a.id DESC")
        .fetch_all(&mut *tx).await?;
    let blocked = sqlx::query_as(
        "SELECT p.server_id,s.name AS server_name,p.blocked_reason AS reason
        FROM v2_node_dispatch_progress p JOIN v2_server s ON s.id=p.server_id
        WHERE p.blocked_reason IS NOT NULL ORDER BY p.server_id",
    )
    .fetch_all(&mut *tx)
    .await?;
    let history = sqlx::query_as(
        "SELECT * FROM v2_node_dispatch_action WHERE status<>'pending'
        ORDER BY decided_at DESC,id DESC LIMIT 50",
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(DispatchOverview {
        policy,
        pending,
        paused,
        blocked,
        history,
    })
}

pub async fn set_policy(db: &PgPool, admin_id: i64, input: DispatchPolicy) -> AppResult<bool> {
    let label = match input.mode.as_str() {
        "notify" => "仅告警",
        "auto" => "自动处理",
        "approval" => "人工审批",
        _ => return Err(AppError::validation("不支持的故障处理模式")),
    };
    if !(2..=10).contains(&input.fail_checks)
        || !(2..=10).contains(&input.recover_checks)
        || !(1..=100).contains(&input.min_available)
    {
        return Err(AppError::validation(
            "连续巡检次数应为 2–10 次，最少保留应为 1–100 个节点",
        ));
    }
    let mut tx = db.begin().await?;
    let change = sqlx::query(
        "UPDATE v2_node_dispatch_policy SET mode=$1,fail_checks=$2,recover_checks=$3,
        min_available=$4,revision=revision+1 WHERE singleton AND revision=$5",
    )
    .bind(&input.mode)
    .bind(input.fail_checks)
    .bind(input.recover_checks)
    .bind(input.min_available)
    .bind(input.revision)
    .execute(&mut *tx)
    .await?;
    if change.rows_affected() != 1 {
        return Err(AppError::validation("策略版本已更新，请刷新后重试"));
    }
    sqlx::query(
        "UPDATE v2_node_dispatch_action SET status='cancelled',decided_at=now(),actor_id=$1,
        reason=reason||' · 策略已更改' WHERE status='pending'",
    )
    .bind(admin_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM v2_node_dispatch_progress")
        .execute(&mut *tx)
        .await?;
    let description = format!(
        "{label} · 连续异常 {} 次，连续恢复 {} 次，每组至少保留 {} 个健康节点",
        input.fail_checks, input.recover_checks, input.min_available
    );
    sqlx::query(
        "INSERT INTO v2_node_dispatch_action(server_name,action,status,reason,actor_id,decided_at)
        VALUES ('故障处理策略','policy','applied',$1,$2,now())",
    )
    .bind(description)
    .bind(admin_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(true)
}

/// Call before collecting telemetry, inside the incident transaction. A failed tick rolls back
/// the slot claim too. A late or duplicate tick can never advance or roll back a streak.
pub async fn begin_check(conn: &mut PgConnection, slot: i64) -> AppResult<Option<DispatchPolicy>> {
    Ok(sqlx::query_as(
        "UPDATE v2_node_dispatch_policy SET last_slot=$1
        WHERE singleton AND last_slot<$1 RETURNING *",
    )
    .bind(slot)
    .fetch_optional(conn)
    .await?)
}

fn stale() -> AppError {
    AppError::validation("状态已变化或审批已处理，请刷新后重试")
}

async fn cancel(conn: &mut PgConnection, id: i64, why: &str, now: DateTime<Utc>) -> AppResult<()> {
    sqlx::query("UPDATE v2_node_dispatch_action SET status='cancelled',decided_at=$2,reason=reason||' · '||$3
        WHERE id=$1 AND status='pending'").bind(id).bind(now).bind(why).execute(conn).await?;
    Ok(())
}

async fn apply(
    conn: &mut PgConnection,
    server_id: i64,
    action_id: i64,
    pause_id: Option<i64>,
) -> AppResult<()> {
    if let Some(id) = pause_id {
        let done =
            sqlx::query("DELETE FROM v2_node_dispatch_pause WHERE server_id=$1 AND action_id=$2")
                .bind(server_id)
                .bind(id)
                .execute(&mut *conn)
                .await?;
        if done.rows_affected() != 1 {
            return Err(stale());
        }
    } else {
        sqlx::query("INSERT INTO v2_node_dispatch_pause(server_id,action_id) VALUES($1,$2)")
            .bind(server_id)
            .bind(action_id)
            .execute(&mut *conn)
            .await?;
    }
    sqlx::query("DELETE FROM v2_node_dispatch_progress WHERE server_id=$1")
        .bind(server_id)
        .execute(conn)
        .await?;
    Ok(())
}

async fn release(
    conn: &mut PgConnection,
    id: i64,
    actor: i64,
    now: DateTime<Utc>,
) -> AppResult<()> {
    let (server_id, name): (i64, String) = sqlx::query_as(
        "SELECT s.id,s.name FROM v2_node_dispatch_pause p
        JOIN v2_server s ON s.id=p.server_id WHERE p.action_id=$1 FOR UPDATE OF p,s",
    )
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or_else(stale)?;
    sqlx::query(
        "UPDATE v2_node_dispatch_action SET status='cancelled',actor_id=$2,decided_at=$3,
        reason=reason||' · 已由管理员解除暂停' WHERE server_id=$1 AND status='pending'",
    )
    .bind(server_id)
    .bind(actor)
    .bind(now)
    .execute(&mut *conn)
    .await?;
    let action_id = sqlx::query_scalar(
        "INSERT INTO v2_node_dispatch_action
        (server_id,server_name,action,status,reason,actor_id,created_at,decided_at)
        VALUES($1,$2,'resume','applied','管理员手动解除暂停',$3,$4,$4) RETURNING id",
    )
    .bind(server_id)
    .bind(name)
    .bind(actor)
    .bind(now)
    .fetch_one(&mut *conn)
    .await?;
    apply(conn, server_id, action_id, Some(id)).await?;
    // Do not put the operator's override straight back into quarantine during the same incident.
    sqlx::query("INSERT INTO v2_node_dispatch_progress(server_id,config_version,incident_id,last_slot,checks,veto)
        SELECT s.id,s.config_version,i.id,$2,0,true FROM v2_server s
        JOIN v2_node_incident i ON i.server_id=s.id AND i.closed_at IS NULL WHERE s.id=$1")
        .bind(server_id).bind(now.timestamp()/300).execute(conn).await?;
    Ok(())
}

pub async fn decide(
    db: &PgPool,
    registry: &NodeRegistry,
    admin_id: i64,
    input: DispatchDecision,
    now: DateTime<Utc>,
) -> AppResult<bool> {
    let mut tx = db.begin().await?;
    let policy: DispatchPolicy =
        sqlx::query_as("SELECT * FROM v2_node_dispatch_policy WHERE singleton FOR UPDATE")
            .fetch_one(&mut *tx)
            .await?;
    if input.decision == "release" {
        release(&mut tx, input.id, admin_id, now).await?;
        tx.commit().await?;
        return Ok(true);
    }
    let approve = match input.decision.as_str() {
        "approve" => true,
        "reject" => false,
        _ => return Err(AppError::validation("请选择批准、拒绝或手动解除暂停")),
    };
    let action: DispatchAction = sqlx::query_as(
        "SELECT * FROM v2_node_dispatch_action WHERE id=$1 AND status='pending' FOR UPDATE",
    )
    .bind(input.id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(stale)?;
    let server_id = action.server_id.ok_or_else(stale)?;
    if policy.mode != "approval" {
        return Err(stale());
    }
    let status = if approve {
        match engine::validate(&mut tx, registry, &policy, &action, now).await? {
            Ok(pause_id) => apply(&mut tx, server_id, action.id, pause_id).await?,
            Err(reason) => {
                cancel(&mut tx, action.id, &reason, now).await?;
                sqlx::query("DELETE FROM v2_node_dispatch_progress WHERE server_id=$1")
                    .bind(server_id)
                    .execute(&mut *tx)
                    .await?;
                tx.commit().await?;
                return Err(AppError::validation(format!("审批已撤销，{reason}")));
            }
        }
        "applied"
    } else {
        sqlx::query("UPDATE v2_node_dispatch_progress SET veto=true WHERE server_id=$1")
            .bind(server_id)
            .execute(&mut *tx)
            .await?;
        "rejected"
    };
    sqlx::query(
        "UPDATE v2_node_dispatch_action SET status=$2,actor_id=$3,decided_at=$4 WHERE id=$1",
    )
    .bind(action.id)
    .bind(status)
    .bind(admin_id)
    .bind(now)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(true)
}
