use super::{
    AiService, TicketAssistance, TicketDraft, TicketDraftRequest,
    automation::Work,
    support::{articles, redact},
};
use crate::error::{AppError, AppResult};
use chrono::Utc;
use serde::Deserialize;
use serde_json::json;

const RULES: &[(&str, &[&str], &str)] = &[
    (
        "订单支付",
        &[
            "账单", "支付", "付款", "充值", "退款", "到账", "订单", "payment", "refund", "invoice",
        ],
        "您好，请告知订单的大致支付时间、支付方式和当前订单状态，方便我们核对。请勿重复付款，也不用提供银行卡或完整支付凭据。",
    ),
    (
        "账号登录",
        &[
            "密码",
            "邮箱",
            "验证码",
            "注册",
            "登录",
            "login",
            "password",
            "sign in",
        ],
        "您好，请告诉我们是在哪一步遇到问题，以及页面提示的错误内容。若收不到邮件，请先检查垃圾邮件目录。请勿提供密码或验证码。",
    ),
    (
        "连接故障",
        &[
            "连不上",
            "超时",
            "断开",
            "断网",
            "延迟",
            "无法连接",
            "连接失败",
            "无法使用",
            "不可用",
            "timeout",
            "offline",
            "connect",
            "节点",
        ],
        "您好，请告知设备系统、客户端版本和出现问题的时间。请尝试切换网络或其他节点，并告诉我们是否仍有相同提示。请勿发送订阅链接。",
    ),
    (
        "套餐流量",
        &[
            "流量", "到期", "套餐", "续费", "重置", "限速", "traffic", "quota", "renew", "plan",
        ],
        "您好，请在用户首页查看当前套餐、到期时间和剩余流量，告诉我们页面显示与预期有哪些差异，我们会进一步核查。",
    ),
    (
        "使用咨询",
        &[
            "教程",
            "下载",
            "安装",
            "如何",
            "配置",
            "导入",
            "订阅",
            "客户端",
            "setup",
            "import",
            "install",
        ],
        "您好，请告诉我们使用的设备、系统版本和客户端名称，以及操作停在哪一步。可先对照知识库中的对应教程检查，注意不要分享订阅地址。",
    ),
    (
        "其他",
        &[],
        "您好，请补充具体操作步骤、出现问题的时间和页面提示，方便我们进一步核查。请先遮盖个人信息和账号凭据。",
    ),
];

#[derive(Deserialize)]
pub(super) struct Response {
    pub category: String,
    pub summary: String,
    pub draft: String,
}

pub(super) fn parse_model(raw: &str) -> AppResult<Response> {
    let invalid = || AppError::validation("工单分析格式不正确，请使用本地草稿或重试");
    let raw = raw
        .trim()
        .trim_start_matches("\x60\x60\x60json")
        .trim_matches('\x60')
        .trim();
    let r: Response = serde_json::from_str(raw).map_err(|_| invalid())?;
    if !RULES.iter().any(|v| v.0 == r.category)
        || !(1..=500).contains(&r.summary.trim().chars().count())
        || !(1..=2000).contains(&r.draft.trim().chars().count())
    {
        return Err(invalid());
    }
    Ok(Response {
        summary: redact(r.summary.trim()),
        draft: redact(r.draft.trim()),
        ..r
    })
}

pub(super) fn local(ticket_id: i64, message_id: i64, subject: &str, latest: &str) -> TicketDraft {
    let text = format!("{subject} {latest}").to_lowercase();
    let rule = RULES
        .iter()
        .find(|(_, words, _)| words.iter().any(|w| text.contains(w)))
        .unwrap_or(&RULES[RULES.len() - 1]);
    let latest = redact(latest);
    let mut summary = latest
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(145)
        .collect::<String>();
    if latest.chars().count() > 145 {
        summary.push('…');
    }
    TicketDraft {
        ticket_id,
        message_id,
        category: rule.0.into(),
        summary,
        draft: rule.2.into(),
        by_model: false,
        updated_at: Utc::now(),
    }
}

