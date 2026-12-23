use crate::error::{AppError, AppResult};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};
use utoipa::ToSchema;

#[derive(Debug, Deserialize, ToSchema)]
pub struct ReportFilter {
    pub start: NaiveDate,
    pub end: NaiveDate,
    pub grain: String,
}

impl ReportFilter {
    fn bounds(&self) -> AppResult<(DateTime<Utc>, DateTime<Utc>)> {
        let days = (self.end - self.start).num_days();
        if !matches!(self.grain.as_str(), "day" | "week" | "month" | "year")
            || !(0..=3660).contains(&days)
            || self.end > Utc::now().date_naive()
        {
            return Err(AppError::validation(
                "请选择有效的统计周期和日期范围，最长十年",
            ));
        }
        Ok((
            self.start.and_time(chrono::NaiveTime::MIN).and_utc(),
            self.end
                .succ_opt()
                .ok_or_else(|| AppError::validation("Invalid end date"))?
                .and_time(chrono::NaiveTime::MIN)
                .and_utc(),
        ))
    }
}

#[derive(Serialize, FromRow, ToSchema)]
pub struct ReportSummary {
    pub registrations: i64,
    pub converted: i64,
    pub first_payers: i64,
    pub due: i64,
    pub renewed: i64,
    pub tracking_since: DateTime<Utc>,
    pub expiring: i64,
}
#[derive(Serialize, FromRow, ToSchema)]
pub struct RevenuePoint {
    pub day: NaiveDate,
    pub revenue: i64,
    pub orders: i64,
}
#[derive(Serialize, FromRow, ToSchema)]
pub struct PlanSales {
    pub id: i64,
    pub name: String,
    pub orders: i64,
    pub revenue: i64,
}
#[derive(Serialize, FromRow, ToSchema)]
pub struct ChannelStats {
    pub id: i64,
    pub name: String,
    pub attempts: i64,
    pub paid: i64,
}
#[derive(Serialize, FromRow, ToSchema)]
pub struct NodeCost {
    pub id: i64,
    pub name: String,
    pub current_node: bool,
    pub bytes: i64,
    pub cost: Option<i64>,
}
#[derive(Serialize, Deserialize, FromRow, ToSchema)]
pub struct CostEntry {
    pub server_id: i64,
    pub booked_on: NaiveDate,
    pub amount: i64,
}
#[derive(Serialize, FromRow, ToSchema)]
pub struct ExpiringAccount {
    pub id: i64,
    pub email: String,
    pub expired_at: DateTime<Utc>,
}

#[derive(Serialize, ToSchema)]
pub struct BusinessReport {
    pub symbol: String,
    pub summary: ReportSummary,
    pub trend: Vec<RevenuePoint>,
    pub plans: Vec<PlanSales>,
    pub channels: Vec<ChannelStats>,
    pub nodes: Vec<NodeCost>,
    pub entries: Vec<CostEntry>,
    pub expiring: Vec<ExpiringAccount>,
}

pub async fn report(
    db: &PgPool,
    filter: &ReportFilter,
    symbol: String,
) -> AppResult<BusinessReport> {
    let (start, end) = filter.bounds()?;
    let mut tx = db.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let summary = sqlx::query_as(include_str!("insights/summary.sql"))
        .bind(start)
        .bind(end)
        .fetch_one(&mut *tx)
        .await?;
    let trend = sqlx::query_as(include_str!("insights/trend.sql"))
        .bind(start)
        .bind(end)
        .bind(&filter.grain)
        .fetch_all(&mut *tx)
        .await?;
    let plans=sqlx::query_as(
        "SELECT o.plan_id id, coalesce(p.name,'已删除套餐') AS name, count(*) orders, sum(o.total_amount)::bigint revenue
        FROM v2_order o LEFT JOIN v2_plan p ON p.id=o.plan_id
        WHERE o.paid_at >= $1 AND o.paid_at < $2 AND o.status IN (3,4) AND o.total_amount > 0
        GROUP BY o.plan_id,p.name ORDER BY revenue DESC,orders DESC,id"
    ).bind(start).bind(end).fetch_all(&mut *tx).await?;
    // A user can reopen checkout several times. Count each order once per offered channel.
    let channels=sqlx::query_as(
        "WITH attempts AS (SELECT DISTINCT order_id,payment_id FROM v2_order_payment_attempt
         WHERE created_at >= $1 AND created_at < $2 AND payable_amount>0)
         SELECT p.id,p.name,count(*) attempts,
            count(*) FILTER(WHERE o.status IN (3,4) AND o.paid_at < $2 AND o.payment_id=p.id AND NOT o.manual_paid) paid
         FROM attempts a JOIN v2_payment p ON p.id=a.payment_id JOIN v2_order o ON o.id=a.order_id
         GROUP BY p.id,p.name ORDER BY attempts DESC,p.id"
    ).bind(start).bind(end).fetch_all(&mut *tx).await?;
    let nodes = sqlx::query_as(include_str!("insights/costs.sql"))
        .bind(start)
        .bind(end)
        .fetch_all(&mut *tx)
        .await?;
    let entries=sqlx::query_as("SELECT server_id,booked_on,amount FROM v2_node_expense WHERE booked_on BETWEEN $1 AND $2 ORDER BY booked_on DESC,server_id")
        .bind(filter.start).bind(filter.end).fetch_all(&mut *tx).await?;
    let expiring=sqlx::query_as("SELECT id,email,expired_at FROM v2_user WHERE plan_id IS NOT NULL AND NOT banned
        AND expired_at > now() AND expired_at <= now()+interval '7 days' ORDER BY expired_at,id LIMIT 100")
        .fetch_all(&mut *tx).await?;
    tx.commit().await?;
    Ok(BusinessReport {
        summary,
        trend,
        plans,
        channels,
        nodes,
        entries,
        expiring,
        symbol,
    })
}

pub async fn save_cost(db: &PgPool, entry: &CostEntry) -> AppResult<bool> {
    if !(0..=1_000_000_000_000).contains(&entry.amount) || entry.booked_on > Utc::now().date_naive()
    {
        return Err(AppError::validation("节点成本或日期无效"));
    }
    let done = sqlx::query(
        "INSERT INTO v2_node_expense(server_id,server_name,booked_on,amount)
        SELECT id,name,$2,$3 FROM v2_server WHERE id=$1
        ON CONFLICT(server_id,booked_on) DO UPDATE SET amount=excluded.amount,updated_at=now()",
    )
    .bind(entry.server_id)
    .bind(entry.booked_on)
    .bind(entry.amount)
    .execute(db)
    .await?;
    if done.rows_affected() != 1 {
        return Err(AppError::validation("节点不存在"));
    }
    Ok(true)
}

#[derive(Serialize, FromRow, ToSchema)]
pub struct TrafficDay {
    pub day: NaiveDate,
    pub upload: i64,
    pub download: i64,
}

pub async fn traffic_trend(db: &PgPool, user_id: i64) -> AppResult<Vec<TrafficDay>> {
    // Values in v2_stat_user already include the node multiplier.
    Ok(sqlx::query_as("SELECT (record_at AT TIME ZONE 'UTC')::date AS day, least(sum(u),4500000000000000000)::bigint AS upload, least(sum(d),4500000000000000000)::bigint AS download
        FROM v2_stat_user WHERE user_id=$1 AND record_type='d'
        AND record_at >= date_trunc('day',now(),'UTC')-interval '59 days' AND record_at <= now()
        GROUP BY 1 ORDER BY 1").bind(user_id).fetch_all(db).await?)
}
