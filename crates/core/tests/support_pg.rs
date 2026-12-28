use chrono::Utc;
use serde_json::json;
use sqlx::PgPool;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::mpsc,
};
use uuid::Uuid;
use xboard_core::{
    redis_pool::RuntimeRedisCache,
    services::ai::{
        AiCrypto, AiProviderSaveRequest, AiSendRequest, AiService, AiSessionCreateRequest,
        AiSettings, AiStreamEvent, DigestCadence, RagSettings, SupportLinks, SupportMode,
        SupportRequest, TicketDraftRequest,
    },
    settings::SettingService,
};

async fn fixture(pool: &PgPool) -> anyhow::Result<(AiService, mpsc::UnboundedReceiver<String>)> {
    fixture_with_gate(pool, None).await
}

async fn fixture_with_gate(
    pool: &PgPool,
    gate: Option<std::sync::Arc<tokio::sync::Notify>>,
) -> anyhow::Result<(AiService, mpsc::UnboundedReceiver<String>)> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    let (tx, rx) = mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let captured = tx.clone();
            let gate = gate.clone();
            tokio::spawn(async move {
                let mut bytes = vec![];
                let mut buffer = [0; 4096];
                let (embedding, data) = loop {
                    let Ok(n) = socket.read(&mut buffer).await else {
                        return;
                    };
                    if n == 0 || bytes.len() > 100_000 {
                        return;
                    }
                    bytes.extend_from_slice(&buffer[..n]);
                    if let Some(i) = bytes.windows(4).position(|s| s == b"\r\n\r\n") {
                        let headers = String::from_utf8_lossy(&bytes[..i]).to_lowercase();
                        let len = headers
                            .lines()
                            .find_map(|line| {
                                line.strip_prefix("content-length: ")?.parse::<usize>().ok()
                            })
                            .unwrap_or_default();
                        if bytes.len() >= i + 4 + len {
                            break (
                                headers.starts_with("post /v1/embeddings "),
                                String::from_utf8_lossy(&bytes[i + 4..]).into_owned(),
                            );
                        }
                    }
                };
                if embedding {
                    let request: serde_json::Value = serde_json::from_str(&data).unwrap();
                    let wait = data.contains("索引中撤下");
                    let _ = captured.send(data);
                    if wait && let Some(gate) = gate {
                        gate.notified().await;
                    }
                    let inputs = request["input"].as_array().unwrap();
                    // Deterministic synonyms, nontrivial batch order and real HNSW width.
                    let vectors: Vec<_> = inputs
                        .iter()
                        .enumerate()
                        .rev()
                        .map(|(i, input)| {
                            let s = input.as_str().unwrap();
                            let axis = if s.contains("重设口令") || s.contains("无法登入") {
                                0
                            } else if s.contains("打开客户端") || s.contains("连接超时") {
                                1
                            } else if s.contains("wrong-device") {
                                2
                            } else {
                                3
                            };
                            let mut v = vec![0f32; 384];
                            if !s.contains("故障模拟") {
                                v[axis] = 1.;
                            }
                            json!({"index":i,"embedding":v})
                        })
                        .collect();
                    let body = json!({"data":vectors}).to_string();
                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(response.as_bytes()).await;
                    return;
                }
                let answer = if data.contains("工单客服") {
                    r#"{"category":"连接故障","summary":"安卓连接超时","draft":"您好，请检查网络并重试。"}"#
                } else if data.contains("待审核的中文帮助教程") {
                    "先检查设备时间，再尝试更新订阅。"
                } else if data.contains("运营分析员") {
                    "建议核对套餐销量。"
                } else {
                    "请查看教程 [1]"
                };
                let _ = captured.send(data);
                let part = json!({"choices":[{"delta":{"content":answer}}],"usage":{"prompt_tokens":100,"completion_tokens":10}});
                let body = format!("data: {part}\n\ndata: [DONE]\n\n");
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = socket.write_all(response.as_bytes()).await;
            });
        }
    });
    sqlx::raw_sql(r#"
        INSERT INTO v2_user(email,password,uuid,token) VALUES('user@example.test','unused',gen_random_uuid(),'subscriber-secret');
        INSERT INTO v2_knowledge (language,category,title,body,show) VALUES
          ('zh-CN','入门','Android 导入订阅','打开客户端后选择导入。<!--access start-->access-restricted<!--access end-->{{subscribeUrl}}',TRUE),
          ('zh-CN','入门','Android 导入订阅','hidden-article',FALSE),
          ('zh-CN','入门','iOS 导入订阅','wrong-device',TRUE);
        INSERT INTO v2_plan (name,prices,transfer_enable,device_limit,sell,show,capacity_limit) VALUES
          ('轻量','{"monthly":2000,"reset_traffic":250}',100,3,true,true,NULL),
          ('流量不足','{"monthly":1000}',20,3,true,true,NULL),
          ('停售','{"monthly":800}',100,3,false,true,NULL),
          ('设备不足','{"monthly":1000}',200,1,true,true,NULL),
          ('已满','{"monthly":1000}',200,2,true,true,0),
          ('超预算','{"monthly":3000}',300,5,true,true,NULL);
        INSERT INTO v2_ticket(user_id,subject) VALUES (1,'Android 连接超时'),(1,'[Commission Withdrawal Request] System');
        INSERT INTO v2_ticket_message(user_id,ticket_id,message) VALUES
          (1,1,'连接超时 user@example.test https://local.test/secret-url 密码:abcd9876'),
          (1,2,'Withdrawal account: hidden-recipient');
        INSERT INTO v2_order(user_id,plan_id,type,period,trade_no,total_amount,status,paid_at)
          VALUES (1,1,1,'monthly','order-credential',2000,3,now()-interval '1 day');
    "#).execute(pool).await?;
    let service = AiService::new(
        pool.clone(),
        SettingService::new(pool.clone(), RuntimeRedisCache::new(None)),
        Some(AiCrypto::new(&"12".repeat(32))?),
        4,
    )?;
    service
        .save_provider(&AiProviderSaveRequest {
            name: "mock".into(),
            base_url: format!("http://{addr}/v1"),
            api_key: Some("test-local-key".into()),
            allow_private_base_url: true,
            model: "test".into(),
            is_default: true,
            timeout_secs: 5,
            ..Default::default()
        })
        .await?;
    service
        .save_settings(&AiSettings {
            enabled: true,
            global_daily_token_quota: 100_000,
            user_daily_token_quota: 50_000,
            ..AiSettings::default()
        })
        .await?;
    Ok((service, rx))
}