impl AiService {
    async fn ticket_turn(&self, id: i64) -> AppResult<Option<(String, TicketDraft)>> {
        let row:Option<(String,i64,String)>=sqlx::query_as(
            "SELECT t.subject,m.id,left(m.message,1800) FROM v2_ticket t
             JOIN LATERAL (SELECT id,user_id,is_admin,message FROM v2_ticket_message
                 WHERE ticket_id=t.id ORDER BY id DESC LIMIT 1) m ON true
             WHERE t.id=$1 AND t.status=0 AND t.reply_status=0 AND m.user_id=t.user_id AND NOT m.is_admin
             AND t.subject NOT ILIKE '[Commission Withdrawal Request]%'")
            .bind(id).fetch_optional(&self.db).await?;
        let Some((subject, message_id, latest)) = row else {
            return Ok(None);
        };
        let existing: Option<TicketDraft> =
            sqlx::query_as("SELECT * FROM v2_ai_ticket_draft WHERE ticket_id=$1 AND message_id=$2")
                .bind(id)
                .bind(message_id)
                .fetch_optional(&self.db)
                .await?;
        let draft = existing.unwrap_or_else(|| local(id, message_id, &subject, &latest));
        Ok(Some((subject, draft)))
    }

    pub async fn ticket_assistance(&self, id: i64) -> AppResult<TicketAssistance> {
        let settings = self.get_settings().await?;
        let item = self.ticket_turn(id).await?.map(|(_, d)| d);
        Ok(TicketAssistance {
            item,
            ai_enabled: settings.enabled,
            automatic: settings.enabled && settings.auto_ticket_drafts,
        })
    }

    pub async fn generate_ticket(&self, req: TicketDraftRequest) -> AppResult<TicketAssistance> {
        self.analyze_ticket(req.ticket_id, Some(req.message_id), true)
            .await?;
        self.ticket_assistance(req.ticket_id).await
    }

    async fn analyze_ticket(&self, id: i64, expected: Option<i64>, use_ai: bool) -> AppResult<()> {
        let Some((subject, draft)) = self.ticket_turn(id).await? else {
            return Err(AppError::validation("该工单当前无需回复或需人工处理"));
        };
        if expected.is_some_and(|revision| revision != draft.message_id) {
            return Err(AppError::validation("工单有新消息，请刷新会话"));
        }
        if draft.by_model {
            return Ok(());
        }
        sqlx::query("INSERT INTO v2_ai_ticket_draft(ticket_id,message_id,category,summary,draft,by_model)
             VALUES($1,$2,$3,$4,$5,false)
             ON CONFLICT(ticket_id) DO UPDATE SET message_id=$2,category=$3,summary=$4,draft=$5,by_model=false,updated_at=now()
             WHERE v2_ai_ticket_draft.message_id<excluded.message_id")
            .bind(id).bind(draft.message_id).bind(&draft.category).bind(&draft.summary).bind(&draft.draft).execute(&self.db).await?;
        if !use_ai {
            return Ok(());
        }
        let history:Vec<(bool,String)>=sqlx::query_as(
            "SELECT is_admin,left(message,600) FROM v2_ticket_message WHERE ticket_id=$1 AND id<=$2 ORDER BY id DESC LIMIT 6")
            .bind(id).bind(draft.message_id).fetch_all(&self.db).await?;
        let conversation = history
            .into_iter()
            .rev()
            .map(|(staff, body)| {
                json!({
                    "speaker":if staff {"agent"} else {"customer"},"text":redact(&body)
                })
            })
            .collect::<Vec<_>>();
        let topic = redact(&subject);
        let question = format!("{} {}", topic, draft.summary);
        let vector = self.query_vector(&question).await;
        let docs = articles(
            &mut *self.db.acquire().await?,
            &question,
            "zh-CN",
            None,
            vector.as_ref(),
        )
        .await?;
        let input=json!({"subject":topic,"messages":conversation,
            "articles":docs.into_iter().take(2).map(|(a,b)|json!({"title":a.title,"text":b})).collect::<Vec<_>>()}).to_string();
        self.generate(Work::Ticket(draft, input), expected.is_some())
            .await
    }

    pub(super) async fn process_waiting_tickets(&self, use_ai: bool) -> AppResult<()> {
        let ids:Vec<i64>=sqlx::query_scalar(
            "SELECT t.id FROM v2_ticket t JOIN LATERAL (SELECT id,user_id,is_admin FROM v2_ticket_message
               WHERE ticket_id=t.id ORDER BY id DESC LIMIT 1) m ON true
             LEFT JOIN v2_ai_ticket_draft d ON d.ticket_id=t.id AND d.message_id=m.id
             LEFT JOIN v2_ai_work w ON w.task='ticket:'||t.id||':'||m.id
             WHERE t.status=0 AND t.reply_status=0 AND NOT m.is_admin AND m.user_id=t.user_id
             AND t.subject NOT ILIKE '[Commission Withdrawal Request]%'
             AND (d.ticket_id IS NULL OR ($1 AND NOT d.by_model
               AND (w.task IS NULL OR (NOT w.finished AND w.attempts<3 AND w.expires_at<now() AND w.reserved=0))))
             ORDER BY (d.ticket_id IS NULL) DESC, t.updated_at,t.id LIMIT 12")
            .bind(use_ai).fetch_all(&self.db).await?;
        for (index, id) in ids.into_iter().enumerate() {
            if let Err(error) = self.analyze_ticket(id, None, use_ai && index < 3).await {
                tracing::warn!(ticket_id=id,error=%error,"Ticket AI generation unavailable; local draft retained");
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_and_model_rules() {
        let draft = local(1, 2, "付款后未到账", "user@example.org 订单 12345678");
        assert_eq!(draft.category, "订单支付");
        assert!(!draft.summary.contains('@') && !draft.summary.contains("12345678"));
        assert!(parse_model(r#"{"category":"自定义","summary":"ok","draft":"ok"}"#).is_err());
        assert!(
            parse_model(r#"{"category":"使用咨询","summary":"导入","draft":"打开首页"}"#).is_ok()
        );
    }
}
