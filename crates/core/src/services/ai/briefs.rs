use super::{AiService, DigestArchive, DigestCadence, OpsDigest, automation::Work};
use crate::{
    error::AppResult,
    services::insights::{self, BusinessReport, ReportFilter},
};
use chrono::{Datelike, Duration, NaiveDate, Utc};

impl DigestCadence {
    fn label(self) -> &'static str {
        match self {
            Self::Day => "day",
            Self::Week => "week",
        }
    }
    fn range(self, today: NaiveDate) -> (NaiveDate, NaiveDate) {
        let end = match self {
            Self::Day => today - Duration::days(1),
            Self::Week => {
                today - Duration::days(1 + i64::from(today.weekday().num_days_from_monday()))
            }
        };
        let start = match self {
            Self::Day => end,
            Self::Week => end - Duration::days(6),
        };
        (start, end)
    }
}

fn rate(n: i64, d: i64) -> String {
    if d == 0 {
        "无样本".to_string()
    } else {
        format!("{:.1}%", 100. * n as f64 / d as f64)
    }
}
fn change(new: i128, old: i128) -> String {
    if old == 0 {
        return "上期为零，无可比增幅".into();
    }
    format!("环比 {:+.1}%", 100. * (new - old) as f64 / old as f64)
}

fn money(value: i128, symbol: &str) -> String {
    format!(
        "{}{symbol}{}.{:02}",
        if value < 0 { "-" } else { "" },
        value.abs() / 100,
        value.abs() % 100
    )
}

// Whitelist aggregates. In particular the expiring account list, ticket data,
// payment credentials, node names and individual order records never enter the prompt.
fn summarize(current: &BusinessReport, previous: &BusinessReport) -> String {
    let s = &current.summary;
    let old = &previous.summary;
    let sum = |b: &BusinessReport| b.trend.iter().map(|p| i128::from(p.revenue)).sum::<i128>();
    let (revenue, prior) = (sum(current), sum(previous));
    let orders = current.trend.iter().map(|p| p.orders).sum::<i64>();
    let paid = current.channels.iter().map(|c| c.paid).sum::<i64>();
    let attempts = current.channels.iter().map(|c| c.attempts).sum::<i64>();
    let symbol = &current.symbol;
    let costs = current
        .entries
        .iter()
        .map(|c| i128::from(c.amount))
        .sum::<i128>();
    let missing = current.nodes.iter().filter(|n| n.cost.is_none()).count();
    let cost_note = if current.nodes.is_empty() {
        "暂无节点成本样本".into()
    } else if missing > 0 {
        format!("尚有 {missing} 个节点未登记成本")
    } else {
        format!("估算毛利 {}", money(revenue - costs, symbol))
    };
    let lead = current
        .plans
        .first()
        .map(|p| {
            format!(
                "实收最高套餐 #{}，{} 单，实收 {}。",
                p.id,
                p.orders,
                money(i128::from(p.revenue), symbol)
            )
        })
        .unwrap_or_default();
    format!(
        "实收 {}（上期 {}，{}），共 {orders} 笔付费订单。{lead}\n新增注册 {} 人（上期 {} 人），其中 {} 人付费，转化率 {}。新增付费 {} 人（上期 {} 人）。\n已追踪到期 {} 人，续费 {} 人，续费率 {}，流失率 {}。渠道支付成功 {paid}/{attempts}，成功率 {}。\n已登记节点成本 {}，{cost_note}。",
        money(revenue, symbol),
        money(prior, symbol),
        change(revenue, prior),
        s.registrations,
        old.registrations,
        s.converted,
        rate(s.converted, s.registrations),
        s.first_payers,
        old.first_payers,
        s.due,
        s.renewed,
        rate(s.renewed, s.due),
        rate(s.due - s.renewed, s.due),
        rate(paid, attempts),
        money(costs, symbol)
    )
}

impl AiService {
    async fn digest_for(
        &self,
        cadence: DigestCadence,
        start: NaiveDate,
    ) -> AppResult<Option<OpsDigest>> {
        Ok(
            sqlx::query_as("SELECT * FROM v2_ai_digest WHERE cadence=$1 AND start_on=$2")
                .bind(cadence.label())
                .bind(start)
                .fetch_optional(&self.db)
                .await?,
        )
    }

    pub async fn digests(&self, cadence: DigestCadence) -> AppResult<DigestArchive> {
        let settings = self.get_settings().await?;
        let items = sqlx::query_as(
            "SELECT * FROM v2_ai_digest WHERE cadence=$1 ORDER BY start_on DESC LIMIT 30",
        )
        .bind(cadence.label())
        .fetch_all(&self.db)
        .await?;
        Ok(DigestArchive {
            items,
            ai_enabled: settings.enabled,
            automatic: settings.enabled && settings.auto_digest_analysis,
        })
    }

    pub async fn generate_digest(&self, cadence: DigestCadence) -> AppResult<DigestArchive> {
        self.ensure_digest(cadence, Utc::now().date_naive(), true)
            .await?;
        self.digests(cadence).await
    }

    pub(super) async fn ensure_digest(
        &self,
        cadence: DigestCadence,
        today: NaiveDate,
        manual: bool,
    ) -> AppResult<()> {
        let (start, end) = cadence.range(today);
        let item = if let Some(item) = self.digest_for(cadence, start).await? {
            item
        } else {
            let span = end - start + Duration::days(1);
            let symbol = self.settings.get_string("currency_symbol", "¥").await?;
            let current = insights::report(
                &self.db,
                &ReportFilter {
                    start,
                    end,
                    grain: "day".into(),
                },
                symbol.clone(),
            )
            .await?;
            let previous = insights::report(
                &self.db,
                &ReportFilter {
                    start: start - span,
                    end: end - span,
                    grain: "day".into(),
                },
                symbol,
            )
            .await?;
            let facts = summarize(&current, &previous);
            sqlx::query(
                "INSERT INTO v2_ai_digest(cadence,start_on,end_on,facts) VALUES($1,$2,$3,$4)
                ON CONFLICT(cadence,start_on) DO NOTHING",
            )
            .bind(cadence.label())
            .bind(start)
            .bind(end)
            .bind(facts)
            .execute(&self.db)
            .await?;
            let Some(reloaded) = self.digest_for(cadence, start).await? else {
                return Ok(());
            };
            reloaded
        };
        if item.analysis.is_some() {
            return Ok(());
        }
        let settings = self.get_settings().await?;
        if settings.enabled && (manual || settings.auto_digest_analysis) {
            self.generate(Work::Brief(item), manual).await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn digests_use_only_complete_utc_periods() {
        let date = |y, m, d| NaiveDate::from_ymd_opt(y, m, d).unwrap();
        assert_eq!(
            DigestCadence::Day.range(date(2026, 1, 1)),
            (date(2025, 12, 31), date(2025, 12, 31))
        );
        for today in [date(2026, 1, 5), date(2026, 1, 11)] {
            assert_eq!(
                DigestCadence::Week.range(today),
                (date(2025, 12, 29), date(2026, 1, 4))
            );
        }
        assert_eq!(money(-50, "¥"), "-¥0.50");
        assert_eq!(rate(0, 0), "无样本");
    }
}
