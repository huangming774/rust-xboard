use super::{AiService, automation::Work, support::redact, triage};
use crate::{
    error::{AppError, AppResult},
    models::user::User,
    services::{node_registry::NodeRegistry, plan::user_is_subscription_available},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Postgres, Transaction};
use utoipa::ToSchema;

#[derive(Serialize, ToSchema)]
pub struct ConnectionCheck {
    pub plan: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
    pub remaining_bytes: i64,
    pub total_bytes: i64,
    pub visible_nodes: Option<i64>,
    pub online_nodes: Option<i64>,
    pub result: String,
    pub advice: String,
}

#[derive(Deserialize, ToSchema)]
pub struct HandoffRequest {
    pub message_id: i64,
}

#[derive(Serialize, ToSchema)]
pub struct HandoffPreview {
    pub subject: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct AnswerFeedback {
    pub message_id: i64,
    pub helpful: Option<bool>,
    pub resolved: Option<bool>,
    #[serde(default)]
    pub comment: String,
}

#[derive(Deserialize, ToSchema)]
pub struct ReviewRequest {
    pub message_id: i64,
    pub revision: i64,
}

#[derive(Serialize, FromRow, ToSchema)]
pub struct FeedbackCase {
    pub message_id: i64,
    pub revision: i64,
    pub question: String,
    pub answer: String,
    pub comment: String,
    pub model: Option<String>,
    pub helpful: Option<bool>,
    pub resolved: Option<bool>,
    pub frequency: i64,
    pub updated_at: DateTime<Utc>,
    pub reviewed_at: Option<DateTime<Utc>>,
    pub knowledge_id: Option<i64>,
}

#[derive(Serialize, ToSchema)]
pub struct FeedbackReport {
    pub likes: i64,
    pub dislikes: i64,
    pub solved: i64,
    pub unsolved: i64,
    pub pending: i64,
    pub total_cases: i64,
    pub cases: Vec<FeedbackCase>,
}

fn excerpt(raw: &str, length: usize) -> String {
    let clean = redact(raw).split_whitespace().collect::<Vec<_>>().join(" ");
    let mut text = clean.chars().take(length).collect::<String>();
    if text.len() < clean.len() {
        text.push('…');
    }
    text
}

fn unavailable() -> AppError {
    AppError::validation("回答不存在或状态已变化，请刷新后重试")
}

impl AiService {
    pub async fn connection_check(
        &self,
        user_id: i64,
        registry: &NodeRegistry,
    ) -> AppResult<ConnectionCheck> {
        let user = sqlx::query_as::<_, User>("SELECT * FROM v2_user WHERE id=$1")
            .bind(user_id)
            .fetch_one(&self.db)
            .await?;
        let plan = sqlx::query_scalar("SELECT name FROM v2_plan WHERE id=$1")
            .bind(user.plan_id)
            .fetch_optional(&self.db)
            .await?;
        let now = Utc::now();
        let mut visible = None;
        let mut online = None;
        // Mirror subscription visibility, including string group IDs and shared parent heartbeats.
        if user_is_subscription_available(&user, now) {
            let rows: Vec<(i64, Option<i64>)> = sqlx::query_as(
                "SELECT coalesce(s.parent_id,s.id),greatest(st.last_check_at,st.last_push_at,st.last_load_at)
                 FROM v2_server s LEFT JOIN v2_server_runtime_state st ON st.server_id=coalesce(s.parent_id,s.id)
                 WHERE s.show AND s.enabled IS NOT FALSE AND $1::bigint IS NOT NULL
                 AND (s.group_ids @> jsonb_build_array($1::bigint) OR s.group_ids @> jsonb_build_array($1::bigint::text))
                 AND (s.transfer_enable IS NULL OR s.transfer_enable=0 OR s.u::numeric+s.d::numeric<s.transfer_enable)"
            ).bind(user.group_id).fetch_all(&self.db).await?;
            visible = Some(rows.len() as i64);
            online = Some(
                rows.iter()
                    .filter(|(id, seen)| {
                        seen.max(&registry.last_heartbeat_at(*id))
                            .is_some_and(|t| t >= now.timestamp() - 300)
                    })
                    .count() as i64,
            );
        }
        let (result, advice) = if user.banned {
            ("账号受限", "请联系人工核实账号状态。")
        } else if user.expired_at.is_some_and(|t| t <= now) {
            ("套餐已过期", "请先核对到期时间和续费订单，再更新订阅。")
        } else if user.transfer_enable <= 0 {
            (
                "暂无可用套餐额度",
                "请检查套餐是否生效，已付款时请勿重复下单。",
            )
        } else if user.remaining_traffic() == 0 {
            ("流量已用完", "请核对流量重置时间和套餐规则。")
        } else if visible == Some(0) {
            (
                "没有可用节点",
                "请更新订阅，如仍为空请联系人工核对套餐线路。",
            )
        } else if online == Some(0) {
            (
                "节点心跳延迟",
                "近 5 分钟未收到可用节点的心跳，请稍后重试或转人工。",
            )
        } else if online != visible {
            (
                "部分节点心跳延迟",
                "套餐和流量可用，请先切换到其他线路再测试。",
            )
        } else {
            (
                "基础检查正常",
                "套餐和流量可用，节点近期有心跳。若仍无法连接，请更新订阅、切换网络并核对设备时间。",
            )
        };
        Ok(ConnectionCheck {
            plan,
            expires_at: user.expired_at,
            remaining_bytes: user.remaining_traffic(),
            total_bytes: user.transfer_enable,
            visible_nodes: visible,
            online_nodes: online,
            result: result.into(),
            advice: advice.into(),
        })
    }

