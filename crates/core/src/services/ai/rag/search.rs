use super::AiService;
use crate::error::AppResult;
use crate::services::ai::{
    ArticleSource,
    support::{device_matches, public_text},
};
use sqlx::{FromRow, PgConnection, Postgres, QueryBuilder};

pub(in crate::services::ai) struct QueryVector {
    pub(in crate::services::ai) generation: i64,
    values: Vec<f32>,
}

#[derive(FromRow)]
struct Neighbor {
    id: i64,
    title: String,
    category: String,
    excerpt: String,
    similarity: f64,
}

impl AiService {
    pub(in crate::services::ai) async fn try_query_vector(
        &self,
        question: &str,
        charged: &mut i64,
    ) -> AppResult<Option<QueryVector>> {
        let Some(model) = self.active_embedding(true).await? else {
            return Ok(None);
        };
        let text: String = public_text(question).chars().take(512).collect();
        if text.is_empty() {
            return Ok(None);
        }
        let vectors = self.embed_metered(&model, &[text], None, charged).await?;
        Ok(vectors.into_iter().next().map(|values| QueryVector {
            generation: model.generation,
            values,
        }))
    }

    pub(in crate::services::ai) async fn query_vector(
        &self,
        question: &str,
    ) -> Option<QueryVector> {
        match self.try_query_vector(question, &mut 0).await {
            Ok(result) => result,
            Err(error) => {
                tracing::warn!(error=%error,"Embedding unavailable, continuing with keyword search");
                None
            }
        }
    }
}

pub(in crate::services::ai) async fn neighbors(
    conn: &mut PgConnection,
    query: &QueryVector,
    lang: &str,
    device: Option<&str>,
) -> AppResult<Vec<(ArticleSource, String, f64)>> {
    // This integer comes from the length of a verified Vec, never from SQL
    // input. A literal dimension is needed for the partial HNSW index.
    let dim = query.values.len();
    let mut sql = QueryBuilder::<Postgres>::new(
        "WITH nearest AS MATERIALIZED (SELECT article_id,position,excerpt,",
    );
    sql.push(format_args!("embedding::vector({dim}) <=> "))
        .push_bind(&query.values)
        .push(format_args!(
            "::real[]::vector AS distance
         FROM v2_ai_rag_chunk WHERE vector_dims(embedding)={dim}
         ORDER BY distance LIMIT 40)"
        ))
        .push(
            " SELECT k.id,k.title,k.category,n.excerpt,1-n.distance AS similarity FROM nearest n
             JOIN v2_knowledge k ON k.id=n.article_id
             JOIN v2_ai_rag_config r ON r.enabled AND r.generation=",
        )
        .push_bind(query.generation)
        .push(
            " WHERE k.show AND 1-n.distance >= r.min_similarity
            ORDER BY n.distance - CASE WHEN k.language=",
        )
        .push_bind(lang)
        .push(" THEN 0.04 ELSE 0 END,k.id,n.position");
    let candidates: Vec<Neighbor> = sql.build_query_as().fetch_all(conn).await?;
    let mut seen = std::collections::HashSet::new();
    let mut result = Vec::new();
    for hit in candidates {
        let heading = public_text(&format!("{} {}", hit.title, hit.category)).to_lowercase();
        if !device_matches(&heading, device) || !seen.insert(hit.id) {
            continue;
        }
        result.push((
            ArticleSource {
                id: hit.id,
                title: public_text(&hit.title),
            },
            hit.excerpt,
            hit.similarity,
        ));
    }
    Ok(result)
}
