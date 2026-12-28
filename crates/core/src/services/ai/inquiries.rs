use super::{AiService, automation::Work};
use crate::{
    error::{AppError, AppResult},
    services::{monitoring::live_nodes, node_registry::NodeRegistry},
};
use chrono::{Datelike, Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Deserialize, ToSchema)]
pub struct OperationsQuestion {
    pub question: String,
    #[serde(default)]
    pub explain: bool,
}

#[derive(Serialize, ToSchema)]
pub struct OperationsAnswer {
    pub facts: String,
    pub details: Vec<String>,
    pub analysis: Option<String>,
    pub warning: Option<String>,
}

fn contains(text: &str, words: &[&str]) -> bool {
    words.iter().any(|word| text.contains(word))
}

fn period(q: &str, today: NaiveDate) -> AppResult<(NaiveDate, NaiveDate)> {
    let monday = today - Duration::days(i64::from(today.weekday().num_days_from_monday()));
    let first = today - Duration::days(i64::from(today.day0()));
    let yesterday = today - Duration::days(1);
    let span = if contains(q, &["昨天", "昨日", "yesterday"]) {
        (yesterday, yesterday)
    } else if contains(q, &["今天", "今日", "today"]) {
        (today, today)
    } else if contains(q, &["本周", "这周", "thisweek"]) {
        (monday, today)
    } else if contains(q, &["上周", "lastweek"]) {
        (monday - Duration::days(7), monday - Duration::days(1))
    } else if contains(q, &["本月", "这个月", "thismonth"]) {
        (first, today)
    } else if contains(q, &["上月", "上个月", "lastmonth"]) {
        let end = first - Duration::days(1);
        (end - Duration::days(i64::from(end.day0())), end)
    } else {
        let mut digits: Vec<_> = q
            .split(|c: char| !c.is_ascii_digit())
            .filter(|s| !s.is_empty())
            .collect();
        digits.dedup();
        let days = match digits.as_slice() {
            [] if contains(q, &["一天"]) => 1,
            [] if contains(q, &["两天", "二天"]) => 2,
            [] if contains(q, &["三天"]) => 3,
            [] if contains(q, &["两周", "十四天"]) => 14,
            [] if contains(q, &["一个月", "三十天"]) => 30,
            [] if contains(q, &["九十天"]) => 90,
            [] if contains(q, &["十天"]) => 10,
            [] if contains(q, &["年", "季度", "半月", "小时", "去年", "前天"]) => 0,
            [] => 7,
            [n] if ["天", "日", "day"]
                .iter()
                .any(|unit| q.contains(&format!("{n}{unit}"))) =>
            {
                n.parse::<i64>().unwrap_or(0)
            }
            _ => 0,
        };
        if !(1..=90).contains(&days) {
            return Err(AppError::validation(
                "请选择今天、昨天、本周、上周、本月、上月或近 1–90 天",
            ));
        }
        (today - Duration::days(days - 1), today)
    };
    Ok(span)
}

fn comparison(label: &str, symbol: &str, now: Option<i64>, previous: Option<i64>) -> String {
    let money = |value: Option<i64>| {
        value.map_or_else(
            || "无记录".into(),
            |n| format!("{symbol}{}.{:02}", n / 100, n % 100),
        )
    };
    let delta = match (now, previous) {
        (Some(n), Some(p)) if p > 0 => format!("，变化 {:+.1}%", (n as f64 / p as f64 - 1.) * 100.),
        _ => "，无可比基数".into(),
    };
    format!("{label} {}，上期 {}{delta}", money(now), money(previous))
}

