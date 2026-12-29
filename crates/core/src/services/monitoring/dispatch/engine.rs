use super::{DispatchAction, DispatchPolicy, apply, cancel};
use crate::{
    error::AppResult,
    services::{
        monitoring::{LiveNode, live_nodes},
        node_registry::NodeRegistry,
    },
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{FromRow, PgConnection, types::Json};
use std::collections::{HashMap, HashSet};

#[derive(FromRow)]
struct Route {
    id: i64,
    source_id: i64,
    config_version: i64,
    group_ids: Vec<String>,
    parent_unavailable: bool,
    incident_id: Option<i64>,
    incident_reason: Option<String>,
    pause_id: Option<i64>,
    pause_reason: Option<String>,
}

impl Route {
    // Match the numeric and canonical string group IDs accepted by the subscription query.
    fn groups(&self) -> impl Iterator<Item = i64> + '_ {
        self.group_ids
            .iter()
            .filter_map(|raw| raw.parse::<i64>().ok().filter(|n| n.to_string() == *raw))
    }

    fn action(&self) -> &'static str {
        if self.pause_id.is_some() {
            "resume"
        } else {
            "pause"
        }
    }

    fn threshold(&self, policy: &DispatchPolicy) -> i32 {
        if self.pause_id.is_some() {
            policy.recover_checks
        } else {
            policy.fail_checks
        }
    }

    // No alert is not proof of health: recovery needs a recent heartbeat and,
    // for resource incidents, a fresh reading of the original failing metric.
    fn evidence(&self, node: &LiveNode, now: i64) -> Option<i64> {
        if let Some(reason) = &self.pause_reason {
            if self.incident_id.is_some() || !healthy(node, now) {
                return None;
            }
            let value = match reason.as_str() {
                "心跳中断" => return node.last_seen,
                "CPU 过高" => node.cpu?,
                "内存不足" => node.memory?,
                "磁盘空间不足" => node.disk?,
                _ => return None,
            };
            return node
                .sample_at
                .filter(|s| (now - 600..=now).contains(s) && value < 85.);
        }
        let issue = node.issue.as_deref()?;
        if self.incident_reason.as_deref() != Some(issue) {
            return None;
        }
        // Heartbeat loss is actively checked each tick; repeated old load reports
        // are only one observation, however many times they are read.
        if issue == "心跳中断" {
            Some(now)
        } else {
            node.sample_at.filter(|s| (now - 600..=now).contains(s))
        }
    }
}

fn healthy(node: &LiveNode, now: i64) -> bool {
    node.online
        && node.issue.is_none()
        && !node.initializing
        && node
            .last_seen
            .is_some_and(|s| (now - 300..=now).contains(&s))
        && node.sample_at.is_none_or(|s| s <= now)
}

/// Lock the routing inputs until the disposition commits, including the backups.
/// This runs only when there is something to handle and never on subscription reads.
async fn routes(conn: &mut PgConnection) -> AppResult<Vec<Route>> {
    Ok(sqlx::query_as(
        // JSONB containment equates numeric 2 and 2.0. Normalize inside PostgreSQL
        // without passing large group IDs through a lossy floating-point conversion.
        "SELECT s.id,coalesce(s.parent_id,s.id) AS source_id,s.config_version,
                ARRAY(SELECT CASE WHEN jsonb_typeof(g)='number' THEN trim_scale(g::numeric)::text ELSE g #>> '{}' END
                      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.group_ids)='array' THEN s.group_ids ELSE '[]'::jsonb END) g
                      WHERE jsonb_typeof(g) IN ('number','string')) AS group_ids,
                (EXISTS(SELECT FROM v2_node_incident WHERE server_id=s.parent_id AND closed_at IS NULL)
                  OR EXISTS(SELECT FROM v2_node_dispatch_pause WHERE server_id=s.parent_id)) AS parent_unavailable,
                i.id AS incident_id,i.reason AS incident_reason,p.action_id AS pause_id,a.reason AS pause_reason
         FROM v2_server s
         LEFT JOIN v2_node_incident i ON i.server_id=s.id AND i.closed_at IS NULL
         LEFT JOIN v2_node_dispatch_pause p ON p.server_id=s.id
         LEFT JOIN v2_node_dispatch_action a ON a.id=p.action_id
         WHERE s.show AND s.enabled IS NOT FALSE
           AND (s.transfer_enable IS NULL OR s.transfer_enable=0 OR s.u::numeric+s.d::numeric<s.transfer_enable)
         ORDER BY s.id FOR SHARE OF s"
    ).fetch_all(conn).await?)
}

