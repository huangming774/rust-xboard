use super::Incident;
use crate::error::{AppError, AppResult};
use chrono::{DateTime, Datelike, Duration, Timelike, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};
use utoipa::ToSchema;

#[derive(Deserialize, Default)]
pub struct TimelineQuery {
    pub start: Option<DateTime<Utc>>,
    pub end: Option<DateTime<Utc>>,
}

#[derive(Serialize, ToSchema, FromRow)]
pub struct IncidentSample {
    pub at: DateTime<Utc>,
    pub cpu: Option<f64>,
    pub memory: Option<f64>,
    pub disk: Option<f64>,
    pub rx: Option<f64>,
    pub tx: Option<f64>,
    pub source: Option<String>,
    pub averaged: bool,
}

#[derive(Serialize, ToSchema, FromRow)]
pub struct IncidentObservation {
    pub at: DateTime<Utc>,
    pub online: Option<bool>,
    pub last_seen: Option<DateTime<Utc>>,
    pub sample_at: Option<DateTime<Utc>>,
    pub machine_id: Option<i64>,
}

#[derive(Serialize, ToSchema)]
pub struct IncidentTimeline {
    pub incident: Incident,
    pub start: DateTime<Utc>,
    pub end: DateTime<Utc>,
    pub retained_from: DateTime<Utc>,
    pub samples: Vec<IncidentSample>,
    pub observations: Vec<IncidentObservation>,
}

pub async fn load(db: &PgPool, id: i64, query: TimelineQuery) -> AppResult<IncidentTimeline> {
    let incident = sqlx::query_as::<_, Incident>("SELECT * FROM v2_node_incident WHERE id=$1")
        .bind(id)
        .fetch_optional(db)
        .await?
        .ok_or_else(|| AppError::NotFound("故障记录不存在".into()))?;
    let now = Utc::now();
    let retained_from = now - Duration::days(30);
    let (start, end) = match (query.start, query.end) {
        (None, None) => {
            let start = incident.opened_at - Duration::minutes(30);
            let end = incident
                .closed_at
                .map(|t| t + Duration::minutes(30))
                .unwrap_or(now);
            (start, end.min(start + Duration::hours(24)))
        }
        (Some(start), Some(end)) if start < end && end - start <= Duration::hours(24) => {
            (start, end)
        }
        _ => return Err(AppError::validation("请同时提供起止时间，范围最长 24 小时")),
    };
    let end = end.min(now);
    if end <= start || start.year() < 1970 {
        return Err(AppError::validation("请选择有效的历史时间范围"));
    }
    // Use half-open minute buckets. Charts label each point by its bucket start.
    let first = start
        .with_second(0)
        .and_then(|t| t.with_nanosecond(0))
        .unwrap_or(start);
    let last = (end.timestamp() / 60 * 60).min(first.timestamp() + 1439 * 60);
    let observations=sqlx::query_as(
        "SELECT to_timestamp(s.slot*300) AS at, o.online, to_timestamp(o.last_seen_at) AS last_seen,
            to_timestamp(o.sample_at) AS sample_at, o.machine_id
         FROM generate_series($2::bigint,$3::bigint) AS s(slot)
         LEFT JOIN v2_node_observation o ON o.server_id=$1 AND o.slot=s.slot
              AND to_timestamp(s.slot*300)>=$4
         ORDER BY s.slot"
    ).bind(incident.server_id).bind(first.timestamp()/300).bind(last/300)
        .bind(retained_from).fetch_all(db).await?;
    let samples = sqlx::query_as(include_str!("timeline.sql"))
        .bind(incident.server_id)
        .bind(first.timestamp())
        .bind(last)
        .bind(retained_from)
        .bind(end)
        .fetch_all(db)
        .await?;
    Ok(IncidentTimeline {
        incident,
        start: first,
        end,
        retained_from,
        samples,
        observations,
    })
}
