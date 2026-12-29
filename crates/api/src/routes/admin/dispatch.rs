use crate::{
    extractors::{AdminUser, FlexibleBody},
    response::{ApiEnvelope, ApiResult},
    state::AppState,
};
use axum::{Json, extract::State};
use utoipa_axum::{router::OpenApiRouter, routes};
use xboard_core::services::monitoring::dispatch::{
    self, DispatchDecision, DispatchOverview, DispatchPolicy,
};

#[utoipa::path(get,path="/api/v2/{secure_path}/system/dispatch",tag="AdminSystem",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path)),
    responses((status=200,description="Dispatch policy, active pauses, protection and audit trail",body=ApiEnvelope<DispatchOverview>)))]
async fn dispatch_overview(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
) -> ApiResult<Json<ApiEnvelope<DispatchOverview>>> {
    Ok(ApiEnvelope::success(
        dispatch::overview(&state.runtime()?.db).await?,
    ))
}

#[utoipa::path(post,path="/api/v2/{secure_path}/system/dispatch/policy",tag="AdminSystem",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path)),request_body=DispatchPolicy,
    responses((status=200,description="Change the versioned dispatch policy",body=ApiEnvelope<bool>)))]
async fn dispatch_policy(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    FlexibleBody(input): FlexibleBody<DispatchPolicy>,
) -> ApiResult<Json<ApiEnvelope<bool>>> {
    Ok(ApiEnvelope::success(
        dispatch::set_policy(&state.runtime()?.db, admin.user().id, input).await?,
    ))
}

#[utoipa::path(post,path="/api/v2/{secure_path}/system/dispatch/decision",tag="AdminSystem",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path)),request_body=DispatchDecision,
    responses((status=200,description="Approve, reject or release a specific dispatch action",body=ApiEnvelope<bool>)))]
async fn dispatch_decision(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    FlexibleBody(input): FlexibleBody<DispatchDecision>,
) -> ApiResult<Json<ApiEnvelope<bool>>> {
    let runtime = state.runtime()?;
    Ok(ApiEnvelope::success(
        dispatch::decide(
            &runtime.db,
            &runtime.node_registry,
            admin.user().id,
            input,
            chrono::Utc::now(),
        )
        .await?,
    ))
}

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(dispatch_overview))
        .routes(routes!(dispatch_policy))
        .routes(routes!(dispatch_decision))
}