impl AiService {
    pub async fn operations_question(
        &self,
        req: OperationsQuestion,
        registry: &NodeRegistry,
    ) -> AppResult<OperationsAnswer> {
        if req.question.chars().count() > 200 {
            return Err(AppError::validation("问题最多 200 字"));
        }
        let q = req.question.to_lowercase().replace(' ', "");
        let cost = contains(
            &q,
            &[
                "成本", "开销", "支出", "花费", "费用", "花了", "cost", "expense",
            ],
        );
        let revenue = contains(
            &q,
            &[
                "收入",
                "营收",
                "流水",
                "销售额",
                "营业额",
                "收款",
                "revenue",
                "sales",
            ],
        );
        let status = contains(
            &q,
            &[
                "异常", "掉线", "离线", "故障", "在线", "报警", "告警", "负载", "offline", "cpu",
                "内存", "磁盘", "健康",
            ],
        ) || (!cost && !revenue && contains(&q, &["节点", "服务器", "node"]));
        if !(status || cost || revenue) {
            return Err(AppError::validation(
                "目前支持查询节点状态、营收变化和服务器成本。请试试下方示例。",
            ));
        }
        let now = Utc::now();
        let mut facts = Vec::new();
        let mut details = Vec::new();
        if status {
            let nodes = live_nodes(&self.db, registry, now.timestamp()).await?;
            let alarms = nodes.iter().filter(|n| n.issue.is_some()).count();
            let online = nodes.iter().filter(|n| n.online).count();
            facts.push(format!(
                "当前共 {} 个启用节点，在线 {online} 个，异常 {alarms} 个。",
                nodes.len()
            ));
            let issues: Vec<_> = nodes
                .iter()
                .filter_map(|n| {
                    let issue = n.issue.as_deref().or_else(|| {
                        (!n.online).then_some(if n.initializing {
                            "初始化中"
                        } else {
                            "心跳延迟，尚未告警"
                        })
                    })?;
                    Some(format!("{} · {issue}", n.name))
                })
                .collect();
            details.extend(issues.iter().take(20).cloned());
            if issues.len() > 20 {
                details.push(format!(
                    "另有 {} 个节点，请查看运维列表。",
                    issues.len() - 20
                ));
            }
        }
        if cost || revenue {
            let (start, end) = period(&q, now.date_naive())?;
            let previous = start - Duration::days((end - start).num_days() + 1);
            let until = end + Duration::days(1);
            let symbol = self.settings.get_string("currency_symbol", "¥").await?;
            facts.push(format!(
                "{start} 至 {end}（UTC），对比 {previous} 至 {}。",
                start - Duration::days(1)
            ));
            if revenue {
                let midnight = |d: NaiveDate| d.and_time(chrono::NaiveTime::MIN).and_utc();
                let (a, b): (i64, i64) = sqlx::query_as(
                    "SELECT coalesce(sum(total_amount) FILTER(WHERE paid_at>=$2),0)::bigint,
                    coalesce(sum(total_amount) FILTER(WHERE paid_at<$2),0)::bigint FROM v2_order
                    WHERE paid_at>=$1 AND paid_at<$3 AND status IN (3,4) AND total_amount>0",
                )
                .bind(midnight(previous))
                .bind(midnight(start))
                .bind(midnight(until))
                .fetch_one(&self.db)
                .await?;
                facts.push(comparison("实收营收", &symbol, Some(a), Some(b)));
            }
            if cost {
                let (a,b)=sqlx::query_as("SELECT (sum(amount) FILTER(WHERE booked_on>=$2))::bigint,
                    (sum(amount) FILTER(WHERE booked_on<$2))::bigint FROM v2_node_expense WHERE booked_on>=$1 AND booked_on<$3")
                    .bind(previous).bind(start).bind(until).fetch_one(&self.db).await?;
                facts.push(comparison("已登记服务器成本", &symbol, a, b));
            }
        }
        // Only calculated aggregates reach the provider. Never send free-form input or node names.
        let facts = facts.join("\n");
        let mut answer = OperationsAnswer {
            facts,
            details,
            analysis: None,
            warning: None,
        };
        if req.explain {
            match self
                .run_work(Work::Inquiry(answer.facts.clone()), true)
                .await
            {
                Ok(text) => answer.analysis = Some(text.trim().chars().take(600).collect()),
                Err(_) => answer.warning = Some("AI 解读暂不可用，已保留本地查询结果。".into()),
            }
        }
        Ok(answer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn calendar_periods_and_missing_costs() {
        let day = NaiveDate::from_ymd_opt(2024, 3, 1).unwrap();
        assert_eq!(period("上月", day).unwrap().1.day(), 29);
        assert_eq!((period("最近14天", day).unwrap().0 - day).num_days(), -13);
        assert!(period("近999天", day).is_err());
        assert!(comparison("成本", "¥", None, Some(100)).contains("无记录"));
        assert!(comparison("营收", "¥", Some(125), Some(100)).contains("+25.0%"));
    }
}
