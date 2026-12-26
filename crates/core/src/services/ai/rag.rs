//! Optional semantic retrieval. Only an administrator can choose the embedding
//! endpoint. The chat provider may be different, even for an existing session.
mod embedding;
mod index;
mod search;

use super::{AiProvider, AiService};
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use std::time::Instant;
use utoipa::ToSchema;

pub(super) use search::{QueryVector, neighbors};

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize, FromRow, ToSchema)]
pub struct RagSettings {
    pub enabled: bool,
    pub provider_id: Option<i64>,
    pub model: String,
    pub min_similarity: f32,
    pub daily_token_quota: i64,
}

#[derive(Serialize, ToSchema)]
pub struct RagProbe {
    pub dimensions: i32,
    pub latency_ms: u64,
}

#[derive(Serialize, ToSchema, FromRow)]
pub struct RagStatus {
    #[sqlx(flatten)]
    pub config: RagSettings,
    pub available: bool,
    pub dimensions: i32,
    pub published: i64,
    pub indexed: i64,
    pub chunks: i64,
    pub failed: i64,
    pub last_error: Option<String>,
    pub used_tokens: i64,
}

#[derive(FromRow)]
struct ActiveModel {
    #[sqlx(flatten)]
    provider: AiProvider,
    embedding_model: String,
    dimensions: i32,
    generation: i64,
}

impl AiService {
    async fn rag_available(&self) -> AppResult<bool> {
        Ok(sqlx::query_scalar(
            "SELECT to_regclass('v2_ai_rag_chunk') IS NOT NULL AND
                EXISTS (SELECT FROM pg_extension WHERE extname='vector')",
        )
        .fetch_one(&self.db)
        .await?)
    }

    pub async fn rag_status(&self) -> AppResult<RagStatus> {
        Ok(sqlx::query_as(
            "SELECT r.*, progress.*,
                 to_regclass('v2_ai_rag_chunk') IS NOT NULL AND
                 EXISTS (SELECT FROM pg_extension WHERE extname='vector') AS available,
                 COALESCE((SELECT used_tokens FROM v2_ai_usage_daily
                    WHERE scope='rag' AND usage_date=(now() AT TIME ZONE 'UTC')::date),0) AS used_tokens,
                 (SELECT last_error FROM v2_ai_rag_document WHERE last_error IS NOT NULL
                    ORDER BY retry_at DESC LIMIT 1) AS last_error
             FROM v2_ai_rag_config r CROSS JOIN (
                SELECT count(*) AS published, count(d.indexed_at) AS indexed,
                       COALESCE(sum(d.chunks),0) AS chunks, count(d.last_error) AS failed
                FROM v2_knowledge k LEFT JOIN v2_ai_rag_document d ON k.id=d.article_id WHERE k.show
             ) AS progress",
        )
        .fetch_one(&self.db)
        .await?)
    }

    async fn probe_embedding(&self, config: &RagSettings) -> AppResult<(AiProvider, RagProbe)> {
        if !(1..=160).contains(&config.model.trim().chars().count()) {
            return Err(AppError::validation(
                "请填写 1～160 个字符的 Embedding 模型名称",
            ));
        }
        let id = config
            .provider_id
            .ok_or_else(|| AppError::validation("请选择 Embedding 供应商"))?;
        let provider = self.provider_by_id(id).await?;
        if !provider.enabled || provider.api_key_ciphertext.is_none() {
            return Err(AppError::validation("请先启用所选供应商并配置 API Key"));
        }
        let started = Instant::now();
        let _permit = self.embedding_permit()?;
        let vectors = self
            .request_embeddings(
                &provider,
                config.model.trim(),
                &["知识库连接测试".into()],
                None,
                10,
            )
            .await?;
        let probe = RagProbe {
            dimensions: vectors[0].len() as i32,
            latency_ms: started.elapsed().as_millis() as u64,
        };
        Ok((provider, probe))
    }

    pub async fn test_rag(&self, config: &RagSettings) -> AppResult<RagProbe> {
        Ok(self.probe_embedding(config).await?.1)
    }

    pub async fn save_rag(&self, config: &RagSettings) -> AppResult<RagStatus> {
        if !(0.0..=1.0).contains(&config.min_similarity)
            || !(1..=1_000_000_000).contains(&config.daily_token_quota)
            || config.model.trim().chars().count() > 160
        {
            return Err(AppError::validation(
                "请检查相似度阈值、每日额度和 Embedding 模型名称",
            ));
        }
        let probe = if config.enabled {
            if !self.rag_available().await? {
                return Err(AppError::validation(
                    "请先启用 pgvector 并初始化知识库索引表",
                ));
            }
            Some(self.probe_embedding(config).await?)
        } else {
            None
        };
        let mut tx = self.db.begin().await?;
        let mut dimensions = 0;
        if let Some(id) = config.provider_id {
            let row = sqlx::query_as::<_, AiProvider>(
                "SELECT * FROM v2_ai_provider WHERE id=$1 FOR SHARE",
            )
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::validation("所选供应商不存在"))?;
            if let Some((provider, result)) = probe {
                if provider.updated_at != row.updated_at {
                    return Err(AppError::validation("供应商已更新，请重新测试"));
                }
                dimensions = result.dimensions;
            }
        }
        let reset: bool = sqlx::query_scalar(
            "SELECT provider_id IS DISTINCT FROM $1 OR model<>$2 OR dimensions<>$3 OR enabled<>$4
             FROM v2_ai_rag_config FOR UPDATE",
        )
        .bind(config.provider_id)
        .bind(config.model.trim())
        .bind(dimensions)
        .bind(config.enabled)
        .fetch_one(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE v2_ai_rag_config SET enabled=$1,provider_id=$2,model=$3,dimensions=$4,
                min_similarity=$5,daily_token_quota=$6,generation=generation+$7",
        )
        .bind(config.enabled)
        .bind(config.provider_id)
        .bind(config.model.trim())
        .bind(dimensions)
        .bind(config.min_similarity)
        .bind(config.daily_token_quota)
        .bind(i64::from(reset))
        .execute(&mut *tx)
        .await?;
        if reset {
            sqlx::query("DELETE FROM v2_ai_rag_document")
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        self.rag_status().await
    }

    pub async fn rebuild_rag(&self) -> AppResult<RagStatus> {
        let mut tx = self.db.begin().await?;
        if sqlx::query("UPDATE v2_ai_rag_config SET generation=generation+1 WHERE enabled")
            .execute(&mut *tx)
            .await?
            .rows_affected()
            == 0
        {
            return Err(AppError::validation("请先启用混合检索"));
        }
        sqlx::query("DELETE FROM v2_ai_rag_document")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        self.rag_status().await
    }

    async fn active_embedding(&self, require_chunks: bool) -> AppResult<Option<ActiveModel>> {
        Ok(sqlx::query_as(
            "SELECT p.*, r.model AS embedding_model, r.dimensions, r.generation
                FROM v2_ai_rag_config r JOIN v2_ai_provider p ON r.provider_id=p.id
             WHERE r.enabled AND p.enabled AND p.api_key_ciphertext IS NOT NULL
               AND to_regclass('v2_ai_rag_chunk') IS NOT NULL
               AND (NOT $1 OR EXISTS (SELECT FROM v2_ai_rag_document WHERE chunks>0))
               AND EXISTS (SELECT FROM v2_settings WHERE name='ai_enable' AND value IN ('true','1'))"
        ).bind(require_chunks).fetch_optional(&self.db).await?)
    }
}
