use super::{Evidence, keyword_articles, platform, public_text, rag};
use crate::error::{AppError, AppResult};
use crate::services::ai::{AiService, ArticleSource};
use serde::{Deserialize, Serialize};
use sqlx::PgConnection;
use std::time::Instant;
use utoipa::ToSchema;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum RetrievalMode {
    #[default]
    Hybrid,
    Keyword,
}

#[derive(Deserialize, ToSchema)]
pub struct RagDebugRequest {
    pub question: String,
    pub language: String,
    pub device: Option<String>,
    #[serde(default)]
    pub mode: RetrievalMode,
}

#[derive(Serialize, ToSchema)]
pub struct RagCandidate {
    pub id: i64,
    pub title: String,
    pub keyword_rank: Option<usize>,
    pub vector_rank: Option<usize>,
    pub similarity: Option<f64>,
    pub score: f64,
    pub selected: bool,
}

#[derive(Serialize, ToSchema)]
pub struct RagHit {
    pub id: i64,
    pub title: String,
    pub excerpt: String,
    pub source: String,
}

#[derive(Serialize, ToSchema)]
pub struct RagDebugResult {
    pub requested_mode: RetrievalMode,
    pub actual_mode: RetrievalMode,
    pub fallback_reason: Option<String>,
    pub candidates: Vec<RagCandidate>,
    pub hits: Vec<RagHit>,
    pub elapsed_ms: i64,
    pub embedding_tokens_estimated: i64,
}

pub(super) struct Ranked {
    pub evidence: Evidence,
    pub candidate: RagCandidate,
}

// Keep each channel's rank before merging. Both chat and the debugger consume
// the same stable order, with the best semantic passage preferred on overlap.
pub(super) fn fuse(
    keywords: Vec<Evidence>,
    semantic: Vec<(ArticleSource, String, f64)>,
) -> Vec<Ranked> {
    let mut ranked: Vec<Ranked> = Vec::new();
    let channels = keywords
        .into_iter()
        .take(12)
        .enumerate()
        .map(|(i, (source, text))| (i + 1, source, text, None))
        .chain(
            semantic
                .into_iter()
                .take(12)
                .enumerate()
                .map(|(i, (source, text, similarity))| (i + 1, source, text, Some(similarity))),
        );
    for (rank, source, text, similarity) in channels {
        let score = 1.0 / (60 + rank) as f64;
        if let Some(hit) = ranked.iter_mut().find(|h| h.candidate.id == source.id) {
            hit.candidate.score += score;
            hit.candidate.vector_rank = Some(rank);
            hit.candidate.similarity = similarity;
            hit.evidence = (source, text);
        } else {
            let candidate = RagCandidate {
                id: source.id,
                title: source.title.clone(),
                keyword_rank: similarity.is_none().then_some(rank),
                vector_rank: similarity.is_some().then_some(rank),
                similarity,
                score,
                selected: false,
            };
            ranked.push(Ranked {
                candidate,
                evidence: (source, text),
            });
        }
    }
    ranked.sort_by(|a, b| b.candidate.score.total_cmp(&a.candidate.score));
    for hit in ranked.iter_mut().take(3) {
        hit.candidate.selected = true;
    }
    ranked
}

pub(super) async fn ranked_articles(
    conn: &mut PgConnection,
    query: &str,
    lang: &str,
    device: Option<&str>,
    vector: Option<&rag::QueryVector>,
) -> AppResult<(Vec<Ranked>, Option<&'static str>)> {
    let keywords = keyword_articles(conn, query, lang, device).await?;
    let Some(vector) = vector else {
        return Ok((fuse(keywords, vec![]), None));
    };
    match rag::neighbors(conn, vector, lang, device).await {
        Ok(hits) => Ok((fuse(keywords, hits), None)),
        Err(_) => {
            tracing::warn!("Vector search failed, retaining keyword evidence");
            Ok((fuse(keywords, vec![]), Some("search_failed")))
        }
    }
}