    // Extract only the selected exchange and preceding questions. Previewing never writes a ticket.
    pub async fn handoff_preview(
        &self,
        user_id: i64,
        req: HandoffRequest,
    ) -> AppResult<HandoffPreview> {
        let rows: Vec<(String,String)> = sqlx::query_as(
            "SELECT q.content,a.content FROM v2_ai_message a JOIN v2_ai_session s ON s.id=a.session_id
             JOIN v2_ai_message q ON q.session_id=a.session_id AND q.role='user' AND q.id<=a.reply_to_message_id
             WHERE a.id=$1 AND s.user_id=$2 AND a.role='assistant' AND a.status<>'streaming'
             ORDER BY q.id DESC LIMIT 3"
        ).bind(req.message_id).bind(user_id).fetch_all(&self.db).await?;
        let (last, answer) = rows.first().ok_or_else(unavailable)?;
        let tag = triage::local(0, 0, "", last).category;
        let subject = format!("【{tag}】{}", excerpt(last, 46));
        let mut message = format!("当前问题：{}", excerpt(last, 300));
        for (q, _) in rows.iter().skip(1).rev() {
            message.push_str(&format!("\n前情：{}", excerpt(q, 130)));
        }
        if !answer.trim().is_empty() {
            message.push_str(&format!("\nAI 建议（尚未核实）：{}", excerpt(answer, 260)));
        }
        message.push_str("\n希望人工协助核实。");
        Ok(HandoffPreview { subject, message })
    }

