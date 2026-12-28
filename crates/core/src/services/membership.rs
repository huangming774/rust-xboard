//! Membership program: rolling 12-month spend tiers, display-only check-in points with a
//! random prize (wheel / scratch card), tier purchase discounts and renewal traffic bonuses.
//!
//! Tier = highest `v2_member_tier.min_spend` not exceeding the user's paid amount in the trailing
//! 365 days, so tiers can drop when old orders age out. Points are never spendable; they only feed
//! the leaderboard.

use std::collections::HashSet;

use chrono::{DateTime, Datelike, Duration, NaiveDate, Utc};
use rand::RngExt;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{FromRow, PgConnection, PgPool};
use utoipa::ToSchema;

use crate::error::{AppError, AppResult};
use crate::settings::SettingService;

pub const SETTING_ENABLE: &str = "membership_enable";
pub const SETTING_PRIZES: &str = "membership_checkin_prizes";
pub const SETTING_UTC_OFFSET: &str = "membership_checkin_utc_offset";

pub const BYTES_PER_GB: i64 = 1_073_741_824;
const SPEND_WINDOW_DAYS: i64 = 365;
const MAX_TIERS: usize = 10;
const MAX_PRIZES: usize = 12;
pub const TIER_ICONS: &[&str] = &[
    "seed", "leaf", "star", "crown", "gem", "rocket", "flame", "trophy",
];