impl AiService {
    pub async fn debug_retrieval(&self, req: RagDebugRequest) -> AppResult<RagDebugResult> {
        let started = Instant::now();
        let question = req.question.trim();
        if !(1..=512).contains(&question.chars().count()) {
            return Err(AppError::validation("问题长度应为 1～512 个字符"));
        }
        if ![
            "zh-CN", "zh-TW", "en-US", "ja-JP", "ru-RU", "fr-FR", "es-ES", "ar-SA",
        ]
        .contains(&req.language.as_str())
        {
            return Err(AppError::validation("请选择支持的语言"));
        }
        let device = req
            .device
            .as_deref()
            .map(|d| platform(d).ok_or_else(|| AppError::validation("请选择支持的设备类型")))
            .transpose()?
            .or_else(|| platform(question));
        let mut charged = 0;
        let mut fallback = None;
        let mut vector = None;
        if req.mode == RetrievalMode::Hybrid {
            let status = self.rag_status().await?;
            if !status.config.enabled || !self.get_settings().await?.enabled {
                fallback = Some("disabled");
            } else if !status.available || status.chunks == 0 {
                fallback = Some("index_empty");
            } else if public_text(question).is_empty() {
                fallback = Some("empty_input");
            } else {
                match self.try_query_vector(question, &mut charged).await {
                    Ok(Some(v)) => vector = Some(v),
                    Ok(None) => fallback = Some("config_changed"),
                    Err(AppError::TooManyRequests(_)) => {
                        let latest = self.rag_status().await?;
                        fallback = Some(
                            if latest.config != status.config || !self.get_settings().await?.enabled
                            {
                                "config_changed"
                            } else if latest.used_tokens
                                + super::super::estimate_tokens(&public_text(question))
                                > latest.config.daily_token_quota
                            {
                                "quota_exhausted"
                            } else {
                                "busy"
                            },
                        );
                    }
                    Err(AppError::Business { code: 50431, .. }) => fallback = Some("timeout"),
                    Err(AppError::Business {
                        code: 50231 | 50232,
                        ..
                    }) => fallback = Some("invalid_vector"),
                    Err(_) => fallback = Some("provider_error"),
                }
            }
        }
        let mut conn = self.db.acquire().await?;
        let (mut ranked, failed) =
            ranked_articles(&mut conn, question, &req.language, device, vector.as_ref()).await?;
        fallback = fallback.or(failed);
        if let Some(v) = vector {
            let current:bool=sqlx::query_scalar("SELECT EXISTS(SELECT FROM v2_ai_rag_config WHERE enabled AND generation=$1)
                AND EXISTS(SELECT FROM v2_settings WHERE name='ai_enable' AND value IN ('true','1'))")
                .bind(v.generation).fetch_one(&mut *conn).await?;
            if !current {
                fallback = Some("config_changed");
                ranked = ranked_articles(&mut conn, question, &req.language, device, None)
                    .await?
                    .0;
            }
        }
        let mut hits = Vec::new();
        let mut candidates = Vec::new();
        for hit in ranked {
            let item = hit.candidate;
            if item.selected {
                hits.push(RagHit {
                    id: item.id,
                    title: item.title.clone(),
                    excerpt: hit.evidence.1,
                    source: if item.vector_rank.is_some() {
                        "vector"
                    } else {
                        "keyword"
                    }
                    .to_owned(),
                });
            }
            candidates.push(item);
        }
        Ok(RagDebugResult {
            requested_mode: req.mode,
            actual_mode: if fallback.is_some() {
                RetrievalMode::Keyword
            } else {
                req.mode
            },
            fallback_reason: fallback.map(str::to_owned),
            candidates,
            hits,
            elapsed_ms: started.elapsed().as_millis() as i64,
            embedding_tokens_estimated: charged,
        })
    }
}