    pub async fn rate_answer(
        &self,
        user_id: i64,
        req: AnswerFeedback,
    ) -> AppResult<AnswerFeedback> {
        if (req.helpful.is_none() && req.resolved.is_none()) || req.comment.chars().count() > 240 {
            return Err(AppError::validation("请选择评价，补充说明最多 240 字"));
        }
        let comment = if req.helpful == Some(false) || req.resolved == Some(false) {
            excerpt(&req.comment, 239)
        } else {
            String::new()
        };
        sqlx::query_as("INSERT INTO v2_ai_feedback AS f(message_id,helpful,resolved,comment)
            SELECT m.id,$3,$4,$5 FROM v2_ai_message m JOIN v2_ai_session s ON s.id=m.session_id
            WHERE m.id=$1 AND s.user_id=$2 AND m.role='assistant' AND m.status='completed'
            ON CONFLICT(message_id) DO UPDATE SET helpful=$3,resolved=$4,comment=$5,
              reviewed_at=CASE WHEN (f.helpful,f.resolved,f.comment) IS NOT DISTINCT FROM ($3,$4,$5) THEN f.reviewed_at END,
              updated_at=CASE WHEN (f.helpful,f.resolved,f.comment) IS NOT DISTINCT FROM ($3,$4,$5) THEN f.updated_at ELSE now() END,
              revision=f.revision+CASE WHEN (f.helpful,f.resolved,f.comment) IS NOT DISTINCT FROM ($3,$4,$5) THEN 0 ELSE 1 END
            RETURNING message_id,helpful,resolved,comment")
            .bind(req.message_id).bind(user_id).bind(req.helpful).bind(req.resolved).bind(comment)
            .fetch_optional(&self.db).await?.ok_or_else(unavailable)
    }

    pub async fn feedback_report(&self, page: u32) -> AppResult<FeedbackReport> {
        let (likes, dislikes, solved, unsolved, pending, total_cases) = sqlx::query_as(
            "SELECT count(*) FILTER(WHERE helpful),count(*) FILTER(WHERE NOT helpful),
            count(*) FILTER(WHERE resolved),count(*) FILTER(WHERE NOT resolved),
            count(*) FILTER(WHERE (NOT helpful OR NOT resolved) AND reviewed_at IS NULL),
            count(*) FILTER(WHERE NOT helpful OR NOT resolved)
            FROM v2_ai_feedback WHERE updated_at>=now()-interval '30 days'",
        )
        .fetch_one(&self.db)
        .await?;
        let mut cases:Vec<FeedbackCase>=sqlx::query_as(
            "WITH issues AS (SELECT f.*,count(*) OVER(PARTITION BY lower(trim(q.content))) AS frequency
             FROM v2_ai_feedback f JOIN v2_ai_message a ON a.id=f.message_id
             JOIN v2_ai_message q ON q.id=a.reply_to_message_id AND q.session_id=a.session_id
             WHERE (NOT f.helpful OR NOT f.resolved) AND f.updated_at>=now()-interval '30 days')
             SELECT i.*,q.content AS question,a.content AS answer,a.model FROM issues i
             JOIN v2_ai_message a ON a.id=i.message_id JOIN v2_ai_message q ON q.id=a.reply_to_message_id
             ORDER BY i.reviewed_at IS NULL DESC,i.frequency DESC,i.updated_at DESC,i.message_id DESC LIMIT 10 OFFSET $1"
        ).bind(i64::from(page.saturating_sub(1))*10).fetch_all(&self.db).await?;
        for item in &mut cases {
            item.question = excerpt(&item.question, 420);
            item.answer = excerpt(&item.answer, 1500);
        }
        Ok(FeedbackReport {
            likes,
            dislikes,
            solved,
            unsolved,
            pending,
            total_cases,
            cases,
        })
    }