struct Fleet<'a> {
    nodes: HashMap<i64, &'a LiveNode>,
    backups: HashMap<i64, HashSet<i64>>,
}

impl<'a> Fleet<'a> {
    fn new(routes: &[Route], nodes: &'a [LiveNode], now: i64) -> Self {
        let nodes: HashMap<_, _> = nodes.iter().map(|node| (node.id, node)).collect();
        let mut backups: HashMap<i64, HashSet<i64>> = HashMap::new();
        // All failure candidates are excluded before processing the first one.
        // Recoveries only become alternatives on a subsequent observation.
        for route in routes {
            if route.incident_id.is_some()
                || route.pause_id.is_some()
                || route.parent_unavailable
                || !nodes.get(&route.id).is_some_and(|n| healthy(n, now))
                || !nodes.get(&route.source_id).is_some_and(|n| healthy(n, now))
            {
                continue;
            }
            for group in route.groups() {
                backups.entry(group).or_default().insert(route.source_id);
            }
        }
        Self { nodes, backups }
    }

    fn protection(&self, route: &Route, minimum: i32) -> Option<String> {
        if route.pause_id.is_some() {
            return None;
        }
        for group in route.groups() {
            let count = self.backups.get(&group).map_or(0, |sources| {
                sources.len() - usize::from(sources.contains(&route.source_id))
            });
            if count < minimum as usize {
                return Some(format!(
                    "权限组 #{group} 仅有 {count} 个独立健康备选，需保留 {minimum} 个"
                ));
            }
        }
        None
    }
}

#[derive(Serialize, FromRow)]
struct Progress {
    server_id: i64,
    config_version: i64,
    incident_id: Option<i64>,
    pause_id: Option<i64>,
    last_slot: i64,
    evidence: Option<i64>,
    checks: i32,
    veto: bool,
    blocked_reason: Option<String>,
}

impl Progress {
    fn matches(&self, route: &Route) -> bool {
        self.config_version == route.config_version
            && self.incident_id == route.incident_id
            && self.pause_id == route.pause_id
    }

    fn advance(route: &Route, node: &LiveNode, previous: Option<&Self>, now: i64) -> Self {
        let slot = now / 300;
        // Renaming or sorting a node invalidates the streak, not an operator's
        // explicit decision about this incident or recovery.
        let veto = previous.is_some_and(|p| {
            p.veto && p.incident_id == route.incident_id && p.pause_id == route.pause_id
        });
        let previous = previous.filter(|p| p.matches(route));
        let evidence = route.evidence(node, now);
        let checks = match (evidence, previous) {
            (None, _) => 0,
            (Some(_), Some(p)) if p.evidence >= evidence => 0,
            (Some(_), Some(p)) if p.last_slot == slot - 1 => (p.checks + 1).min(10),
            (Some(_), _) => 1,
        };
        Self {
            server_id: route.id,
            config_version: route.config_version,
            incident_id: route.incident_id,
            pause_id: route.pause_id,
            last_slot: slot,
            evidence,
            checks,
            veto,
            blocked_reason: None,
        }
    }
}

