//! Only router templates are retained. Raw URLs and query strings never enter telemetry.
use axum::{
    extract::{MatchedPath, Request, State},
    middleware::Next,
    response::Response,
};
use serde::Serialize;
use std::{
    collections::{BTreeMap, VecDeque},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use utoipa::ToSchema;

const WINDOW: Duration = Duration::from_secs(300);
const CAP: usize = 2048;
type Samples = VecDeque<(Instant, u64)>;

#[derive(Clone, Default)]
pub struct Latencies(Arc<Mutex<BTreeMap<String, Samples>>>);

#[derive(Serialize, ToSchema)]
pub struct RouteLatency {
    pub route: String,
    pub p95_ms: f64,
    pub requests: usize,
}

impl Latencies {
    fn record(&self, route: String, elapsed: Duration) {
        let mut routes = self.0.lock().unwrap_or_else(|err| err.into_inner());
        let samples = routes.entry(route).or_default();
        if samples.len() >= CAP {
            samples.pop_front();
        }
        samples.push_back((Instant::now(), elapsed.as_micros() as u64));
    }
    pub fn snapshot(&self) -> Vec<RouteLatency> {
        let snapshot: Vec<_> = {
            let mut routes = self.0.lock().unwrap_or_else(|err| err.into_inner());
            routes
                .iter_mut()
                .filter_map(|(route, samples)| {
                    while samples.front().is_some_and(|(at, _)| at.elapsed() > WINDOW) {
                        samples.pop_front();
                    }
                    (!samples.is_empty()).then(|| {
                        (
                            route.clone(),
                            samples.iter().map(|s| s.1).collect::<Vec<_>>(),
                        )
                    })
                })
                .collect()
        };
        let mut rows: Vec<_> = snapshot
            .into_iter()
            .map(|(route, mut times)| {
                let requests = times.len();
                let pos = (95 * requests).div_ceil(100) - 1;
                let p95_ms = *times.select_nth_unstable(pos).1 as f64 / 1000.0;
                RouteLatency {
                    route,
                    p95_ms,
                    requests,
                }
            })
            .collect();
        rows.sort_by(|a, b| b.p95_ms.total_cmp(&a.p95_ms));
        rows
    }
}

pub async fn measure(State(stats): State<Latencies>, req: Request, next: Next) -> Response {
    let path = req
        .extensions()
        .get::<MatchedPath>()
        .filter(|p| p.as_str().starts_with("/api/"))
        .cloned();
    let method = req.method().clone();
    let start = Instant::now();
    let response = next.run(req).await;
    if let Some(path) = path {
        let elapsed = start.elapsed();
        let verb = match method.as_str() {
            "GET" | "POST" | "DELETE" | "PUT" | "PATCH" => method.as_str(),
            _ => "OTHER",
        };
        stats.record(format!("{} {}", verb, path.as_str()), elapsed);
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rolling_p95_expires_old_observations() {
        let stats = Latencies::default();
        for ms in (1..=100).rev() {
            stats.record("GET /api/a".into(), Duration::from_millis(ms));
        }
        assert_eq!(stats.snapshot()[0].p95_ms, 95.);
        stats
            .0
            .lock()
            .unwrap()
            .values_mut()
            .next()
            .unwrap()
            .iter_mut()
            .for_each(|s| s.0 -= WINDOW);
        assert!(stats.snapshot().is_empty());
    }
}
