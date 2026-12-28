use axum::{Json, extract::State};
use chrono::Utc;
use utoipa_axum::{router::OpenApiRouter, routes};
use xboard_core::services::membership::{
    self, CheckinRequest, CheckinResult, Leaderboard, MemberOverview,
};

use crate::extractors::{AuthUser, FlexibleBody};
use crate::response::{ApiEnvelope, ApiResult};
use crate::state::AppState;

#[utoipa::path(get, path = "/api/v1/user/member/overview", tag = "User",
    responses((status = 200, description = "Tier, points, check-in calendar and renewal rewards",
        body = ApiEnvelope<MemberOverview>)))]
pub async fn member_overview(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> ApiResult<Json<ApiEnvelope<MemberOverview>>> {
    let core = state.runtime()?;
    Ok(ApiEnvelope::success(
        membership::overview(&core.db, &core.settings, user.id, Utc::now()).await?,
    ))
}

#[utoipa::path(post, path = "/api/v1/user/member/checkin", tag = "User",
    request_body = CheckinRequest,
    responses((status = 200, description = "Daily check-in with a server-drawn random prize",
        body = ApiEnvelope<CheckinResult>),
        (status = 400, description = "Already checked in today or membership disabled")))]
pub async fn member_checkin(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    FlexibleBody(req): FlexibleBody<CheckinRequest>,
) -> ApiResult<Json<ApiEnvelope<CheckinResult>>> {
    let core = state.runtime()?;
    Ok(ApiEnvelope::success(
        membership::checkin(&core.db, &core.settings, user.id, &req.mode, Utc::now()).await?,
    ))
}

#[utoipa::path(get, path = "/api/v1/user/member/leaderboard", tag = "User",
    responses((status = 200, description = "Top 20 points with masked names", body = ApiEnvelope<Leaderboard>)))]
pub async fn member_leaderboard(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> ApiResult<Json<ApiEnvelope<Leaderboard>>> {
    let core = state.runtime()?;
    Ok(ApiEnvelope::success(
        membership::leaderboard(&core.db, Some(user.id), Utc::now(), 20).await?,
    ))
}

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(member_overview))
        .routes(routes!(member_checkin))
        .routes(routes!(member_leaderboard))
}
