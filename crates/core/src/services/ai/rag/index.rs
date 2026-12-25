use super::{ActiveModel, AiService};
use crate::error::{AppError, AppResult};
use crate::services::ai::support::public_text;
use sqlx::{FromRow, Postgres, QueryBuilder};
use uuid::Uuid;

const CHUNK_SIZE: usize = 640;
const OVERLAP: usize = 96;
const BATCH_SIZE: usize = 16;

#[derive(FromRow)]
struct Document {
    id: i64,
    title: String,
    category: String,
    body: String,
    lease: Uuid,
}

fn split_public(raw: &str) -> Vec<String> {
    // Strip private blocks before splitting, even if they span many chunks.
    let chars: Vec<char> = public_text(raw).chars().collect();
    let mut result = Vec::new();
    let mut start = 0;
    while start < chars.len() {
        let mut end = (start + CHUNK_SIZE).min(chars.len());
        if end < chars.len()
            && let Some(boundary) = (end - 120..end)
                .rev()
                .find(|i| matches!(chars[*i], '。' | '？' | '！' | '.' | '!' | '?' | ' '))
        {
            end = boundary + 1;
        }
        result.push(chars[start..end].iter().collect());
        if end == chars.len() {
            break;
        }
        start = end - OVERLAP;
    }
    result
}

impl AiService {
    async fn claim_document(&self, generation: i64) -> AppResult<Option<Document>> {
        let doc = sqlx::query_as(
            "WITH current_config AS (
               SELECT FROM v2_ai_rag_config WHERE enabled AND generation=$1 FOR SHARE
             ), candidate AS (
               SELECT k.id,k.title,k.category,left(k.body,32000) AS body
               FROM v2_knowledge k LEFT JOIN v2_ai_rag_document d ON d.article_id=k.id
               WHERE k.show AND EXISTS (SELECT FROM current_config)
                 AND (d.article_id IS NULL OR (d.indexed_at IS NULL AND d.retry_at<=now()))
               ORDER BY d.retry_at NULLS FIRST,k.id LIMIT 1 FOR UPDATE OF k SKIP LOCKED
             ), claimed AS (
               INSERT INTO v2_ai_rag_document AS d(article_id,lease,retry_at)
               SELECT id,$2,now()+interval '3 minutes' FROM candidate
               ON CONFLICT(article_id) DO UPDATE SET lease=$2,retry_at=excluded.retry_at,
                   attempts=d.attempts+1,last_error=NULL
               WHERE d.indexed_at IS NULL AND d.retry_at<=now()
               RETURNING article_id,lease
             ) SELECT c.*,d.lease FROM candidate c JOIN claimed d ON c.id=d.article_id",
        )
        .bind(generation)
        .bind(Uuid::new_v4())
        .fetch_optional(&self.db)
        .await?;
        Ok(doc)
    }

    async fn index_document(&self, model: &ActiveModel, doc: &Document) -> AppResult<()> {
        let chunks = split_public(&doc.body);
        let heading = public_text(&format!("{} {}", doc.title, doc.category));
        let mut vectors = Vec::with_capacity(chunks.len());
        for batch in chunks.chunks(BATCH_SIZE) {
            let inputs = batch
                .iter()
                .map(|s| format!("{heading}\n{s}"))
                .collect::<Vec<_>>();
            vectors.extend(
                self.embed(model, &inputs, Some((doc.id, doc.lease)))
                    .await?,
            );
        }
        // A concurrent edit, unpublish, rebuild or model switch deletes the
        // lease. Never re-create it here, even if the same article ID exists.
        let mut tx = self.db.begin().await?;
        let updated = sqlx::query(
            "UPDATE v2_ai_rag_document SET indexed_at=now(),chunks=$3,last_error=NULL
             WHERE article_id=$1 AND lease=$2 AND indexed_at IS NULL",
        )
        .bind(doc.id)
        .bind(doc.lease)
        .bind(chunks.len() as i32)
        .execute(&mut *tx)
        .await?;
        if updated.rows_affected() == 0 {
            return Ok(());
        }
        if !chunks.is_empty() {
            let mut sql = QueryBuilder::<Postgres>::new(
                "INSERT INTO v2_ai_rag_chunk(article_id,position,excerpt,embedding) ",
            );
            sql.push_values(
                chunks.iter().zip(vectors).enumerate(),
                |mut row, (pos, (text, vector))| {
                    row.push_bind(doc.id)
                        .push_bind(pos as i32)
                        .push_bind(text)
                        .push_bind(vector)
                        .push_unseparated("::real[]::vector");
                },
            );
            sql.build().execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn rag_tick(&self) -> AppResult<()> {
        let Some(model) = self.active_embedding(false).await? else {
            return Ok(());
        };
        for _ in 0..4 {
            let Some(doc) = self.claim_document(model.generation).await? else {
                break;
            };
            if let Err(error) = self.index_document(&model, &doc).await {
                tracing::warn!(article_id=doc.id,error=%error,"Knowledge indexing deferred");
                sqlx::query(
                    "UPDATE v2_ai_rag_document SET last_error=$3,
                       retry_at=now()+make_interval(mins=>LEAST(60,5*attempts))
                     WHERE article_id=$1 AND lease=$2 AND indexed_at IS NULL",
                )
                .bind(doc.id)
                .bind(doc.lease)
                .bind(error.client_message())
                .execute(&self.db)
                .await?;
                if matches!(error, AppError::TooManyRequests(_)) {
                    break;
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn splits_unicode_after_redaction_with_overlap() {
        let raw = format!(
            "{}<!--access start-->{}<!--access end-->{{{{subscribeUrl}}}}{}",
            "开".repeat(612),
            "secret".repeat(260),
            "始🍀".repeat(530)
        );
        let parts = split_public(&raw);
        assert_eq!(parts.len(), 3);
        let mut text = parts[0].clone();
        for part in &parts[1..] {
            let overlap: String = part.chars().take(OVERLAP).collect();
            assert!(text.ends_with(&overlap));
            assert!(part.chars().count() <= CHUNK_SIZE);
            text.extend(part.chars().skip(OVERLAP));
        }
        assert_eq!(text, public_text(&raw));
        assert!(!text.contains("secret") && !text.contains("subscribeUrl"));
        assert!(split_public("<!--access start-->private").is_empty());
    }
}
