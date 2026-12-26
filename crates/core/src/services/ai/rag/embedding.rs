use super::{ActiveModel, AiProvider, AiService};
use crate::error::{AppError, AppResult};
use crate::services::ai::{
    estimate_tokens, normalize_provider_base_url, openai::upstream_http_error,
};
use serde::Deserialize;
use serde_json::json;
use std::time::Duration;
use uuid::Uuid;

const RESPONSE_LIMIT: usize = 2 * 1024 * 1024;

#[derive(Deserialize)]
struct Response {
    data: Vec<Item>,
}

#[derive(Deserialize)]
struct Item {
    index: usize,
    embedding: Vec<f32>,
}

fn decode(bytes: &[u8], count: usize, expected: Option<i32>) -> AppResult<Vec<Vec<f32>>> {
    let invalid = || AppError::business(502, 50231, "Embedding 返回的向量数量、顺序标识或维度无效");
    let mut result: Response = serde_json::from_slice(bytes).map_err(|_| invalid())?;
    if count == 0 || result.data.len() != count {
        return Err(invalid());
    }
    result.data.sort_by_key(|item| item.index);
    let dim = expected
        .map(|d| d as usize)
        .unwrap_or(result.data[0].embedding.len());
    if !(1..=4096).contains(&dim) {
        return Err(AppError::business(
            502,
            50232,
            "Embedding 模型须输出 1～4096 维向量",
        ));
    }
    result
        .data
        .into_iter()
        .enumerate()
        .map(|(i, item)| {
            let v = item.embedding;
            let norm = v.iter().map(|x| x * x).sum::<f32>();
            if item.index != i || v.len() != dim || !norm.is_normal() {
                return Err(invalid());
            }
            Ok(v)
        })
        .collect()
}

impl AiService {
    pub(super) fn embedding_permit(&self) -> AppResult<tokio::sync::SemaphorePermit<'_>> {
        self.embedding_limit
            .try_acquire()
            .map_err(|_| AppError::TooManyRequests("Embedding 并发已满".into()))
    }

    pub(super) async fn request_embeddings(
        &self,
        provider: &AiProvider,
        model: &str,
        inputs: &[String],
        dimensions: Option<i32>,
        timeout: u64,
    ) -> AppResult<Vec<Vec<f32>>> {
        let key = self.decrypt_provider_key(provider)?;
        let limit = Duration::from_secs(timeout.min(provider.timeout_secs as u64));
        tokio::time::timeout(limit, async {
            let base =
                normalize_provider_base_url(&provider.base_url, provider.allow_private_base_url)
                    .await?;
            let mut response = self
                .http
                .post(format!("{base}/embeddings"))
                .bearer_auth(key)
                .json(&json!({"model":model,"input":inputs,"encoding_format":"float"}))
                .send()
                .await
                .map_err(|_| AppError::business(502, 50233, "无法连接 Embedding 供应商"))?;
            if !response.status().is_success() {
                return Err(upstream_http_error(response.status()));
            }
            let mut bytes = Vec::new();
            while let Some(chunk) = response
                .chunk()
                .await
                .map_err(|_| AppError::business(502, 50234, "读取 Embedding 响应失败"))?
            {
                if bytes.len().saturating_add(chunk.len()) > RESPONSE_LIMIT {
                    return Err(AppError::business(502, 50235, "Embedding 响应过大"));
                }
                bytes.extend_from_slice(&chunk);
            }
            decode(&bytes, inputs.len(), dimensions)
        })
        .await
        .map_err(|_| AppError::business(504, 50431, "Embedding 请求超时"))?
    }

    /// Charge estimated input on dispatch, including retries. No database
    /// connection or row lock is held while waiting for the provider.
    pub(super) async fn embed(
        &self,
        model: &ActiveModel,
        inputs: &[String],
        lease: Option<(i64, Uuid)>,
    ) -> AppResult<Vec<Vec<f32>>> {
        self.embed_metered(model, inputs, lease, &mut 0).await
    }

    pub(super) async fn embed_metered(
        &self,
        model: &ActiveModel,
        inputs: &[String],
        lease: Option<(i64, Uuid)>,
        charged: &mut i64,
    ) -> AppResult<Vec<Vec<f32>>> {
        let _permit = self.embedding_permit()?;
        let tokens = inputs.iter().map(|s| estimate_tokens(s)).sum::<i64>();
        let used = sqlx::query(
            "INSERT INTO v2_ai_usage_daily(scope,usage_date,request_count,used_tokens)
             SELECT 'rag',(now() AT TIME ZONE 'UTC')::date,1,$1 FROM v2_ai_rag_config r
             WHERE r.enabled AND r.generation=$2 AND $1<=r.daily_token_quota
             AND EXISTS (SELECT FROM v2_settings WHERE name='ai_enable' AND value IN ('1','true'))
             AND ($3::bigint IS NULL OR EXISTS (SELECT FROM v2_ai_rag_document WHERE article_id=$3 AND lease=$4))
             ON CONFLICT(scope,usage_date) DO UPDATE SET
                 used_tokens=v2_ai_usage_daily.used_tokens+$1,
                 request_count=v2_ai_usage_daily.request_count+1, updated_at=now()
             WHERE v2_ai_usage_daily.used_tokens+$1 <= (SELECT daily_token_quota FROM v2_ai_rag_config)"
        ).bind(tokens).bind(model.generation).bind(lease.map(|l|l.0)).bind(lease.map(|l|l.1))
            .execute(&self.db).await?;
        if used.rows_affected() != 1 {
            return Err(AppError::TooManyRequests(
                "Embedding 每日额度不足或索引配置已变更".into(),
            ));
        }
        *charged = tokens;
        self.request_embeddings(
            &model.provider,
            &model.embedding_model,
            inputs,
            Some(model.dimensions),
            if lease.is_some() { 12 } else { 3 },
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_batch_order_and_dimensions() {
        let good = br#"{"data":[{"index":1,"embedding":[0,1]},{"index":0,"embedding":[1,0]}]}"#;
        assert_eq!(decode(good, 2, Some(2)).unwrap()[0], vec![1., 0.]);
        assert!(decode(good, 1, None).is_err());
        assert!(decode(good, 2, Some(3)).is_err());
        for body in [
            r#"{"data":[{"index":0,"embedding":[0,0]}]}"#,
            r#"{"data":[{"index":0,"embedding":[1e80,0]}]}"#,
            r#"{"data":[{"index":1,"embedding":[1,0]}]}"#,
            r#"{"error":"unexpected"}"#,
        ] {
            assert!(decode(body.as_bytes(), 1, Some(2)).is_err());
        }
        assert!(
            decode(
                br#"{"data":[{"index":0,"embedding":[1]},{"index":0,"embedding":[1]}]}"#,
                2,
                None
            )
            .is_err()
        );
    }
}
