use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::ToSchema;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SupportMode {
    #[default]
    Auto,
    Knowledge,
    Plan,
    Guide,
    Chat,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(default)]
pub struct SupportRequest {
    pub mode: SupportMode,
    pub language: Option<String>,
    pub device: Option<String>,
    pub budget_cents: Option<i64>,
    pub traffic_gb: Option<i64>,
    pub devices: Option<i32>,
    pub period: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, ToSchema)]
pub struct ArticleSource {
    pub id: i64,
    pub title: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, ToSchema)]
pub struct PlanMatch {
    pub id: i64,
    pub name: String,
    pub period: String,
    pub price_cents: i64,
    pub symbol: String,
    pub traffic_gb: f64,
    pub device_limit: Option<i32>,
}

#[derive(Clone, Debug, Serialize, Deserialize, ToSchema)]
pub struct SupportLinks {
    pub articles: Vec<ArticleSource>,
    pub plans: Vec<PlanMatch>,
    pub mode: SupportMode,
    pub device: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, ToSchema, FromRow)]
pub struct TicketDraft {
    pub ticket_id: i64,
    pub message_id: i64,
    pub category: String,
    pub summary: String,
    pub draft: String,
    pub by_model: bool,
    pub updated_at: DateTime<Utc>,
}

#[derive(Serialize, ToSchema)]
pub struct TicketAssistance {
    pub item: Option<TicketDraft>,
    pub ai_enabled: bool,
    pub automatic: bool,
}

#[derive(Deserialize, ToSchema)]
pub struct TicketDraftRequest {
    pub ticket_id: i64,
    pub message_id: i64,
}

#[derive(Serialize, ToSchema, FromRow)]
pub struct OpsDigest {
    pub cadence: String,
    pub start_on: NaiveDate,
    pub end_on: NaiveDate,
    pub facts: String,
    pub analysis: Option<String>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum DigestCadence {
    Day,
    Week,
}

#[derive(Deserialize, ToSchema)]
pub struct DigestRequest {
    pub cadence: DigestCadence,
}

#[derive(Serialize, ToSchema)]
pub struct DigestArchive {
    pub items: Vec<OpsDigest>,
    pub ai_enabled: bool,
    pub automatic: bool,
}
