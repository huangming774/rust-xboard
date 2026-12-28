use axum::Json;
use axum::extract::{Path, Query, State};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;
use xboard_core::services::ai::{
    FeedbackReport, ReviewRequest, OperationsAnswer, OperationsQuestion,
    AiProviderDto, AiProviderIdRequest, AiProviderSaveRequest, AiProviderTestResult, AiSettings,
    DigestArchive, DigestCadence, DigestRequest, RagDebugRequest, RagDebugResult, RagProbe,
    RagSettings, RagStatus, TicketAssistance, TicketDraftRequest,
};

use crate::extractors::{AdminUser, FlexibleBody};
use crate::response::{ApiEnvelope, ApiResult};
use crate::state::AppState;

#[utoipa::path(
    get,
    path = "/api/v2/{secure_path}/ai/provider/fetch",
    tag = "AdminAi",
    security(("bearer_auth" = [])),
    params(("secure_path" = String, Path, description = "Dynamic admin secure path")),
    responses((status = 200, description = "Sanitized AI provider configurations", body = ApiEnvelope<Vec<AiProviderDto>>))
)]
pub async fn ai_provider_fetch(
    State(state): State<AppState>,
    Path(_secure_path): Path<String>,
    AdminUser(_admin): AdminUser,
) -> ApiResult<Json<ApiEnvelope<Vec<AiProviderDto>>>> {
    let data = state.ai_service()?.list_providers().await?;
    Ok(ApiEnvelope::success(data))
}

#[utoipa::path(
    post,
    path = "/api/v2/{secure_path}/ai/provider/save",
    tag = "AdminAi",
    security(("bearer_auth" = [])),
    params(("secure_path" = String, Path, description = "Dynamic admin secure path")),
    request_body = AiProviderSaveRequest,
    responses((status = 200, description = "AI provider saved with write-only key", body = ApiEnvelope<AiProviderDto>))
)]
pub async fn ai_provider_save(
    State(state): State<AppState>,
    Path(_secure_path): Path<String>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(req): FlexibleBody<AiProviderSaveRequest>,
) -> ApiResult<Json<ApiEnvelope<AiProviderDto>>> {
    let data = state.ai_service()?.save_provider(&req).await?;
    Ok(ApiEnvelope::success(data))
}

#[utoipa::path(
    post,
    path = "/api/v2/{secure_path}/ai/provider/test",
    tag = "AdminAi",
    security(("bearer_auth" = [])),
    params(("secure_path" = String, Path, description = "Dynamic admin secure path")),
    request_body = AiProviderSaveRequest,
    responses((status = 200, description = "AI provider test succeeded", body = ApiEnvelope<AiProviderTestResult>))
)]
pub async fn ai_provider_test(
    State(state): State<AppState>,
    Path(_secure_path): Path<String>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(req): FlexibleBody<AiProviderSaveRequest>,
) -> ApiResult<Json<ApiEnvelope<AiProviderTestResult>>> {
    let data = state.ai_service()?.test_provider(&req).await?;
    Ok(ApiEnvelope::success(data))
}

#[utoipa::path(
    post,
    path = "/api/v2/{secure_path}/ai/provider/delete",
    tag = "AdminAi",
    security(("bearer_auth" = [])),
    params(("secure_path" = String, Path, description = "Dynamic admin secure path")),
    request_body = AiProviderIdRequest,
    responses((status = 200, description = "Non-default AI provider deleted", body = ApiEnvelope<bool>))
)]
pub async fn ai_provider_delete(
    State(state): State<AppState>,
    Path(_secure_path): Path<String>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(req): FlexibleBody<AiProviderIdRequest>,
) -> ApiResult<Json<ApiEnvelope<bool>>> {
    let data = state.ai_service()?.delete_provider(req.id).await?;
    Ok(ApiEnvelope::success(data))
}

#[utoipa::path(
    post,
    path = "/api/v2/{secure_path}/ai/provider/clearKey",
    tag = "AdminAi",
    security(("bearer_auth" = [])),
    params(("secure_path" = String, Path, description = "Dynamic admin secure path")),
    request_body = AiProviderIdRequest,
    responses((status = 200, description = "AI provider key cleared", body = ApiEnvelope<AiProviderDto>))
)]
pub async fn ai_provider_clear_key(
    State(state): State<AppState>,
    Path(_secure_path): Path<String>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(req): FlexibleBody<AiProviderIdRequest>,
) -> ApiResult<Json<ApiEnvelope<AiProviderDto>>> {
    let data = state.ai_service()?.clear_provider_key(req.id).await?;
    Ok(ApiEnvelope::success(data))
}

#[utoipa::path(
    get,
    path = "/api/v2/{secure_path}/ai/settings/fetch",
    tag = "AdminAi",
    security(("bearer_auth" = [])),
    params(("secure_path" = String, Path, description = "Dynamic admin secure path")),
    responses((status = 200, description = "AI availability, quotas and retention", body = ApiEnvelope<AiSettings>))
)]
pub async fn ai_settings_fetch(
    State(state): State<AppState>,
    Path(_secure_path): Path<String>,
    AdminUser(_admin): AdminUser,
) -> ApiResult<Json<ApiEnvelope<AiSettings>>> {
    let data = state.ai_service()?.get_settings().await?;
    Ok(ApiEnvelope::success(data))
}

