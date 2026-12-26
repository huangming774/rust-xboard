use crate::{
    extractors::{AdminUser, FlexibleBody},
    response::{ApiEnvelope, ApiResult},
    state::AppState,
};
use axum::{
    Json,
    extract::{Path, Query, State},
};
use serde::Deserialize;
use utoipa::ToSchema;
use utoipa_axum::{router::OpenApiRouter, routes};
use uuid::Uuid;
use xboard_core::services::monitoring::deliveries::{self, AlertDelivery};
use xboard_jobs::alerts::{self, Delivery};

#[derive(Deserialize, ToSchema)]
pub struct TestAlertRequest {
    pub channel: String,
    pub request_id: Uuid,
}

#[derive(Deserialize, ToSchema)]
pub struct RetryAlertRequest {
    pub request_id: Uuid,
}

#[derive(Deserialize)]
pub struct TestFilter {
    channel: Option<String>,
}

#[utoipa::path(post,path="/api/v2/{secure_path}/system/alerts/test",tag="AdminSystem",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path)),request_body=TestAlertRequest,
    responses((status=200,description="Enqueue a notification test",body=ApiEnvelope<AlertDelivery>)))]
async fn test_alert(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    FlexibleBody(input): FlexibleBody<TestAlertRequest>,
) -> ApiResult<Json<ApiEnvelope<AlertDelivery>>> {
    let channel = Delivery::parse(&input.channel)?;
    let delivery = alerts::request_test(
        &state.runtime()?.db,
        admin.user().id,
        input.request_id,
        channel,
    )
    .await?;
    Ok(ApiEnvelope::success(delivery))
}

#[utoipa::path(get,path="/api/v2/{secure_path}/system/alerts/tests",tag="AdminSystem",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path),("channel"=Option<String>,Query)),
    responses((status=200,description="Latest test per channel",body=ApiEnvelope<Vec<AlertDelivery>>)))]
async fn latest_tests(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Query(filter): Query<TestFilter>,
) -> ApiResult<Json<ApiEnvelope<Vec<AlertDelivery>>>> {
    if let Some(channel) = &filter.channel {
        Delivery::parse(channel)?;
    }
    Ok(ApiEnvelope::success(
        deliveries::recent_tests(&state.runtime()?.db, filter.channel.as_deref()).await?,
    ))
}

#[utoipa::path(get,path="/api/v2/{secure_path}/system/incidents/{id}/deliveries",tag="AdminSystem",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path),("id"=i64,Path)),
    responses((status=200,description="Notification results per incident",body=ApiEnvelope<Vec<AlertDelivery>>)))]
async fn incident_deliveries(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Path((_secure_path, id)): Path<(String, i64)>,
) -> ApiResult<Json<ApiEnvelope<Vec<AlertDelivery>>>> {
    Ok(ApiEnvelope::success(
        deliveries::for_incident(&state.runtime()?.db, id).await?,
    ))
}

#[utoipa::path(get,path="/api/v2/{secure_path}/system/alerts/deliveries/{id}",tag="AdminSystem",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path),("id"=i64,Path)),
    responses((status=200,description="Notification status",body=ApiEnvelope<AlertDelivery>)))]
async fn delivery(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Path((_secure_path, id)): Path<(String, i64)>,
) -> ApiResult<Json<ApiEnvelope<AlertDelivery>>> {
    Ok(ApiEnvelope::success(
        deliveries::find(&state.runtime()?.db, id).await?,
    ))
}

#[utoipa::path(post,path="/api/v2/{secure_path}/system/alerts/deliveries/{id}/retry",tag="AdminSystem",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path),("id"=i64,Path)),request_body=RetryAlertRequest,
    responses((status=200,description="Retry a single delivery",body=ApiEnvelope<AlertDelivery>)))]
async fn retry_delivery(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    Path((_secure_path, id)): Path<(String, i64)>,
    FlexibleBody(input): FlexibleBody<RetryAlertRequest>,
) -> ApiResult<Json<ApiEnvelope<AlertDelivery>>> {
    Ok(ApiEnvelope::success(
        alerts::retry_delivery(&state.runtime()?.db, admin.user().id, input.request_id, id).await?,
    ))
}

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(test_alert))
        .routes(routes!(latest_tests))
        .routes(routes!(incident_deliveries))
        .routes(routes!(delivery))
        .routes(routes!(retry_delivery))
}