// =============================================================================
// DTOs
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct MemberTier {
    #[serde(default)]
    pub id: i64,
    pub name: String,
    /// Minimum paid amount in cents within the trailing 365 days.
    pub min_spend: i64,
    /// Percentage off, applied after coupon and personal discounts.
    pub discount_pct: i16,
    /// Extra traffic (GB) granted for each renewal of the current plan.
    pub renewal_bonus_gb: i32,
    pub color: String,
    pub icon: String,
    #[serde(default)]
    pub perks: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CheckinPrize {
    pub label: String,
    pub points: i32,
    pub weight: i32,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PublicPrize {
    pub label: String,
    pub points: i32,
    /// Chance in basis points (1/10000), derived from weights.
    pub chance_bps: i32,
}

#[derive(Debug, Clone, Serialize, FromRow, ToSchema)]
pub struct CheckinDay {
    pub checkin_date: NaiveDate,
    pub points: i32,
}

#[derive(Debug, Clone, Serialize, FromRow, ToSchema)]
pub struct RenewalReward {
    pub trade_no: String,
    pub tier_name: String,
    pub bonus_gb: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MemberOverview {
    pub enabled: bool,
    /// Paid amount (cents) in the trailing 365 days.
    pub spend_12m: i64,
    /// Paid amount (cents) that leaves the window within the next 30 days.
    pub expiring_30d: i64,
    pub tier: Option<MemberTier>,
    pub next_tier: Option<MemberTier>,
    pub tiers: Vec<MemberTier>,
    pub points: i64,
    pub streak: i32,
    pub best_streak: i32,
    pub total_checkins: i32,
    pub rank: Option<i64>,
    pub today: NaiveDate,
    pub checked_in_today: bool,
    pub today_points: Option<i32>,
    pub month_checkins: Vec<CheckinDay>,
    pub prizes: Vec<PublicPrize>,
    pub rewards: Vec<RenewalReward>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CheckinRequest {
    /// `wheel` or `scratch`; purely cosmetic.
    pub mode: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CheckinResult {
    pub prize_index: i32,
    pub label: String,
    pub points: i32,
    pub total_points: i64,
    pub streak: i32,
    pub best_streak: i32,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct LeaderboardEntry {
    pub rank: i64,
    pub name: String,
    pub points: i64,
    pub best_streak: i32,
    pub tier_name: Option<String>,
    pub tier_color: Option<String>,
    pub tier_icon: Option<String>,
    pub is_me: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct Leaderboard {
    pub entries: Vec<LeaderboardEntry>,
    pub my_rank: Option<i64>,
    pub my_points: i64,
}

#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct MemberConfig {
    pub enabled: bool,
    /// Hours east of UTC used to decide the check-in day (e.g. 8 for UTC+8).
    pub utc_offset: i32,
    pub prizes: Vec<CheckinPrize>,
    pub tiers: Vec<MemberTier>,
}

#[derive(Debug, Serialize, FromRow, ToSchema)]
pub struct TierDistribution {
    pub tier_id: Option<i64>,
    pub users: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MemberAdminStats {
    pub checkins_today: i64,
    pub checkins_7d: i64,
    pub renewal_bonus_gb_30d: i64,
    pub tier_discount_30d: i64,
    pub distribution: Vec<TierDistribution>,
}

// =============================================================================
// Pure helpers
// =============================================================================

pub fn default_prizes() -> Vec<CheckinPrize> {
    [
        ("小确幸", 5, 30),
        ("好运", 10, 25),
        ("顺利", 15, 15),
        ("开心", 20, 12),
        ("大吉", 30, 8),
        ("超级幸运", 50, 6),
        ("锦鲤附体", 88, 3),
        ("欧皇降临", 188, 1),
    ]
    .into_iter()
    .map(|(label, points, weight)| CheckinPrize {
        label: label.to_string(),
        points,
        weight,
    })
    .collect()
}

/// Highest tier whose threshold the spend reaches. `tiers` must be sorted by `min_spend` ASC.
pub fn pick_tier(tiers: &[MemberTier], spend: i64) -> Option<&MemberTier> {
    tiers.iter().rev().find(|t| spend >= t.min_spend)
}

pub fn next_tier(tiers: &[MemberTier], spend: i64) -> Option<&MemberTier> {
    tiers.iter().find(|t| t.min_spend > spend)
}

/// Tier discount on the amount left after coupon and personal discounts (rounded half up).
pub fn tier_discount(amount: i64, pct: i16) -> i64 {
    if amount <= 0 || pct <= 0 {
        return 0;
    }
    let pct = i128::from(pct.min(100));
    (((i128::from(amount) * pct) + 50) / 100).min(i128::from(amount)) as i64
}

/// Weighted random index; `roll` must be in `0..total_weight`.
pub fn prize_for_roll(prizes: &[CheckinPrize], roll: i64) -> usize {
    let mut acc = 0_i64;
    for (idx, prize) in prizes.iter().enumerate() {
        acc += i64::from(prize.weight.max(0));
        if roll < acc {
            return idx;
        }
    }
    prizes.len().saturating_sub(1)
}

pub fn public_prizes(prizes: &[CheckinPrize]) -> Vec<PublicPrize> {
    let total: i64 = prizes.iter().map(|p| i64::from(p.weight.max(0))).sum();
    prizes
        .iter()
        .map(|p| PublicPrize {
            label: p.label.clone(),
            points: p.points,
            chance_bps: if total > 0 {
                ((i64::from(p.weight.max(0)) * 10_000) / total) as i32
            } else {
                0
            },
        })
        .collect()
}

/// Streak still counts only if the last check-in was today or yesterday.
pub fn live_streak(streak: i32, last: Option<NaiveDate>, today: NaiveDate) -> i32 {
    match last {
        Some(d) if d == today || Some(d) == today.pred_opt() => streak,
        _ => 0,
    }
}

pub fn mask_email(email: &str) -> String {
    let local = email.split('@').next().unwrap_or("");
    let head: String = local.chars().take(2).collect();
    if head.is_empty() {
        "匿名用户".to_string()
    } else {
        format!("{head}***")
    }
}

pub fn local_today(now: DateTime<Utc>, utc_offset: i32) -> NaiveDate {
    (now + Duration::hours(i64::from(utc_offset.clamp(-12, 14)))).date_naive()
}

fn is_hex_color(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].chars().all(|c| c.is_ascii_hexdigit())
}

pub fn validate_config(cfg: &MemberConfig) -> AppResult<()> {
    if !(-12..=14).contains(&cfg.utc_offset) {
        return Err(AppError::validation("签到时区偏移需在 -12 到 14 小时之间"));
    }
    if cfg.prizes.len() < 2 || cfg.prizes.len() > MAX_PRIZES {
        return Err(AppError::validation("签到奖池需要 2 到 12 个奖项"));
    }
    for p in &cfg.prizes {
        let len = p.label.trim().chars().count();
        if len == 0 || len > 16 {
            return Err(AppError::validation("奖项名称需为 1 到 16 个字符"));
        }
        if !(0..=10_000).contains(&p.points) || !(1..=10_000).contains(&p.weight) {
            return Err(AppError::validation("奖项积分需在 0-10000，权重需在 1-10000"));
        }
    }
    if cfg.tiers.is_empty() || cfg.tiers.len() > MAX_TIERS {
        return Err(AppError::validation("会员等级需要 1 到 10 个"));
    }
    if !cfg.tiers.iter().any(|t| t.min_spend == 0) {
        return Err(AppError::validation("至少需要一个消费门槛为 0 的入门等级"));
    }
    let mut seen = HashSet::new();
    for t in &cfg.tiers {
        let len = t.name.trim().chars().count();
        if len == 0 || len > 32 {
            return Err(AppError::validation("等级名称需为 1 到 32 个字符"));
        }
        if t.min_spend < 0 || !seen.insert(t.min_spend) {
            return Err(AppError::validation("等级消费门槛不能为负且不能重复"));
        }
        if !(0..=50).contains(&t.discount_pct) {
            return Err(AppError::validation("等级折扣需在 0% 到 50% 之间"));
        }
        if !(0..=10_240).contains(&t.renewal_bonus_gb) {
            return Err(AppError::validation("续费赠送流量需在 0 到 10240 GB 之间"));
        }
        if !is_hex_color(&t.color) {
            return Err(AppError::validation("等级颜色需为 #RRGGBB 格式"));
        }
        if !TIER_ICONS.contains(&t.icon.as_str()) {
            return Err(AppError::validation("不支持的等级图标"));
        }
        if t.perks.chars().count() > 255 {
            return Err(AppError::validation("等级权益描述不能超过 255 个字符"));
        }
    }
    Ok(())
}

// =============================================================================
// Settings
// =============================================================================

pub async fn is_enabled(settings: &SettingService) -> AppResult<bool> {
    settings.get_bool(SETTING_ENABLE, false).await
}

pub async fn load_prizes(settings: &SettingService) -> AppResult<Vec<CheckinPrize>> {
    let parsed = settings
        .get(SETTING_PRIZES)
        .await?
        .and_then(|v| match v {
            serde_json::Value::String(s) => serde_json::from_str::<Vec<CheckinPrize>>(&s).ok(),
            other => serde_json::from_value::<Vec<CheckinPrize>>(other).ok(),
        })
        .filter(|p| p.len() >= 2);
    Ok(parsed.unwrap_or_else(default_prizes))
}

pub async fn utc_offset(settings: &SettingService) -> AppResult<i32> {
    Ok(settings.get_i64(SETTING_UTC_OFFSET, 8).await?.clamp(-12, 14) as i32)
}

// =============================================================================
// Queries usable inside order transactions
// =============================================================================

pub async fn load_tiers(conn: &mut PgConnection) -> AppResult<Vec<MemberTier>> {
    Ok(sqlx::query_as(
        "SELECT id, name, min_spend, discount_pct, renewal_bonus_gb, color, icon, perks
         FROM v2_member_tier ORDER BY min_spend ASC, id ASC",
    )
    .fetch_all(conn)
    .await?)
}

/// Paid amount (cents) between `from` and `to`, counting balance deductions as real spend.
async fn spend_between(
    conn: &mut PgConnection,
    user_id: i64,
    from: DateTime<Utc>,
    to: DateTime<Utc>,
) -> AppResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT COALESCE(SUM(total_amount + COALESCE(balance_amount, 0)), 0)::bigint
         FROM v2_order
         WHERE user_id = $1 AND status IN (3, 4) AND paid_at >= $2 AND paid_at <= $3",
    )
    .bind(user_id)
    .bind(from)
    .bind(to)
    .fetch_one(conn)
    .await?)
}

pub async fn rolling_spend(
    conn: &mut PgConnection,
    user_id: i64,
    now: DateTime<Utc>,
) -> AppResult<i64> {
    spend_between(conn, user_id, now - Duration::days(SPEND_WINDOW_DAYS), now).await
}

/// Current tier for the user (`None` when no tier matches).
pub async fn tier_for_user(
    conn: &mut PgConnection,
    user_id: i64,
    now: DateTime<Utc>,
) -> AppResult<Option<MemberTier>> {
    let tiers = load_tiers(&mut *conn).await?;
    if tiers.is_empty() {
        return Ok(None);
    }
    let spend = rolling_spend(conn, user_id, now).await?;
    Ok(pick_tier(&tiers, spend).cloned())
}

// =============================================================================
// User features
// =============================================================================

#[derive(FromRow)]
struct PointRow {
    points: i64,
    streak: i32,
    best_streak: i32,
    total_checkins: i32,
    last_checkin: Option<NaiveDate>,
}

pub async fn overview(
    db: &PgPool,
    settings: &SettingService,
    user_id: i64,
    now: DateTime<Utc>,
) -> AppResult<MemberOverview> {
    let enabled = is_enabled(settings).await?;
    let offset = utc_offset(settings).await?;
    let prizes = load_prizes(settings).await?;
    let today = local_today(now, offset);

    let mut conn = db.acquire().await?;
    let tiers = load_tiers(&mut conn).await?;
    let spend = rolling_spend(&mut conn, user_id, now).await?;
    let window_start = now - Duration::days(SPEND_WINDOW_DAYS);
    let expiring_30d =
        spend_between(&mut conn, user_id, window_start, window_start + Duration::days(30)).await?;

    let point: Option<PointRow> = sqlx::query_as(
        "SELECT points, streak, best_streak, total_checkins, last_checkin
         FROM v2_member_point WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(&mut *conn)
    .await?;

    let month_start = today.with_day(1).unwrap_or(today);
    let month_checkins: Vec<CheckinDay> = sqlx::query_as(
        "SELECT checkin_date, points FROM v2_member_checkin
         WHERE user_id = $1 AND checkin_date >= $2 AND checkin_date <= $3
         ORDER BY checkin_date ASC",
    )
    .bind(user_id)
    .bind(month_start)
    .bind(today)
    .fetch_all(&mut *conn)
    .await?;
    let today_points = month_checkins
        .iter()
        .find(|d| d.checkin_date == today)
        .map(|d| d.points);

    let rank = match &point {
        Some(p) if p.points > 0 => Some(
            sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*)::bigint + 1 FROM v2_member_point mp
                 JOIN v2_user u ON u.id = mp.user_id
                 WHERE mp.points > $1 AND NOT u.banned",
            )
            .bind(p.points)
            .fetch_one(&mut *conn)
            .await?,
        ),
        _ => None,
    };

    let rewards: Vec<RenewalReward> = sqlx::query_as(
        "SELECT o.trade_no, r.tier_name, r.bonus_gb, r.created_at
         FROM v2_member_reward r JOIN v2_order o ON o.id = r.order_id
         WHERE r.user_id = $1 ORDER BY r.created_at DESC LIMIT 10",
    )
    .bind(user_id)
    .fetch_all(&mut *conn)
    .await?;

    let (points, streak, best_streak, total_checkins) = point
        .map(|p| {
            (
                p.points,
                live_streak(p.streak, p.last_checkin, today),
                p.best_streak,
                p.total_checkins,
            )
        })
        .unwrap_or((0, 0, 0, 0));

    Ok(MemberOverview {
        enabled,
        spend_12m: spend,
        expiring_30d,
        tier: pick_tier(&tiers, spend).cloned(),
        next_tier: next_tier(&tiers, spend).cloned(),
        tiers,
        points,
        streak,
        best_streak,
        total_checkins,
        rank,
        today,
        checked_in_today: today_points.is_some(),
        today_points,
        month_checkins,
        prizes: public_prizes(&prizes),
        rewards,
    })
}

pub async fn checkin(
    db: &PgPool,
    settings: &SettingService,
    user_id: i64,
    mode: &str,
    now: DateTime<Utc>,
) -> AppResult<CheckinResult> {
    if !is_enabled(settings).await? {
        return Err(AppError::business(400, 400, "会员签到暂未开放"));
    }
    if !matches!(mode, "wheel" | "scratch") {
        return Err(AppError::validation("不支持的签到玩法"));
    }
    let prizes = load_prizes(settings).await?;
    let today = local_today(now, utc_offset(settings).await?);
    let total_weight: i64 = prizes.iter().map(|p| i64::from(p.weight.max(0))).sum();
    if total_weight <= 0 {
        return Err(AppError::business(500, 500, "签到奖池配置无效"));
    }
    let roll = rand::rng().random_range(0..total_weight);
    let idx = prize_for_roll(&prizes, roll);
    let prize = &prizes[idx];

    let mut tx = db.begin().await?;
    let inserted: Option<i64> = sqlx::query_scalar(
        "INSERT INTO v2_member_checkin (user_id, checkin_date, points, prize_index, mode, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, checkin_date) DO NOTHING
         RETURNING user_id",
    )
    .bind(user_id)
    .bind(today)
    .bind(prize.points)
    .bind(idx as i16)
    .bind(mode)
    .bind(now)
    .fetch_optional(&mut *tx)
    .await?;
    if inserted.is_none() {
        tx.rollback().await?;
        return Err(AppError::business(400, 400, "今天已经签到过了，明天再来吧"));
    }

    let (total_points, streak, best_streak): (i64, i32, i32) = sqlx::query_as(
        "INSERT INTO v2_member_point AS p
             (user_id, points, streak, best_streak, total_checkins, last_checkin, updated_at)
         VALUES ($1, $2, 1, 1, 1, $3, $4)
         ON CONFLICT (user_id) DO UPDATE SET
             points = p.points + EXCLUDED.points,
             streak = CASE WHEN p.last_checkin = EXCLUDED.last_checkin - 1 THEN p.streak + 1 ELSE 1 END,
             best_streak = GREATEST(p.best_streak,
                 CASE WHEN p.last_checkin = EXCLUDED.last_checkin - 1 THEN p.streak + 1 ELSE 1 END),
             total_checkins = p.total_checkins + 1,
             last_checkin = EXCLUDED.last_checkin,
             updated_at = EXCLUDED.updated_at
         RETURNING points, streak, best_streak",
    )
    .bind(user_id)
    .bind(i64::from(prize.points))
    .bind(today)
    .bind(now)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(CheckinResult {
        prize_index: idx as i32,
        label: prize.label.clone(),
        points: prize.points,
        total_points,
        streak,
        best_streak,
    })
}

#[derive(FromRow)]
struct BoardRow {
    user_id: i64,
    email: String,
    points: i64,
    best_streak: i32,
    spend: i64,
}

pub async fn leaderboard(
    db: &PgPool,
    user_id: Option<i64>,
    now: DateTime<Utc>,
    limit: i64,
) -> AppResult<Leaderboard> {
    let mut conn = db.acquire().await?;
    let tiers = load_tiers(&mut conn).await?;
    let rows: Vec<BoardRow> = sqlx::query_as(
        "SELECT mp.user_id, u.email, mp.points, mp.best_streak,
                COALESCE((
                    SELECT SUM(o.total_amount + COALESCE(o.balance_amount, 0))
                    FROM v2_order o
                    WHERE o.user_id = mp.user_id AND o.status IN (3, 4) AND o.paid_at >= $1
                ), 0)::bigint AS spend
         FROM v2_member_point mp
         JOIN v2_user u ON u.id = mp.user_id
         WHERE mp.points > 0 AND NOT u.banned
         ORDER BY mp.points DESC, mp.updated_at ASC
         LIMIT $2",
    )
    .bind(now - Duration::days(SPEND_WINDOW_DAYS))
    .bind(limit.clamp(1, 100))
    .fetch_all(&mut *conn)
    .await?;

    // Standard competition ranking (1, 2, 2, 4) on points.
    let mut entries = Vec::with_capacity(rows.len());
    let mut prev_points = None;
    let mut prev_rank = 0_i64;
    for (i, row) in rows.into_iter().enumerate() {
        let rank = if prev_points == Some(row.points) {
            prev_rank
        } else {
            i as i64 + 1
        };
        prev_points = Some(row.points);
        prev_rank = rank;
        let tier = pick_tier(&tiers, row.spend);
        entries.push(LeaderboardEntry {
            rank,
            name: mask_email(&row.email),
            points: row.points,
            best_streak: row.best_streak,
            tier_name: tier.map(|t| t.name.clone()),
            tier_color: tier.map(|t| t.color.clone()),
            tier_icon: tier.map(|t| t.icon.clone()),
            is_me: Some(row.user_id) == user_id,
        });
    }

    let (my_rank, my_points) = if let Some(uid) = user_id {
        let mine: Option<i64> =
            sqlx::query_scalar("SELECT points FROM v2_member_point WHERE user_id = $1")
                .bind(uid)
                .fetch_optional(&mut *conn)
                .await?;
        match mine {
            Some(p) if p > 0 => {
                let rank: i64 = sqlx::query_scalar(
                    "SELECT COUNT(*)::bigint + 1 FROM v2_member_point mp
                     JOIN v2_user u ON u.id = mp.user_id
                     WHERE mp.points > $1 AND NOT u.banned",
                )
                .bind(p)
                .fetch_one(&mut *conn)
                .await?;
                (Some(rank), p)
            }
            _ => (None, 0),
        }
    } else {
        (None, 0)
    };

    Ok(Leaderboard {
        entries,
        my_rank,
        my_points,
    })
}

// =============================================================================
// Admin
// =============================================================================

pub async fn load_config(db: &PgPool, settings: &SettingService) -> AppResult<MemberConfig> {
    let mut conn = db.acquire().await?;
    Ok(MemberConfig {
        enabled: is_enabled(settings).await?,
        utc_offset: utc_offset(settings).await?,
        prizes: load_prizes(settings).await?,
        tiers: load_tiers(&mut conn).await?,
    })
}

pub async fn save_config(
    db: &PgPool,
    settings: &SettingService,
    mut cfg: MemberConfig,
) -> AppResult<MemberConfig> {
    for t in &mut cfg.tiers {
        t.name = t.name.trim().to_string();
        t.perks = t.perks.trim().to_string();
        t.color = t.color.trim().to_ascii_lowercase();
    }
    for p in &mut cfg.prizes {
        p.label = p.label.trim().to_string();
    }
    validate_config(&cfg)?;

    let mut tx = db.begin().await?;
    let keep: Vec<i64> = cfg.tiers.iter().map(|t| t.id).filter(|id| *id > 0).collect();
    sqlx::query("DELETE FROM v2_member_tier WHERE NOT (id = ANY($1))")
        .bind(&keep)
        .execute(&mut *tx)
        .await?;
    for t in &cfg.tiers {
        let updated = if t.id > 0 {
            sqlx::query(
                "UPDATE v2_member_tier SET name=$1, min_spend=$2, discount_pct=$3,
                     renewal_bonus_gb=$4, color=$5, icon=$6, perks=$7, updated_at=now()
                 WHERE id=$8",
            )
            .bind(&t.name)
            .bind(t.min_spend)
            .bind(t.discount_pct)
            .bind(t.renewal_bonus_gb)
            .bind(&t.color)
            .bind(&t.icon)
            .bind(&t.perks)
            .bind(t.id)
            .execute(&mut *tx)
            .await?
            .rows_affected()
                > 0
        } else {
            false
        };
        if !updated {
            sqlx::query(
                "INSERT INTO v2_member_tier
                     (name, min_spend, discount_pct, renewal_bonus_gb, color, icon, perks)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)",
            )
            .bind(&t.name)
            .bind(t.min_spend)
            .bind(t.discount_pct)
            .bind(t.renewal_bonus_gb)
            .bind(&t.color)
            .bind(&t.icon)
            .bind(&t.perks)
            .execute(&mut *tx)
            .await?;
        }
    }
    tx.commit().await?;

    settings.set(SETTING_ENABLE, json!(cfg.enabled)).await?;
    settings.set(SETTING_UTC_OFFSET, json!(cfg.utc_offset)).await?;
    settings.set(SETTING_PRIZES, json!(cfg.prizes)).await?;
    load_config(db, settings).await
}

pub async fn admin_stats(
    db: &PgPool,
    settings: &SettingService,
    now: DateTime<Utc>,
) -> AppResult<MemberAdminStats> {
    let today = local_today(now, utc_offset(settings).await?);
    let week_ago = today - Duration::days(6);
    let since = now - Duration::days(30);
    let (checkins_today, checkins_7d): (i64, i64) = sqlx::query_as(
        "SELECT COUNT(*) FILTER (WHERE checkin_date = $1)::bigint,
                COUNT(*)::bigint
         FROM v2_member_checkin WHERE checkin_date >= $2 AND checkin_date <= $1",
    )
    .bind(today)
    .bind(week_ago)
    .fetch_one(db)
    .await?;
    let renewal_bonus_gb_30d: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(bonus_gb), 0)::bigint FROM v2_member_reward WHERE created_at >= $1",
    )
    .bind(since)
    .fetch_one(db)
    .await?;
    let tier_discount_30d: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(tier_discount_amount), 0)::bigint FROM v2_order
         WHERE status IN (3, 4) AND paid_at >= $1",
    )
    .bind(since)
    .fetch_one(db)
    .await?;
    // Users per tier among paying users of the trailing year (non-payers sit in the 0 tier).
    let distribution: Vec<TierDistribution> = sqlx::query_as(
        "WITH spend AS (
             SELECT user_id, SUM(total_amount + COALESCE(balance_amount, 0))::bigint AS s
             FROM v2_order WHERE status IN (3, 4) AND paid_at >= $1 GROUP BY user_id
         )
         SELECT (SELECT t.id FROM v2_member_tier t WHERE t.min_spend <= sp.s
                 ORDER BY t.min_spend DESC LIMIT 1) AS tier_id,
                COUNT(*)::bigint AS users
         FROM spend sp GROUP BY 1",
    )
    .bind(now - Duration::days(SPEND_WINDOW_DAYS))
    .fetch_all(db)
    .await?;
    Ok(MemberAdminStats {
        checkins_today,
        checkins_7d,
        renewal_bonus_gb_30d,
        tier_discount_30d,
        distribution,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tier(min: i64, pct: i16) -> MemberTier {
        MemberTier {
            id: min,
            name: format!("T{min}"),
            min_spend: min,
            discount_pct: pct,
            renewal_bonus_gb: 0,
            color: "#123456".into(),
            icon: "star".into(),
            perks: String::new(),
        }
    }

    #[test]
    fn tier_selection_follows_rolling_spend_thresholds() {
        let tiers = vec![tier(0, 0), tier(10_000, 3), tier(30_000, 5)];
        assert_eq!(pick_tier(&tiers, 0).unwrap().min_spend, 0);
        assert_eq!(pick_tier(&tiers, 9_999).unwrap().min_spend, 0);
        assert_eq!(pick_tier(&tiers, 10_000).unwrap().min_spend, 10_000);
        assert_eq!(pick_tier(&tiers, 99_999).unwrap().min_spend, 30_000);
        assert_eq!(next_tier(&tiers, 10_000).unwrap().min_spend, 30_000);
        assert!(next_tier(&tiers, 30_000).is_none());
        assert!(pick_tier(&[tier(100, 1)], 50).is_none());
    }

    #[test]
    fn tier_discount_rounds_half_up_and_never_exceeds_amount() {
        assert_eq!(tier_discount(1_700, 5), 85);
        assert_eq!(tier_discount(1_999, 3), 60); // 59.97 -> 60
        assert_eq!(tier_discount(10, 0), 0);
        assert_eq!(tier_discount(0, 10), 0);
        assert_eq!(tier_discount(1, 50), 1);
    }

    #[test]
    fn weighted_roll_covers_every_prize_band() {
        let prizes = default_prizes();
        let total: i64 = prizes.iter().map(|p| i64::from(p.weight)).sum();
        assert_eq!(prize_for_roll(&prizes, 0), 0);
        assert_eq!(prize_for_roll(&prizes, 29), 0);
        assert_eq!(prize_for_roll(&prizes, 30), 1);
        assert_eq!(prize_for_roll(&prizes, total - 1), prizes.len() - 1);
        let chances: i32 = public_prizes(&prizes).iter().map(|p| p.chance_bps).sum();
        assert!((9_990..=10_000).contains(&chances));
    }

    #[test]
    fn streak_resets_after_a_missed_day_and_today_uses_offset() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 28).unwrap();
        assert_eq!(live_streak(5, Some(today), today), 5);
        assert_eq!(live_streak(5, today.pred_opt(), today), 5);
        assert_eq!(live_streak(5, Some(today - Duration::days(2)), today), 0);
        let now = DateTime::parse_from_rfc3339("2026-12-27T17:30:00Z")
            .unwrap()
            .with_timezone(&Utc);
        assert_eq!(local_today(now, 8), today);
        assert_eq!(local_today(now, 0), today.pred_opt().unwrap());
        assert_eq!(mask_email("alice@example.com"), "al***");
    }

    #[test]
    fn config_validation_rejects_unsafe_values() {
        let ok = MemberConfig {
            enabled: true,
            utc_offset: 8,
            prizes: default_prizes(),
            tiers: vec![tier(0, 0), tier(10_000, 5)],
        };
        assert!(validate_config(&ok).is_ok());
        let mut bad = MemberConfig { tiers: vec![tier(100, 0)], ..ok };
        assert!(validate_config(&bad).is_err());
        bad.tiers = vec![tier(0, 0), tier(0, 5)];
        assert!(validate_config(&bad).is_err());
        bad.tiers = vec![tier(0, 60)];
        assert!(validate_config(&bad).is_err());
        bad.tiers = vec![tier(0, 0)];
        bad.prizes.truncate(1);
        assert!(validate_config(&bad).is_err());
    }
}