    pub async fn review_feedback(&self, req: ReviewRequest) -> AppResult<bool> {
        let changed=sqlx::query("UPDATE v2_ai_feedback SET reviewed_at=now(),revision=revision+1
            WHERE message_id=$1 AND revision=$2 AND reviewed_at IS NULL AND (NOT helpful OR NOT resolved)")
            .bind(req.message_id).bind(req.revision).execute(&self.db).await?;
        if changed.rows_affected() == 0 {
            return Err(unavailable());
        }
        Ok(true)
    }

    // One candidate per tick. Select a stable representative so concurrent workers
    // claim the same quota lease. A single user's repeat votes cannot trigger a job.
    pub(super) async fn frequent_guide(&self) -> AppResult<()> {
        let candidate: Option<(i64,i64,String)> = sqlx::query_as(
            "WITH recent AS (
                SELECT f.*, s.user_id, lower(trim(q.content)) AS topic, q.content
                FROM v2_ai_feedback f JOIN v2_ai_message a ON a.id=f.message_id
                JOIN v2_ai_session s ON s.id=a.session_id
                JOIN v2_ai_message q ON q.id=a.reply_to_message_id AND q.session_id=a.session_id
                WHERE f.updated_at>=now()-interval '30 days'
            ), topics AS (
                SELECT min(message_id) FILTER(WHERE NOT resolved AND reviewed_at IS NULL) AS id,
                    count(DISTINCT user_id) FILTER(WHERE NOT resolved AND reviewed_at IS NULL) AS users
                FROM recent GROUP BY topic HAVING count(knowledge_id)=0
            )
            SELECT r.message_id,r.revision,r.content FROM topics t JOIN recent r ON t.id=r.message_id
            LEFT JOIN v2_ai_work w ON w.task=concat('guide:',r.message_id,':',r.revision)
            WHERE t.users>=2 AND (w.task IS NULL OR
                (NOT w.finished AND w.reserved=0 AND w.attempts<3 AND w.expires_at<=now()))
            ORDER BY t.users DESC,t.id LIMIT 1"
        ).fetch_optional(&self.db).await?;
        if let Some((message_id, revision, question)) = candidate {
            let req = ReviewRequest {
                message_id,
                revision,
            };
            self.generate(Work::Guide(req, excerpt(&question, 420)), false)
                .await?;
        }
        Ok(())
    }

    pub async fn draft_guide(&self, req: ReviewRequest) -> AppResult<bool> {
        let question:String=sqlx::query_scalar(
            "SELECT q.content FROM v2_ai_feedback f JOIN v2_ai_message a ON a.id=f.message_id
             JOIN v2_ai_message q ON q.id=a.reply_to_message_id AND q.session_id=a.session_id
             WHERE f.message_id=$1 AND f.revision=$2 AND f.knowledge_id IS NULL AND (NOT f.helpful OR NOT f.resolved)"
        ).bind(req.message_id).bind(req.revision).fetch_optional(&self.db).await?.ok_or_else(unavailable)?;
        self.generate(Work::Guide(req, excerpt(&question, 420)), true)
            .await?;
        Ok(true)
    }
}

// Persist only against the exact revision used for generation, inside the usage settlement transaction.
pub(super) async fn store_guide(
    tx: &mut Transaction<'_, Postgres>,
    req: &ReviewRequest,
    output: &str,
) -> AppResult<()> {
    let body = redact(output.trim());
    if body.is_empty() || body.chars().count() > 3000 || body.contains(['<', '>', '[', ']']) {
        return Err(AppError::validation(
            "草稿包含链接、敏感内容或格式不正确，请重试",
        ));
    }
    let question:String=sqlx::query_scalar("SELECT q.content FROM v2_ai_feedback f
        JOIN v2_ai_message a ON a.id=f.message_id JOIN v2_ai_message q ON q.id=a.reply_to_message_id
        WHERE f.message_id=$1 AND f.revision=$2 AND f.knowledge_id IS NULL AND (NOT f.helpful OR NOT f.resolved)
        FOR UPDATE OF f")
        .bind(req.message_id).bind(req.revision).fetch_optional(&mut **tx).await?.ok_or_else(unavailable)?;
    let category = triage::local(0, 0, "", &question).category;
    let title = format!(
        "{category} · {}",
        excerpt(&question, 56).replace(['<', '>'], "")
    );
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO v2_knowledge(language,category,title,body,show)
        VALUES('zh-CN',$1,$2,$3,false) RETURNING id",
    )
    .bind(category)
    .bind(title)
    .bind(body)
    .fetch_one(&mut **tx)
    .await?;
    sqlx::query(
        "UPDATE v2_ai_feedback SET knowledge_id=$2, revision=revision+1 WHERE message_id=$1",
    )
    .bind(req.message_id)
    .bind(id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}