async fn send(service: &AiService, req: AiSendRequest) -> anyhow::Result<SupportLinks> {
    let mut stream = service.start_chat(1, req).await?;
    while let Some(event) = stream.recv().await {
        match event {
            AiStreamEvent::Done {
                support: Some(links),
                ..
            } => return Ok(links),
            AiStreamEvent::Error { message, .. } => anyhow::bail!(message),
            _ => (),
        }
    }
    anyhow::bail!("missing grounded answer")
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "uses a temporary PostgreSQL database and loopback model"]
async fn published_evidence_plan_filters_and_replay(db: PgPool) -> anyhow::Result<()> {
    let (ai, mut calls) = fixture(&db).await?;
    let session = ai
        .create_session(1, &AiSessionCreateRequest::default())
        .await?;
    let mut req = AiSendRequest {
        session_id: session.id,
        client_request_id: Uuid::new_v4(),
        content: "Android 导入订阅".into(),
        reasoning_effort: None,
        support: Some(SupportRequest {
            mode: SupportMode::Guide,
            device: Some("Android".into()),
            ..Default::default()
        }),
    };
    let links = send(&ai, req.clone()).await?;
    assert_eq!(links.articles.len(), 1);
    assert_eq!(links.articles[0].id, 1);
    assert_eq!(links.device.as_deref(), Some("Android"));
    let input = calls.try_recv()?;
    assert!(input.contains("打开客户端后选择导入"));
    for bad in [
        "subscriber-secret",
        "hidden-article",
        "wrong-device",
        "access-restricted",
        "subscribeUrl",
        "user@example.test",
    ] {
        assert!(!input.contains(bad));
    }
    assert_eq!(send(&ai, req.clone()).await?.articles[0].id, 1);
    assert!(calls.try_recv().is_err());
    assert_eq!(
        ai.list_messages(1, session.id).await?[1]
            .support
            .as_ref()
            .unwrap()
            .articles[0]
            .id,
        1
    );
    req.support = Some(SupportRequest {
        mode: SupportMode::Plan,
        period: Some("monthly".into()),
        budget_cents: Some(2500),
        traffic_gb: Some(80),
        devices: Some(2),
        ..Default::default()
    });
    assert!(ai.start_chat(1, req.clone()).await.is_err());
    req.client_request_id = Uuid::new_v4();
    req.content = "请推荐套餐".into();
    let result = send(&ai, req).await?;
    assert_eq!(result.plans.len(), 1);
    assert_eq!(result.plans[0].id, 1);
    assert_eq!(result.plans[0].price_cents, 2000);
    assert!(!calls.try_recv()?.contains("停售"));
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "uses a temporary PostgreSQL database and loopback model"]
async fn scheduled_and_manual_support_are_private_and_idempotent(db: PgPool) -> anyhow::Result<()> {
    let (ai, mut calls) = fixture(&db).await?;
    let now = Utc::now();
    ai.support_tick(now).await?;
    let item = ai.ticket_assistance(1).await?.item.unwrap();
    assert!(!item.by_model && !item.summary.contains("abcd9876"));
    assert!(ai.ticket_assistance(2).await?.item.is_none());
    assert!(calls.try_recv().is_err());
    assert!(
        ai.digests(DigestCadence::Day).await?.items[0]
            .facts
            .contains("20.00")
    );
    ai.save_settings(&AiSettings {
        enabled: true,
        auto_ticket_drafts: true,
        auto_digest_analysis: true,
        ..AiSettings::default()
    })
    .await?;
    let (a, b) = tokio::join!(ai.support_tick(now), ai.support_tick(now));
    a?;
    b?;
    ai.support_tick(now).await?;
    let mut total = 0;
    while let Ok(input) = calls.try_recv() {
        total += 1;
        for hidden in [
            "user@example.test",
            "abcd9876",
            "secret-url",
            "order-credential",
            "hidden-recipient",
            "access-restricted",
        ] {
            assert!(!input.contains(hidden));
        }
    }
    assert_eq!(total, 3);
    for kind in [DigestCadence::Day, DigestCadence::Week] {
        let digests = ai.digests(kind).await?;
        assert_eq!(digests.items.len(), 1);
        assert!(digests.items[0].analysis.is_some());
    }
    let generated = ai.ticket_assistance(1).await?.item.unwrap();
    assert!(generated.by_model);
    assert_eq!(generated.summary, "安卓连接超时");
    let usage: (i64, i64) = sqlx::query_as(
        "SELECT used_tokens,reserved_tokens FROM v2_ai_usage_daily WHERE scope='global'",
    )
    .fetch_one(&db)
    .await?;
    assert_eq!(usage, (330, 0));
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM v2_ticket_message")
        .fetch_one(&db)
        .await?;
    assert_eq!(n, 2);
    sqlx::query("INSERT INTO v2_ticket_message(user_id,ticket_id,message) VALUES(1,1,'最新回复')")
        .execute(&db)
        .await?;
    assert!(
        ai.generate_ticket(TicketDraftRequest {
            ticket_id: 1,
            message_id: item.message_id
        })
        .await
        .is_err()
    );
    let latest = ai.ticket_assistance(1).await?.item.unwrap();
    assert_ne!(latest.message_id, item.message_id);
    let refreshed = ai
        .generate_ticket(TicketDraftRequest {
            ticket_id: 1,
            message_id: latest.message_id,
        })
        .await?;
    assert!(refreshed.item.unwrap().by_model);
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "uses a temporary PostgreSQL database and loopback model"]
async fn desk_privacy_reviews_and_operations(db: PgPool) -> anyhow::Result<()> {
    use xboard_core::services::{
        ai::{AnswerFeedback, HandoffRequest, OperationsQuestion, ReviewRequest},
        node_registry::NodeRegistry,
    };
    let (ai, mut calls) = fixture(&db).await?;
    let nodes = NodeRegistry::new();
    sqlx::raw_sql(r#"
        INSERT INTO v2_server_group(name) VALUES('test');
        UPDATE v2_user SET plan_id=1, group_id=1, transfer_enable=500, u=50, d=30 WHERE id=1;
        INSERT INTO v2_server(type,name,host,port,server_port,show,group_ids)
          VALUES('vmess','private-node','local','443',443,true,'["1"]'),
                ('vmess','other-group','local','443',443,true,'[2]');
        INSERT INTO v2_server_runtime_state(server_id,last_check_at) VALUES(1,extract(epoch from now())::bigint);
        INSERT INTO v2_node_expense(server_id,server_name,booked_on,amount)
          VALUES(1,'private-node',(now() AT TIME ZONE 'UTC')::date,535);
    "#).execute(&db).await?;
    let check = ai.connection_check(1, &nodes).await?;
    assert_eq!(
        (check.visible_nodes, check.online_nodes),
        (Some(1), Some(1))
    );
    assert_eq!(check.remaining_bytes, 420);
    sqlx::query("UPDATE v2_user SET d=500 WHERE id=1")
        .execute(&db)
        .await?;
    assert_eq!(ai.connection_check(1, &nodes).await?.visible_nodes, None);
    let session = ai
        .create_session(1, &AiSessionCreateRequest::default())
        .await?;
    sqlx::query("INSERT INTO v2_ai_message(session_id,role,content,status) VALUES($1,'user','连接超时 me@example.test','completed')")
        .bind(session.id).execute(&db).await?;
    sqlx::query("INSERT INTO v2_ai_message(session_id,reply_to_message_id,role,content,status) VALUES($1,1,'assistant','尝试更新 https://example.test/private','completed')")
        .bind(session.id).execute(&db).await?;
    let mut vote = AnswerFeedback {
        message_id: 2,
        helpful: Some(false),
        resolved: Some(false),
        comment: "错误答案".into(),
    };
    assert!(ai.rate_answer(2, vote.clone()).await.is_err());
    assert!(
        ai.rate_answer(
            1,
            AnswerFeedback {
                message_id: 1,
                ..vote.clone()
            }
        )
        .await
        .is_err()
    );
    assert!(
        ai.handoff_preview(2, HandoffRequest { message_id: 2 })
            .await
            .is_err()
    );
    let preview = ai
        .handoff_preview(1, HandoffRequest { message_id: 2 })
        .await?;
    assert!(!preview.message.contains("example.test"));
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM v2_ticket")
            .fetch_one(&db)
            .await?,
        2
    );
    ai.rate_answer(1, vote.clone()).await?;
    ai.rate_answer(1, vote.clone()).await?;
    assert!(ai.list_messages(1, session.id).await?[1].feedback.is_some());
    let report = ai.feedback_report(1).await?;
    assert_eq!(
        (report.unsolved, report.pending, report.dislikes),
        (1, 1, 1)
    );
    assert!(!report.cases[0].question.contains('@'));
    assert!(!report.cases[0].answer.contains("private"));
    let review = |revision| ReviewRequest {
        message_id: 2,
        revision,
    };
    ai.draft_guide(review(1)).await?;
    assert!(!calls.recv().await.unwrap().contains("example.test"));
    assert!(ai.draft_guide(review(1)).await.is_err());
    let id = ai.feedback_report(1).await?.cases[0].knowledge_id.unwrap();
    assert!(
        !sqlx::query_scalar::<_, bool>("SELECT show FROM v2_knowledge WHERE id=$1")
            .bind(id)
            .fetch_one(&db)
            .await?
    );
    ai.review_feedback(review(2)).await?;
    assert_eq!(ai.feedback_report(1).await?.pending, 0);
    vote.resolved = Some(true);
    vote.helpful = Some(true);
    ai.rate_answer(1, vote).await?;
    let report = ai.feedback_report(1).await?;
    assert_eq!((report.total_cases, report.solved, report.likes), (0, 1, 1));
    assert!(ai.review_feedback(review(2)).await.is_err());
    let result = ai
        .operations_question(
            OperationsQuestion {
                question: "近7天的营收、服务器成本和异常节点 raw-secret".into(),
                explain: true,
            },
            &nodes,
        )
        .await?;
    assert!(result.facts.contains("5.35") && result.facts.contains("营收"));
    assert!(result.analysis.is_some());
    let prompt = calls.recv().await.unwrap();
    assert!(!prompt.contains("raw-secret") && !prompt.contains("private-node"));
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "uses a temporary PostgreSQL database and loopback model"]
async fn guides_require_opt_in_and_distinct_users(db: PgPool) -> anyhow::Result<()> {
    let (ai, mut calls) = fixture(&db).await?;
    sqlx::query("INSERT INTO v2_user(email,password,uuid,token) VALUES('other@example.test','unused',gen_random_uuid(),'another-secret')")
        .execute(&db).await?;
    for user in [1, 1, 2] {
        let session = ai
            .create_session(user, &AiSessionCreateRequest::default())
            .await?;
        let question: i64 = sqlx::query_scalar(
            "INSERT INTO v2_ai_message(session_id,role,content,status)
            VALUES($1,'user','怎样重置订阅','completed') RETURNING id",
        )
        .bind(session.id)
        .fetch_one(&db)
        .await?;
        let answer: i64 = sqlx::query_scalar(
            "INSERT INTO v2_ai_message(session_id,role,content,status,reply_to_message_id)
            VALUES($1,'assistant','尝试更新','completed',$2) RETURNING id",
        )
        .bind(session.id)
        .bind(question)
        .fetch_one(&db)
        .await?;
        sqlx::query("INSERT INTO v2_ai_feedback(message_id,resolved) VALUES($1,false)")
            .bind(answer)
            .execute(&db)
            .await?;
    }
    ai.support_tick(Utc::now()).await?;
    assert!(calls.try_recv().is_err());
    ai.save_settings(&AiSettings {
        auto_guide_drafts: true,
        ..ai.get_settings().await?
    })
    .await?;
    sqlx::query("UPDATE v2_ai_feedback SET resolved=true WHERE message_id=6")
        .execute(&db)
        .await?;
    ai.support_tick(Utc::now()).await?;
    assert!(calls.try_recv().is_err());
    sqlx::query("UPDATE v2_ai_feedback SET resolved=false WHERE message_id=6")
        .execute(&db)
        .await?;
    ai.support_tick(Utc::now()).await?;
    assert!(calls.try_recv()?.contains("怎样重置订阅"));
    ai.support_tick(Utc::now()).await?;
    assert!(calls.try_recv().is_err());
    let report = ai.feedback_report(1).await?;
    assert_eq!(report.cases[0].frequency, 3);
    assert_eq!(
        report
            .cases
            .iter()
            .filter(|case| case.knowledge_id.is_some())
            .count(),
        1
    );
    Ok(())
}

