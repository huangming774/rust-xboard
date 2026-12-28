use crate::{
    extractors::{AdminUser, FlexibleBody},
    latency::RouteLatency,
    response::{ApiEnvelope, ApiResult},
    state::AppState,
};
use axum::{
    Json,
    extract::{Path, Query, State},
};
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};
use utoipa::ToSchema;
use utoipa_axum::{router::OpenApiRouter, routes};
use xboard_core::services::{
    insights::{self, BusinessReport, CostEntry, ReportFilter},
    monitoring::timeline::{self, IncidentTimeline, TimelineQuery},
    monitoring::{self, MonitorDetails, NodeLocationUpdate},
};

#[utoipa::path(get,path="/api/v2/{secure_path}/insights/report",tag="AdminStat",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path),("start"=String,Query),("end"=String,Query),("grain"=String,Query)),
    responses((status=200,description="Revenue and subscription metrics",body=ApiEnvelope<BusinessReport>)))]
pub async fn business_report(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Query(filter): Query<ReportFilter>,
) -> ApiResult<Json<ApiEnvelope<BusinessReport>>> {
    let core = state.runtime()?;
    let symbol = core.settings.get_string("currency_symbol", "¥").await?;
    Ok(ApiEnvelope::success(
        insights::report(&core.db, &filter, symbol).await?,
    ))
}

#[utoipa::path(post,path="/api/v2/{secure_path}/insights/cost",tag="AdminStat",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path)),request_body=CostEntry,
    responses((status=200,description="Book node costs by date",body=ApiEnvelope<bool>)))]
pub async fn node_expense(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(input): FlexibleBody<CostEntry>,
) -> ApiResult<Json<ApiEnvelope<bool>>> {
    Ok(ApiEnvelope::success(
        insights::save_cost(&state.runtime()?.db, &input).await?,
    ))
}

#[derive(Deserialize)]
pub struct MonitorQuery {
    days: i64,
    page: i64,
}
#[derive(Serialize, ToSchema)]
pub struct OperationsOverview {
    postgres_ms: Option<f64>,
    pool_size: u32,
    pool_idle: usize,
    pool_limit: u32,
    redis_state: String,
    redis_ms: Option<f64>,
    redis_cluster: bool,
    routes: Vec<RouteLatency>,
    details: Option<MonitorDetails>,
}

#[utoipa::path(get,path="/api/v2/{secure_path}/system/operations",tag="AdminSystem",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path),("days"=i64,Query),("page"=i64,Query)),
    responses((status=200,description="Operations health and history",body=ApiEnvelope<OperationsOverview>)))]
pub async fn operations(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Query(filter): Query<MonitorQuery>,
) -> ApiResult<Json<ApiEnvelope<OperationsOverview>>> {
    let core = state.runtime()?;
    let start = Instant::now();
    let postgres_ms = match tokio::time::timeout(
        Duration::from_secs(2),
        sqlx::query("SELECT 1").execute(&core.db),
    )
    .await
    {
        Ok(Ok(_)) => Some(start.elapsed().as_secs_f64() * 1000.),
        _ => None,
    };
    let redis = core.redis.status();
    let redis_ms = if let Some(pool) = core.redis.active_pool() {
        let start = Instant::now();
        match tokio::time::timeout(Duration::from_secs(2), pool.ping()).await {
            Ok(Ok(_)) => Some(start.elapsed().as_secs_f64() * 1000.),
            _ => None,
        }
    } else {
        None
    };
    let details = if postgres_ms.is_some() {
        Some(monitoring::monitor(&core.db, &core.node_registry, filter.days, filter.page).await?)
    } else {
        None
    };
    Ok(ApiEnvelope::success(OperationsOverview {
        postgres_ms,
        pool_size: core.db.size(),
        pool_idle: core.db.num_idle(),
        pool_limit: core.db.options().get_max_connections(),
        redis_state: redis.state,
        redis_cluster: redis.cluster,
        redis_ms,
        routes: state.latencies.snapshot(),
        details,
    }))
}

#[utoipa::path(post,path="/api/v2/{secure_path}/system/nodeLocation",tag="AdminSystem",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path)),request_body=NodeLocationUpdate,
    responses((status=200,description="Set or clear admin-only globe coordinates",body=ApiEnvelope<bool>)))]
async fn update_node_location(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(input): FlexibleBody<NodeLocationUpdate>,
) -> ApiResult<Json<ApiEnvelope<bool>>> {
    Ok(ApiEnvelope::success(
        monitoring::set_node_location(&state.runtime()?.db, input).await?,
    ))
}

#[derive(Deserialize, ToSchema)]
pub struct RetryRequest {
    id: i64,
}

#[utoipa::path(post,path="/api/v2/{secure_path}/system/retryJob",tag="AdminSystem",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path)),request_body=RetryRequest,
    responses((status=200,description="Requeue a failed job once",body=ApiEnvelope<bool>)))]
pub async fn retry_job(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    FlexibleBody(input): FlexibleBody<RetryRequest>,
) -> ApiResult<Json<ApiEnvelope<bool>>> {
    let db = &state.runtime()?.db;
    let linked =
        sqlx::query_scalar::<_, i64>("SELECT id FROM v2_ops_alert_delivery WHERE job_id=$1")
            .bind(input.id)
            .fetch_optional(db)
            .await
            .map_err(xboard_core::error::AppError::from)?;
    if let Some(id) = linked {
        xboard_jobs::alerts::retry_delivery(db, admin.user().id, uuid::Uuid::new_v4(), id).await?;
        return Ok(ApiEnvelope::success(true));
    }
    Ok(ApiEnvelope::success(
        monitoring::retry_task(db, input.id).await?,
    ))
}

#[utoipa::path(get,path="/api/v2/{secure_path}/system/incidents/{id}/timeline",tag="AdminSystem",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path),("id"=i64,Path),("start"=Option<String>,Query),("end"=Option<String>,Query)),
    responses((status=200,description="Incident resource and heartbeat history",body=ApiEnvelope<IncidentTimeline>)))]
async fn incident_timeline(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Path((_secure_path, id)): Path<(String, i64)>,
    Query(query): Query<TimelineQuery>,
) -> ApiResult<Json<ApiEnvelope<IncidentTimeline>>> {
    Ok(ApiEnvelope::success(
        timeline::load(&state.runtime()?.db, id, query).await?,
    ))
}

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(incident_timeline))
        .routes(routes!(business_report))
        .routes(routes!(node_expense))
        .routes(routes!(operations))
        .routes(routes!(update_node_location))
        .routes(routes!(retry_job))
}