#[utoipa::path(
    post,
    path = "/api/v2/{secure_path}/ai/settings/save",
    tag = "AdminAi",
    security(("bearer_auth" = [])),
    params(("secure_path" = String, Path, description = "Dynamic admin secure path")),
    request_body = AiSettings,
    responses((status = 200, description = "AI settings saved", body = ApiEnvelope<AiSettings>))
)]
pub async fn ai_settings_save(
    State(state): State<AppState>,
    Path(_secure_path): Path<String>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(req): FlexibleBody<AiSettings>,
) -> ApiResult<Json<ApiEnvelope<AiSettings>>> {
    let data = state.ai_service()?.save_settings(&req).await?;
    Ok(ApiEnvelope::success(data))
}

#[utoipa::path(get, path="/api/v2/{secure_path}/ai/rag", tag="AdminAi",
    security(("bearer_auth"=[])), params(("secure_path"=String,Path)),
    responses((status=200,description="Retrieval settings and indexing progress",body=ApiEnvelope<RagStatus>)))]
pub async fn rag_status(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
) -> ApiResult<Json<ApiEnvelope<RagStatus>>> {
    Ok(ApiEnvelope::success(
        state.ai_service()?.rag_status().await?,
    ))
}

#[utoipa::path(post, path="/api/v2/{secure_path}/ai/rag/test", tag="AdminAi",
    security(("bearer_auth"=[])), params(("secure_path"=String,Path)), request_body=RagSettings,
    responses((status=200,description="Probe the selected embedding model",body=ApiEnvelope<RagProbe>)))]
pub async fn rag_test(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(req): FlexibleBody<RagSettings>,
) -> ApiResult<Json<ApiEnvelope<RagProbe>>> {
    Ok(ApiEnvelope::success(
        state.ai_service()?.test_rag(&req).await?,
    ))
}

#[utoipa::path(post, path="/api/v2/{secure_path}/ai/rag/save", tag="AdminAi",
    security(("bearer_auth"=[])), params(("secure_path"=String,Path)), request_body=RagSettings,
    responses((status=200,description="Validate and save retrieval settings",body=ApiEnvelope<RagStatus>)))]
pub async fn rag_save(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(req): FlexibleBody<RagSettings>,
) -> ApiResult<Json<ApiEnvelope<RagStatus>>> {
    Ok(ApiEnvelope::success(
        state.ai_service()?.save_rag(&req).await?,
    ))
}

#[utoipa::path(post, path="/api/v2/{secure_path}/ai/rag/rebuild", tag="AdminAi",
    security(("bearer_auth"=[])), params(("secure_path"=String,Path)),
    responses((status=200,description="Schedule all published tutorials for reindexing",body=ApiEnvelope<RagStatus>)))]
pub async fn rag_rebuild(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
) -> ApiResult<Json<ApiEnvelope<RagStatus>>> {
    Ok(ApiEnvelope::success(
        state.ai_service()?.rebuild_rag().await?,
    ))
}

#[derive(serde::Deserialize)]
pub struct TicketQuery {
    id: i64,
}

#[utoipa::path(get,path="/api/v2/{secure_path}/ai/ticket",tag="AdminAi",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path),("id"=i64,Query)),
    responses((status=200,description="Private ticket triage and editable reply",body=ApiEnvelope<TicketAssistance>)))]
pub async fn ticket_assistance(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Query(req): Query<TicketQuery>,
) -> ApiResult<Json<ApiEnvelope<TicketAssistance>>> {
    Ok(ApiEnvelope::success(
        state.ai_service()?.ticket_assistance(req.id).await?,
    ))
}

#[utoipa::path(post,path="/api/v2/{secure_path}/ai/ticket/generate",tag="AdminAi",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path)),request_body=TicketDraftRequest,
    responses((status=200,description="Generate a private draft for this customer turn",body=ApiEnvelope<TicketAssistance>)))]
pub async fn generate_ticket(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(req): FlexibleBody<TicketDraftRequest>,
) -> ApiResult<Json<ApiEnvelope<TicketAssistance>>> {
    Ok(ApiEnvelope::success(
        state.ai_service()?.generate_ticket(req).await?,
    ))
}

#[utoipa::path(get,path="/api/v2/{secure_path}/ai/digests",tag="AdminAi",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path),("cadence"=DigestCadence,Query)),
    responses((status=200,description="Recent daily or weekly operations summaries",body=ApiEnvelope<DigestArchive>)))]
pub async fn digest_archive(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Query(req): Query<DigestRequest>,
) -> ApiResult<Json<ApiEnvelope<DigestArchive>>> {
    Ok(ApiEnvelope::success(
        state.ai_service()?.digests(req.cadence).await?,
    ))
}

#[utoipa::path(post,path="/api/v2/{secure_path}/ai/digests/generate",tag="AdminAi",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path)),request_body=DigestRequest,
    responses((status=200,description="Generate latest closed period and optional AI analysis",body=ApiEnvelope<DigestArchive>)))]