async fn persist(conn: &mut PgConnection, updates: Vec<Progress>, slot: i64) -> AppResult<()> {
    if !updates.is_empty() {
        sqlx::query("INSERT INTO v2_node_dispatch_progress
            SELECT * FROM jsonb_populate_recordset(NULL::v2_node_dispatch_progress,$1)
            ON CONFLICT(server_id) DO UPDATE SET config_version=excluded.config_version,
                incident_id=excluded.incident_id,pause_id=excluded.pause_id,last_slot=excluded.last_slot,
                evidence=excluded.evidence,checks=excluded.checks,veto=excluded.veto,blocked_reason=excluded.blocked_reason")
            .bind(Json(updates)).execute(&mut *conn).await?;
    }
    // Even temporarily hidden or exhausted routes can have an active operator veto.
    sqlx::query("DELETE FROM v2_node_dispatch_progress p WHERE last_slot<$1 AND (
        NOT veto OR incident_id IS DISTINCT FROM (SELECT id FROM v2_node_incident i WHERE i.server_id=p.server_id AND closed_at IS NULL)
        OR pause_id IS DISTINCT FROM (SELECT action_id FROM v2_node_dispatch_pause d WHERE d.server_id=p.server_id))")
        .bind(slot)
        .execute(conn)
        .await?;
    Ok(())
}

async fn propose(
    conn: &mut PgConnection,
    route: &Route,
    node: &LiveNode,
    auto: bool,
    now: DateTime<Utc>,
) -> AppResult<()> {
    let reason = if let Some(reason) = &route.pause_reason {
        format!("{reason} · 连续巡检确认恢复")
    } else {
        node.issue.clone().unwrap_or_default()
    };
    let id = sqlx::query_scalar(
        "INSERT INTO v2_node_dispatch_action
        (server_id,server_name,action,status,reason,created_at,decided_at)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",
    )
    .bind(route.id)
    .bind(&node.name)
    .bind(route.action())
    .bind(if auto { "applied" } else { "pending" })
    .bind(reason)
    .bind(now)
    .bind(auto.then_some(now))
    .fetch_one(&mut *conn)
    .await?;
    if auto {
        apply(conn, route.id, id, route.pause_id).await?;
    }
    Ok(())
}

/// Called after updating incidents, even when this tick sent no notifications.
pub async fn reconcile(
    conn: &mut PgConnection,
    policy: &DispatchPolicy,
    nodes: &[LiveNode],
    now: DateTime<Utc>,
) -> AppResult<()> {
    if policy.mode == "notify" {
        return Ok(());
    }
    let active=sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT FROM v2_node_incident WHERE closed_at IS NULL)
        OR EXISTS(SELECT FROM v2_node_dispatch_pause) OR EXISTS(SELECT FROM v2_node_dispatch_progress)
        OR EXISTS(SELECT FROM v2_node_dispatch_action WHERE status='pending')")
        .fetch_one(&mut *conn).await?;
    if !active {
        return Ok(());
    }
    let timestamp = now.timestamp();
    let routes = routes(conn).await?;
    let fleet = Fleet::new(&routes, nodes, timestamp);
    let previous: HashMap<_, _> =
        sqlx::query_as::<_, Progress>("SELECT * FROM v2_node_dispatch_progress")
            .fetch_all(&mut *conn)
            .await?
            .into_iter()
            .map(|p| (p.server_id, p))
            .collect();
    let mut pending: HashMap<_, _> = sqlx::query_as::<_, (i64, i64)>(
        "SELECT server_id,id FROM v2_node_dispatch_action WHERE status='pending'",
    )
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .collect();
    let mut updates = Vec::new();
    for route in &routes {
        if (route.incident_id.is_none() && route.pause_id.is_none())
            || route.groups().next().is_none()
        {
            continue;
        }
        let Some(node) = fleet.nodes.get(&route.id) else {
            continue;
        };
        let mut progress = Progress::advance(route, node, previous.get(&route.id), timestamp);
        if !progress.veto && progress.checks >= route.threshold(policy) {
            progress.blocked_reason = fleet.protection(route, policy.min_available);
            if progress.blocked_reason.is_none() && pending.remove(&route.id).is_none() {
                let auto = policy.mode == "auto";
                propose(conn, route, node, auto, now).await?;
                if auto {
                    continue;
                }
            }
        }
        updates.push(progress);
    }
    for id in pending.into_values() {
        cancel(conn, id, "巡检条件已变化", now).await?;
    }
    persist(conn, updates, timestamp / 300).await
}

/// An admin may have left the approval drawer open through an outage or configuration
/// change. Check live eligibility and capacity again under the same writer lock.
pub(super) async fn validate(
    conn: &mut PgConnection,
    registry: &NodeRegistry,
    policy: &DispatchPolicy,
    action: &DispatchAction,
    now: DateTime<Utc>,
) -> AppResult<Result<Option<i64>, String>> {
    let now = now.timestamp();
    let routes = routes(conn).await?;
    let nodes = live_nodes(&mut *conn, registry, now).await?;
    let fleet = Fleet::new(&routes, &nodes, now);
    let Some(route) = routes.iter().find(|r| Some(r.id) == action.server_id) else {
        return Ok(Err("节点已停止分发或已删除".into()));
    };
    let progress =
        sqlx::query_as::<_, Progress>("SELECT * FROM v2_node_dispatch_progress WHERE server_id=$1")
            .bind(route.id)
            .fetch_optional(conn)
            .await?;
    let valid = progress.as_ref().is_some_and(|p| {
        p.matches(route)
            && !p.veto
            && p.checks >= route.threshold(policy)
            && (now / 300 - 1..=now / 300).contains(&p.last_slot)
            && route.action() == action.action
            && route.groups().next().is_some()
            && fleet
                .nodes
                .get(&route.id)
                .and_then(|n| route.evidence(n, now))
                .is_some_and(|s| Some(s) >= p.evidence)
    });
    if !valid {
        return Ok(Err("节点状态已变化或巡检已过期".into()));
    }
    if let Some(reason) = fleet.protection(route, policy.min_available) {
        return Ok(Err(reason));
    }
    Ok(Ok(route.pause_id))
}
