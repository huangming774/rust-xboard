use axum::{Json, extract::State};
use chrono::Utc;
use utoipa_axum::{router::OpenApiRouter, routes};
use xboard_core::services::membership::{self, Leaderboard, MemberAdminStats, MemberConfig};

use crate::{
    extractors::{AdminUser, FlexibleBody},
    response::{ApiEnvelope, ApiResult},
    state::AppState,
};

#[utoipa::path(get, path = "/api/v2/{secure_path}/member/config", tag = "AdminConfig",
    security(("bearer_auth" = [])), params(("secure_path" = String, Path)),
    responses((status = 200, description = "Membership tiers, check-in prizes and switch",
        body = ApiEnvelope<MemberConfig>)))]
pub async fn member_config(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
) -> ApiResult<Json<ApiEnvelope<MemberConfig>>> {
    let core = state.runtime()?;
    Ok(ApiEnvelope::success(
        membership::load_config(&core.db, &core.settings).await?,
    ))
}

#[utoipa::path(post, path = "/api/v2/{secure_path}/member/config/save", tag = "AdminConfig",
    security(("bearer_auth" = [])), params(("secure_path" = String, Path)),
    request_body = MemberConfig,
    responses((status = 200, description = "Saved configuration", body = ApiEnvelope<MemberConfig>)))]
pub async fn member_config_save(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    FlexibleBody(input): FlexibleBody<MemberConfig>,
) -> ApiResult<Json<ApiEnvelope<MemberConfig>>> {
    let core = state.runtime()?;
    Ok(ApiEnvelope::success(
        membership::save_config(&core.db, &core.settings, input).await?,
    ))
}

#[utoipa::path(get, path = "/api/v2/{secure_path}/member/stats", tag = "AdminStat",
    security(("bearer_auth" = [])), params(("secure_path" = String, Path)),
    responses((status = 200, description = "Check-in activity, rewards and tier distribution",
        body = ApiEnvelope<MemberAdminStats>)))]
pub async fn member_stats(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
) -> ApiResult<Json<ApiEnvelope<MemberAdminStats>>> {
    let core = state.runtime()?;
    Ok(ApiEnvelope::success(
        membership::admin_stats(&core.db, &core.settings, Utc::now()).await?,
    ))
}

#[utoipa::path(get, path = "/api/v2/{secure_path}/member/leaderboard", tag = "AdminStat",
    security(("bearer_auth" = [])), params(("secure_path" = String, Path)),
    responses((status = 200, description = "Top 50 points", body = ApiEnvelope<Leaderboard>)))]
pub async fn member_leaderboard_admin(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
) -> ApiResult<Json<ApiEnvelope<Leaderboard>>> {
    let core = state.runtime()?;
    Ok(ApiEnvelope::success(
        membership::leaderboard(&core.db, None, Utc::now(), 50).await?,
    ))
}

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(member_config))
        .routes(routes!(member_config_save))
        .routes(routes!(member_stats))
        .routes(routes!(member_leaderboard_admin))
}