pub async fn generate_digest(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(req): FlexibleBody<DigestRequest>,
) -> ApiResult<Json<ApiEnvelope<DigestArchive>>> {
    Ok(ApiEnvelope::success(
        state.ai_service()?.generate_digest(req.cadence).await?,
    ))
}

#[utoipa::path(post,path="/api/v2/{secure_path}/ai/rag/debug",tag="AdminAi",security(("bearer_auth"=[])),
    params(("secure_path"=String,Path)),request_body=RagDebugRequest,
    responses((status=200,description="Inspect published tutorial ranking",body=ApiEnvelope<RagDebugResult>)))]
async fn rag_debug(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    FlexibleBody(req): FlexibleBody<RagDebugRequest>,
) -> ApiResult<Json<ApiEnvelope<RagDebugResult>>> {
    let result = state.ai_service()?.debug_retrieval(req).await?;
    tracing::info!(admin_id=admin.user().id, elapsed_ms=result.elapsed_ms, hits=result.hits.len(), mode=?result.actual_mode, "RAG retrieval debug");
    Ok(ApiEnvelope::success(result))
}

#[derive(serde::Deserialize)]
pub struct FeedbackPage {
    pub page: Option<u32>,
}

#[utoipa::path(get,path="/api/v2/{secure_path}/ai/feedback",tag="AdminAi",
    security(("bearer_auth"=[])),
    params(("secure_path"=String,Path),("page"=Option<u32>,Query)),
    responses((status=200,description="Recent support ratings and issues",body=ApiEnvelope<FeedbackReport>)))]
pub async fn feedback_report(
    State(state): State<AppState>,
    Path(_secure_path): Path<String>,
    AdminUser(_admin): AdminUser,
    Query(page): Query<FeedbackPage>,
) -> ApiResult<Json<ApiEnvelope<FeedbackReport>>> {
    Ok(ApiEnvelope::success(state.ai_service()?.feedback_report(page.page.unwrap_or(1)).await?))
}

#[utoipa::path(post,path="/api/v2/{secure_path}/ai/feedback/review",tag="AdminAi",
    security(("bearer_auth"=[])),
    params(("secure_path"=String,Path)),
    request_body=ReviewRequest,
    responses((status=200,description="Mark reviewed feedback",body=ApiEnvelope<bool>)))]
pub async fn review_feedback(
    State(state): State<AppState>,
    Path(_secure_path): Path<String>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(req): FlexibleBody<ReviewRequest>,
) -> ApiResult<Json<ApiEnvelope<bool>>> {
    Ok(ApiEnvelope::success(state.ai_service()?.review_feedback(req).await?))
}

#[utoipa::path(post,path="/api/v2/{secure_path}/ai/feedback/guide",tag="AdminAi",
    security(("bearer_auth"=[])),
    params(("secure_path"=String,Path)),
    request_body=ReviewRequest,
    responses((status=200,description="Generate unpublished help article",body=ApiEnvelope<bool>)))]
pub async fn draft_guide(
    State(state): State<AppState>,
    Path(_secure_path): Path<String>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(req): FlexibleBody<ReviewRequest>,
) -> ApiResult<Json<ApiEnvelope<bool>>> {
    Ok(ApiEnvelope::success(state.ai_service()?.draft_guide(req).await?))
}

#[utoipa::path(post,path="/api/v2/{secure_path}/ai/operations",tag="AdminAi",
    security(("bearer_auth"=[])),
    params(("secure_path"=String,Path)),
    request_body=OperationsQuestion,
    responses((status=200,description="Query live nodes, revenue and booked costs",body=ApiEnvelope<OperationsAnswer>)))]
pub async fn operations_question(
    State(state): State<AppState>,
    Path(_secure_path): Path<String>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(req): FlexibleBody<OperationsQuestion>,
) -> ApiResult<Json<ApiEnvelope<OperationsAnswer>>> {
    Ok(ApiEnvelope::success(state.ai_service()?.operations_question(req,&state.runtime()?.node_registry).await?))
}

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(feedback_report))
        .routes(routes!(review_feedback))
        .routes(routes!(rag_status))
        .routes(routes!(rag_debug))
        .routes(routes!(rag_save))
        .routes(routes!(rag_test))
        .routes(routes!(rag_rebuild))
        .routes(routes!(ticket_assistance))
        .routes(routes!(digest_archive))
        .routes(routes!(ai_provider_fetch))
        .routes(routes!(ai_provider_save))
        .routes(routes!(ai_provider_delete))
        .routes(routes!(ai_provider_clear_key))
        .routes(routes!(ai_settings_fetch))
        .routes(routes!(ai_settings_save))
}

/// Long-running AI provider connection test route (up to `provider.timeout_secs <= 600s`),
/// mounted outside the default 30s HTTP request timeout layer while retaining full admin auth,
/// secure_path verification, audit logging, and concurrency limits.
pub fn long_running_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(draft_guide))
        .routes(routes!(operations_question))
        .routes(routes!(ai_provider_test))
        .routes(routes!(generate_ticket))
        .routes(routes!(generate_digest))
}