fn rag_config() -> RagSettings {
    RagSettings {
        enabled: true,
        provider_id: Some(1),
        model: "test-embedding".into(),
        min_similarity: 0.65,
        daily_token_quota: 100_000,
    }
}

async fn enable_vector(db: &PgPool, ai: &AiService) -> anyhow::Result<()> {
    let before = ai.rag_status().await?;
    assert!(!before.config.enabled);
    if !before.available {
        assert!(ai.save_rag(&rag_config()).await.is_err());
    }
    sqlx::raw_sql("CREATE EXTENSION IF NOT EXISTS vector; SELECT xboard_install_rag();")
        .execute(db)
        .await?;
    let status = ai.save_rag(&rag_config()).await?;
    assert!(status.available && status.config.enabled);
    assert_eq!(status.dimensions, 384);
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with pgvector and loopback model"]
async fn hybrid_retrieval_citations_private_input_and_fallback(db: PgPool) -> anyhow::Result<()> {
    let (ai, mut calls) = fixture(&db).await?;
    sqlx::query(
        "INSERT INTO v2_knowledge(language,category,title,body,show)
        VALUES('zh-CN','账号','找回凭证',$1,true)",
    )
    .bind(format!(
        "{}重设口令。<!--access start-->premium-only<!--access end-->",
        "常见说明。".repeat(250)
    ))
    .execute(&db)
    .await?;
    enable_vector(&db, &ai).await?;
    let (a, b) = tokio::join!(ai.rag_tick(), ai.rag_tick());
    a?;
    b?;
    let status = ai.rag_status().await?;
    assert_eq!(
        (status.indexed, status.published, status.failed),
        (3, 3, 0),
        "{:?}",
        status.last_error
    );
    assert!(status.chunks > status.published);
    assert!(status.used_tokens > 0);
    let mut count = 0;
    while let Ok(s) = calls.try_recv() {
        assert!(s.contains("test-embedding"));
        for hidden in [
            "premium-only",
            "hidden-article",
            "access-restricted",
            "subscribeUrl",
        ] {
            assert!(!s.contains(hidden));
        }
        count += 1;
    }
    assert_eq!(count, 4); // probe + one dispatch per article
    ai.rag_tick().await?;
    assert!(calls.try_recv().is_err());
    let session = ai
        .create_session(1, &AiSessionCreateRequest::default())
        .await?;
    let mut req = AiSendRequest {
        session_id: session.id,
        client_request_id: Uuid::new_v4(),
        content: "无法登入 user@example.test https://local.test/secret-url".into(),
        reasoning_effort: None,
        support: Some(SupportRequest {
            mode: SupportMode::Knowledge,
            ..Default::default()
        }),
    };
    let result = send(&ai, req.clone()).await?;
    assert_eq!(result.articles.len(), 1);
    assert_eq!(result.articles[0].id, 4);
    let embedded = calls.try_recv()?;
    assert!(
        embedded.contains("无法登入")
            && !embedded.contains("example.test")
            && !embedded.contains("secret-url")
    );
    let prompt = calls.try_recv()?;
    assert!(prompt.contains("重设口令") && !prompt.contains("premium-only"));
    assert_eq!(send(&ai, req.clone()).await?.articles[0].id, 4);
    assert!(calls.try_recv().is_err());
    let usage: (i64, i64) = sqlx::query_as(
        "SELECT request_count,reserved_tokens FROM v2_ai_usage_daily WHERE scope='user:1'",
    )
    .fetch_one(&db)
    .await?;
    assert_eq!(usage, (1, 0));
    // A malformed embedding still yields a device-filtered keyword answer.
    req.client_request_id = Uuid::new_v4();
    req.content = "Android 导入订阅 故障模拟".into();
    let fallback = send(&ai, req.clone()).await?;
    assert_eq!(fallback.articles.len(), 1);
    assert_eq!(fallback.articles[0].id, 1);
    assert!(calls.try_recv()?.contains("故障模拟"));
    assert!(calls.try_recv()?.contains("打开客户端"));
    ai.generate_ticket(TicketDraftRequest {
        ticket_id: 1,
        message_id: 1,
    })
    .await?;
    let ticket = calls.try_recv()?;
    assert!(
        ticket.contains("test-embedding")
            && !ticket.contains("abcd9876")
            && !ticket.contains("example.test")
    );
    assert!(calls.try_recv()?.contains("打开客户端"));
    let mut config = rag_config();
    config.daily_token_quota = 1;
    ai.save_rag(&config).await?;
    calls.try_recv()?;
    req.client_request_id = Uuid::new_v4();
    req.content = "Android 导入订阅".into();
    assert_eq!(send(&ai, req).await?.articles[0].id, 1);
    assert!(calls.try_recv()?.contains("打开客户端"));
    assert!(calls.try_recv().is_err());
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with pgvector and loopback model"]
async fn rag_edits_rebuild_and_provider_switch_invalidate_chunks(db: PgPool) -> anyhow::Result<()> {
    let (ai, mut calls) = fixture(&db).await?;
    enable_vector(&db, &ai).await?;
    ai.rag_tick().await?;
    assert_eq!(ai.rag_status().await?.chunks, 2);
    sqlx::raw_sql(
        "UPDATE v2_knowledge SET sort=9 WHERE id=1;
                    UPDATE v2_knowledge SET show=false WHERE id=3;",
    )
    .execute(&db)
    .await?;
    assert_eq!(ai.rag_status().await?.chunks, 1);
    sqlx::query("UPDATE v2_knowledge SET body='新版指南' WHERE id=1")
        .execute(&db)
        .await?;
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM v2_ai_rag_chunk")
        .fetch_one(&db)
        .await?;
    assert_eq!(n, 0);
    ai.rag_tick().await?;
    assert_eq!(ai.rag_status().await?.chunks, 1);
    assert_eq!(ai.rebuild_rag().await?.indexed, 0);
    ai.rag_tick().await?;
    let mut cfg = rag_config();
    cfg.model = "other-model".into();
    assert_eq!(ai.save_rag(&cfg).await?.chunks, 0);
    ai.rag_tick().await?;
    assert_eq!(ai.rag_status().await?.chunks, 1);
    sqlx::query("UPDATE v2_ai_provider SET base_url='https://example.invalid' WHERE id=1")
        .execute(&db)
        .await?;
    let status = ai.rag_status().await?;
    assert!(!status.config.enabled && status.chunks == 0);
    while calls.try_recv().is_ok() {}
    ai.rag_tick().await?;
    assert!(calls.try_recv().is_err());
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with pgvector and loopback model"]
async fn rag_discards_late_writes_and_retries_failed_batches(db: PgPool) -> anyhow::Result<()> {
    let gate = std::sync::Arc::new(tokio::sync::Notify::new());
    let (ai, mut calls) = fixture_with_gate(&db, Some(gate.clone())).await?;
    sqlx::raw_sql(
        "UPDATE v2_knowledge SET body='索引中撤下' WHERE id=1;
                   UPDATE v2_knowledge SET body='故障模拟' WHERE id=3;",
    )
    .execute(&db)
    .await?;
    enable_vector(&db, &ai).await?;
    assert!(calls.try_recv()?.contains("知识库连接测试"));
    let edit = async {
        let request = tokio::time::timeout(std::time::Duration::from_secs(5), calls.recv()).await?;
        assert!(request.unwrap().contains("索引中撤下"));
        sqlx::query("UPDATE v2_knowledge SET show=false WHERE id=1")
            .execute(&db)
            .await?;
        gate.notify_one();
        Ok::<_, anyhow::Error>(())
    };
    let (indexed, edited) = tokio::join!(ai.rag_tick(), edit);
    edited?;
    indexed?;
    let status = ai.rag_status().await?;
    assert_eq!((status.indexed, status.failed, status.chunks), (0, 1, 0));
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM v2_ai_rag_document WHERE article_id=1")
        .fetch_one(&db)
        .await?;
    assert_eq!(n, 0);
    assert!(calls.try_recv()?.contains("故障模拟"));
    ai.rag_tick().await?;
    assert!(calls.try_recv().is_err());
    sqlx::query("UPDATE v2_knowledge SET body='可用指南' WHERE id=3")
        .execute(&db)
        .await?;
    ai.rag_tick().await?;
    assert_eq!(ai.rag_status().await?.chunks, 1);
    sqlx::query("DELETE FROM v2_knowledge WHERE id=3")
        .execute(&db)
        .await?;
    assert_eq!(ai.rag_status().await?.chunks, 0);
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with pgvector"]
async fn debug_uses_public_evidence_and_reports_fallbacks(db: PgPool) -> anyhow::Result<()> {
    use xboard_core::services::ai::{RagDebugRequest, RetrievalMode};
    let (ai, mut calls) = fixture(&db).await?;
    let request = |q: &str, mode| RagDebugRequest {
        question: q.into(),
        language: "zh-CN".into(),
        device: Some("Android".into()),
        mode,
    };
    let debug = |q: &str| ai.debug_retrieval(request(q, RetrievalMode::Hybrid));
    assert!(debug("  ").await.is_err());
    assert_eq!(
        debug("导入订阅").await?.fallback_reason.as_deref(),
        Some("disabled")
    );
    enable_vector(&db, &ai).await?;
    assert_eq!(
        debug("导入订阅").await?.fallback_reason.as_deref(),
        Some("index_empty")
    );
    ai.rag_tick().await?;
    while calls.try_recv().is_ok() {}
    let result = ai
        .debug_retrieval(request("Android 导入订阅", RetrievalMode::Keyword))
        .await?;
    assert_eq!(result.hits.len(), 1);
    assert_eq!(result.embedding_tokens_estimated, 0);
    assert!(calls.try_recv().is_err());
    let result = debug("Android 导入订阅 连接超时").await?;
    assert_eq!(result.actual_mode, RetrievalMode::Hybrid);
    assert_eq!(result.candidates.len(), 1);
    let c = &result.candidates[0];
    assert_eq!((c.keyword_rank, c.vector_rank), (Some(1), Some(1)));
    assert!((c.score - 2.0 / 61.0).abs() < 1e-9 && c.selected);
    assert!(result.embedding_tokens_estimated > 0);
    assert!(result.hits[0].excerpt.contains("打开客户端"));
    let text = serde_json::to_string(&result)?;
    for secret in [
        "access-restricted",
        "hidden-article",
        "wrong-device",
        "subscribeUrl",
    ] {
        assert!(!text.contains(secret));
    }
    assert!(calls.try_recv()?.contains("test-embedding"));
    assert!(calls.try_recv().is_err());
    let failed = debug("Android 导入订阅 故障模拟").await?;
    assert_eq!(failed.fallback_reason.as_deref(), Some("invalid_vector"));
    assert_eq!(failed.hits[0].source, "keyword");
    ai.save_rag(&RagSettings {
        daily_token_quota: 1,
        ..rag_config()
    })
    .await?;
    while calls.try_recv().is_ok() {}
    assert_eq!(
        debug("Android 导入订阅").await?.fallback_reason.as_deref(),
        Some("quota_exhausted")
    );
    assert!(calls.try_recv().is_err());
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with pgvector and loopback model"]
async fn debug_ranking_index_change_and_timeout_do_not_create_chat(
    db: PgPool,
) -> anyhow::Result<()> {
    use xboard_core::services::ai::{RagDebugRequest, RetrievalMode};
    let gate = std::sync::Arc::new(tokio::sync::Notify::new());
    let (ai, mut calls) = fixture_with_gate(&db, Some(gate.clone())).await?;
    sqlx::query(
        "INSERT INTO v2_knowledge(language,category,title,body,show)
        VALUES('en-US','Help','Connection help','打开客户端。Open the client.',true)",
    )
    .execute(&db)
    .await?;
    enable_vector(&db, &ai).await?;
    ai.rag_tick().await?;
    let debug = |q: &str| {
        ai.debug_retrieval(RagDebugRequest {
            question: q.into(),
            language: "en-US".into(),
            device: Some("Android".into()),
            mode: RetrievalMode::Hybrid,
        })
    };
    let merged = debug("Android 导入订阅 连接超时").await?;
    let best = merged.candidates.iter().find(|c| c.id == 1).unwrap();
    assert_eq!((best.keyword_rank, best.vector_rank), (Some(1), Some(2)));
    assert!((best.score - (1.0 / 61.0 + 1.0 / 62.0)).abs() < 1e-9);
    assert!(
        merged
            .candidates
            .iter()
            .any(|c| c.id == 4 && c.vector_rank == Some(1))
    );
    while calls.try_recv().is_ok() {}
    let rebuilding = async {
        let req = tokio::time::timeout(std::time::Duration::from_secs(3), calls.recv()).await?;
        assert!(req.unwrap().contains("索引中撤下"));
        ai.rebuild_rag().await?;
        gate.notify_one();
        Ok::<_, anyhow::Error>(())
    };
    let (old, rebuilt) = tokio::join!(debug("Android 导入订阅 连接超时 索引中撤下"), rebuilding);
    rebuilt?;
    let old = old?;
    assert_eq!(old.fallback_reason.as_deref(), Some("config_changed"));
    assert!(old.candidates.iter().all(|c| c.vector_rank.is_none()));
    ai.rag_tick().await?;
    let slow = debug("Android 导入订阅 索引中撤下").await?;
    gate.notify_one();
    assert_eq!(slow.fallback_reason.as_deref(), Some("timeout"));
    assert_eq!(slow.actual_mode, RetrievalMode::Keyword);
    assert_eq!(slow.hits[0].id, 1);
    let totals: (i64, i64, i64, i64) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM v2_ai_session),(SELECT count(*) FROM v2_ai_message),
            (SELECT count(*) FROM v2_ticket),(SELECT count(*) FROM v2_ticket_message)",
    )
    .fetch_one(&db)
    .await?;
    assert_eq!(totals, (0, 0, 2, 2));
    Ok(())
}
