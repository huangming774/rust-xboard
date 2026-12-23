use chrono::{Duration, Utc};
use sqlx::PgPool;
use xboard_core::db::{pg_kv_incr_with_ttl, pg_kv_set_nx};
use xboard_core::services::{
    admin_ops::{AdminOpsStore, AdminOrderOpenPolicy, PgRedisAdminOpsStore},
    insights::{self, CostEntry, ReportFilter},
    monitoring::{monitor, retry_task},
    node_registry::NodeRegistry,
    order::{OrderPolicyConfig, OrderSaveRequest, OrderStore, PgOrderStore},
};
use xboard_jobs::alerts::observe;

// sqlx::test creates a temporary database. No workers are started and no notifications are sent.
#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn operations_and_pricing(db: PgPool) -> anyhow::Result<()> {
    let now = Utc::now();
    let day = now.date_naive();
    sqlx::raw_sql(r#"
        INSERT INTO v2_server (type,name,host,port,server_port,show,created_at)
        VALUES ('test','Test Node','localhost','1234',1234,true,now()-interval '1 day');
        INSERT INTO v2_plan (name,prices,transfer_enable,renew,sell,show) VALUES
            ('Test Plan','{"monthly":2000,"reset_traffic":500}',100,true,false,false);
        INSERT INTO v2_user(email,password,uuid,token,transfer_enable,discount,balance,plan_id,expired_at) VALUES
            ('user@example.test','unused',gen_random_uuid(),'unused-test-token',100,10,150,1,now()+interval '2 days');
        INSERT INTO v2_coupon (code,name,type,value,show,limit_use,started_at,ended_at)
        VALUES ('test','Test',1,100,true,1,now()-interval '1 day',now()+interval '1 day');
        INSERT INTO v2_payment (uuid,payment,name) VALUES('test','test','Test Gateway');
        INSERT INTO v2_stat_user(user_id,server_rate_bps,u,d,record_type,record_at) VALUES(1,10000,40,20,'d',now()),(1,20000,30,10,'d',now());
        INSERT INTO v2_stat_server(server_id,server_type,u,d,record_at) VALUES(1,'test',120,30,now());
    "#).execute(&db).await?;
    let store = PgOrderStore::new(db.clone());
    let req = OrderSaveRequest {
        plan_id: 1,
        period: "month_price".into(),
        coupon_code: Some("test".into()),
    };
    let quote = store
        .preview_order(1, req.clone(), OrderPolicyConfig::default(), now)
        .await?;
    assert_eq!(quote.total_amount, 1550);
    assert_eq!(quote.member_discount, 200);
    let state:(i64,i32,i64)=sqlx::query_as("SELECT balance,(SELECT limit_use FROM v2_coupon),(SELECT count(*) FROM v2_order) FROM v2_user").fetch_one(&db).await?;
    assert_eq!(state, (150, 1, 0));
    let order = store
        .create_order_tx(1, req, OrderPolicyConfig::default(), now)
        .await?;
    assert_eq!(order.total_amount, quote.total_amount);
    assert_eq!(order.order_type, 2);
    // The plan expires between checkout and a successful provider callback.
    sqlx::raw_sql("UPDATE v2_user SET expired_at=now()-interval '1 minute' WHERE id=1;
        INSERT INTO v2_user(email,password,uuid,token,plan_id,expired_at)
        VALUES ('second@example.test','unused',gen_random_uuid(),'test-second',1,now()+interval '2 days');
        INSERT INTO v2_order_payment_attempt(order_id,trade_no,payment_id,payment_method,payment_uuid,total_amount,payable_amount)
        SELECT id,trade_no,1,'test','test',1550,1550 FROM v2_order CROSS JOIN generate_series(1,2);
        UPDATE v2_ops_epoch SET started_at=now()-interval '5 days';")
        .execute(&db).await?;
    let settle = |amount| {
        store.mark_paid_and_open_tx(
            order.trade_no.clone(),
            "test-callback".into(),
            Some(amount),
            Some(1),
            OrderPolicyConfig::default(),
            Utc::now(),
        )
    };
    assert!(settle(1549).await.is_err());
    settle(1550).await?;
    settle(1550).await?;
    let extensions: i64 = sqlx::query_scalar("SELECT count(*) FROM v2_subscription_extension")
        .fetch_one(&db)
        .await?;
    assert_eq!(extensions, 1);
    let cost = CostEntry {
        server_id: 1,
        amount: 200,
        booked_on: day,
    };
    insights::save_cost(&db, &cost).await?;
    insights::save_cost(&db, &cost).await?;
    for grain in ["day", "week", "month", "year"] {
        let data = insights::report(
            &db,
            &ReportFilter {
                start: day - Duration::days(6),
                end: day,
                grain: grain.into(),
            },
            "¥".into(),
        )
        .await?;
        assert_eq!(data.trend.iter().map(|d| d.revenue).sum::<i64>(), 1550);
        assert_eq!(data.plans[0].orders, 1);
        assert_eq!(data.summary.converted, 1);
        assert_eq!(data.summary.renewed, 1);
        assert_eq!(data.summary.expiring, 1);
        assert_eq!(data.nodes[0].cost, Some(200));
        assert_eq!(data.nodes[0].bytes, 150);
        assert_eq!(data.channels[0].attempts, 1);
        assert_eq!(data.channels[0].paid, 1);
    }
    // Log rotation must not change the traffic split used on the same historical report.
    sqlx::query("DELETE FROM v2_stat_server")
        .execute(&db)
        .await?;
    let archived = insights::report(
        &db,
        &ReportFilter {
            start: day,
            end: day,
            grain: "day".into(),
        },
        "¥".into(),
    )
    .await?;
    assert_eq!(archived.nodes[0].bytes, 150);
    assert_eq!(insights::traffic_trend(&db, 1).await?[0].upload, 70);
    let registry = NodeRegistry::new();
    assert_eq!(observe(&db, &registry, now, true).await?, 1);
    assert_eq!(observe(&db, &registry, now, true).await?, 0);
    sqlx::query("INSERT INTO v2_server_runtime_state(server_id,last_check_at) VALUES(1,$1)")
        .bind(now.timestamp() + 300)
        .execute(&db)
        .await?;
    assert_eq!(
        observe(&db, &registry, now + Duration::minutes(5), true).await?,
        1
    );
    sqlx::query("UPDATE v2_async_job SET status=3 WHERE id=1")
        .execute(&db)
        .await?;
    let details = monitor(&db, &registry, true, 7, 1).await?;
    assert_eq!(details.incidents.len(), 1);
    assert!(details.incidents[0].closed_at.is_some());
    assert_eq!(details.availability[0].samples, 2);
    assert_eq!(details.availability[0].online, 1);
    assert!(details.failed[0].retryable);
    assert!(retry_task(&db, 1).await?);
    assert!(retry_task(&db, 1).await.is_err());
    let latest = now + Duration::minutes(10);
    sqlx::query("UPDATE v2_server_runtime_state SET last_push_at=$1")
        .bind(latest.timestamp())
        .execute(&db)
        .await?;
    observe(&db, &registry, latest, false).await?;
    let next = latest + Duration::minutes(5);
    sqlx::query("UPDATE v2_server_runtime_state SET last_push_at=$1")
        .bind(next.timestamp())
        .execute(&db)
        .await?;
    sqlx::query("UPDATE v2_server SET u=3000,d=6000")
        .execute(&db)
        .await?;
    observe(&db, &registry, next, false).await?;
    let nodes =
        xboard_core::services::monitoring::live_nodes(&db, &registry, next.timestamp()).await?;
    assert!(nodes[0].averaged);
    assert_eq!((nodes[0].rx, nodes[0].tx), (Some(10.0), Some(20.0)));
    sqlx::query("UPDATE v2_server SET u=0,d=0")
        .execute(&db)
        .await?;
    sqlx::query("UPDATE v2_server_runtime_state SET last_push_at=$1")
        .bind(next.timestamp() + 300)
        .execute(&db)
        .await?;
    observe(&db, &registry, next + Duration::minutes(5), false).await?;
    let nodes =
        xboard_core::services::monitoring::live_nodes(&db, &registry, next.timestamp() + 300)
            .await?;
    assert!(nodes[0].rx.is_none());
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn resource_alerts_use_hysteresis_and_queue_once(db: PgPool) -> anyhow::Result<()> {
    let registry = NodeRegistry::new();
    let now = Utc::now();
    sqlx::raw_sql("INSERT INTO v2_server(type,name,host,port,server_port) VALUES ('test','CPU','localhost','1234',1234);
        INSERT INTO v2_server_runtime_state(server_id) VALUES(1);").execute(&db).await?;
    for (i, (value, transitions)) in [(90_i32, 1), (99, 0), (88, 0), (85, 0), (84, 1)]
        .iter()
        .enumerate()
    {
        let stamp = now + Duration::minutes(i as i64 * 5);
        sqlx::query(
            "UPDATE v2_server_runtime_state SET last_check_at=$1,
            load_status=jsonb_build_object('updated_at',$1::bigint,'cpu',$2::integer)",
        )
        .bind(stamp.timestamp())
        .bind(value)
        .execute(&db)
        .await?;
        assert_eq!(observe(&db, &registry, stamp, true).await?, *transitions);
    }
    let jobs: Vec<sqlx::types::Json<xboard_jobs::queue::AsyncJob>> = sqlx::query_scalar(
        "SELECT payload FROM v2_async_job WHERE queue_name='send_telegram' ORDER BY id",
    )
    .fetch_all(&db)
    .await?;
    assert_eq!(jobs.len(), 2);
    for (i, job) in jobs.into_iter().enumerate() {
        let xboard_jobs::queue::AsyncJob::NodeAlert(alert) = job.0 else {
            panic!("expected node alert");
        };
        assert_eq!(alert.reason, "CPU 过高");
        assert_eq!(alert.recovered, i == 1);
    }
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn admin_open_records_subscription_extension_for_insights_and_kv_is_atomic(
    db: PgPool,
) -> anyhow::Result<()> {
    let now = Utc::now();
    let day = now.date_naive();
    let due_1 = now - Duration::minutes(5);
    let due_2 = now - Duration::minutes(2);

    sqlx::raw_sql(
        r#"
        INSERT INTO v2_plan (name, prices, transfer_enable, renew, sell, show)
        VALUES ('Renewal Plan', '{"monthly": 3000, "reset_traffic": 500}', 200, true, true, true);
        UPDATE v2_ops_epoch SET started_at = now() - interval '5 days';
        "#,
    )
    .execute(&db)
    .await?;

    // Both users start active so they create renewal orders (`order_type = 2`), then expire just
    // before settlement so `v2_subscription_extension.due_at` lands inside `[start, now())`.
    sqlx::query(
        r#"
        INSERT INTO v2_user (email, password, uuid, token, transfer_enable, plan_id, expired_at)
        VALUES
            ('manual@example.test', 'unused', gen_random_uuid(), 'tok-manual', 200, 1, $1),
            ('cron@example.test', 'unused', gen_random_uuid(), 'tok-cron', 200, 1, $2)
        "#,
    )
    .bind(now + Duration::days(2))
    .bind(now + Duration::days(3))
    .execute(&db)
    .await?;

    let order_store = PgOrderStore::new(db.clone());
    let admin_store = PgRedisAdminOpsStore::new(db.clone());
    let policy = AdminOrderOpenPolicy {
        system_reset_method: 0,
        new_order_event_id: 0,
        renew_order_event_id: 0,
        change_order_event_id: 0,
    };

    // 1. User 1 places a renewal order; subscription reaches `due_1`; admin manually marks paid & opens.
    let manual_order = order_store
        .create_order_tx(
            1,
            OrderSaveRequest {
                plan_id: 1,
                period: "month_price".into(),
                coupon_code: None,
            },
            OrderPolicyConfig::default(),
            now,
        )
        .await?;
    assert_eq!(manual_order.order_type, 2);

    // 2. User 2 places a renewal order; subscription reaches `due_2`; `check:order` / `OrderHandle` opens.
    let cron_order = order_store
        .create_order_tx(
            2,
            OrderSaveRequest {
                plan_id: 1,
                period: "month_price".into(),
                coupon_code: None,
            },
            OrderPolicyConfig::default(),
            now,
        )
        .await?;
    assert_eq!(cron_order.order_type, 2);

    sqlx::query("UPDATE v2_user SET expired_at = $1 WHERE id = 1")
        .bind(due_1)
        .execute(&db)
        .await?;
    sqlx::query("UPDATE v2_user SET expired_at = $1 WHERE id = 2")
        .bind(due_2)
        .execute(&db)
        .await?;

    let processing = admin_store
        .mark_order_processing_tx(&manual_order.trade_no, Some("manual-cb-1"), true, now)
        .await?;
    assert!(processing.is_some());
    let opened_1 = admin_store
        .open_order_tx(&manual_order.trade_no, now, policy)
        .await?
        .expect("manual paid order must open");
    assert_eq!(opened_1.0.status, 3);
    assert!(opened_1.1.expired_at.unwrap() > now);

    let processing_2 = admin_store
        .mark_order_processing_tx(&cron_order.trade_no, Some("cron-cb-2"), false, now)
        .await?;
    assert!(processing_2.is_some());
    let opened_2 = admin_store
        .open_order_tx(&cron_order.trade_no, now, policy)
        .await?
        .expect("processing order must open");
    assert_eq!(opened_2.0.status, 3);
    assert!(opened_2.1.expired_at.unwrap() > now);

    // Both admin-opened renewal orders must have recorded `v2_subscription_extension` rows!
    let ext_rows: Vec<(i64, chrono::DateTime<Utc>)> = sqlx::query_as(
        "SELECT user_id, due_at FROM v2_subscription_extension ORDER BY user_id ASC",
    )
    .fetch_all(&db)
    .await?;
    assert_eq!(ext_rows.len(), 2);
    assert_eq!(ext_rows[0].0, 1);
    assert_eq!(ext_rows[1].0, 2);
    assert!((ext_rows[0].1 - due_1).num_seconds().abs() <= 1);
    assert!((ext_rows[1].1 - due_2).num_seconds().abs() <= 1);

    // Insights report must count both renewals in `due` and `renewed` (2/2 = 100%).
    let report = insights::report(
        &db,
        &ReportFilter {
            start: day - Duration::days(1),
            end: day,
            grain: "day".into(),
        },
        "¥".into(),
    )
    .await?;
    assert_eq!(report.summary.due, 2);
    assert_eq!(report.summary.renewed, 2);

    // 3. Verify PostgreSQL atomic rate-limit primitives under concurrent tasks (no lost increments).
    let mut handles = Vec::new();
    for _ in 0..20 {
        let pool = db.clone();
        handles.push(tokio::spawn(async move {
            pg_kv_incr_with_ttl(&pool, "test:atomic:rate:ip", 600).await
        }));
    }
    let mut seen = Vec::new();
    for h in handles {
        seen.push(h.await??);
    }
    seen.sort_unstable();
    assert_eq!(seen, (1..=20).collect::<Vec<i64>>());

    // Verify `pg_kv_set_nx` grants cooldown lock to exactly 1 of 12 concurrent callers.
    let mut nx_handles = Vec::new();
    for _ in 0..12 {
        let pool = db.clone();
        nx_handles.push(tokio::spawn(async move {
            pg_kv_set_nx(&pool, "test:atomic:cooldown:email", "1", 60).await
        }));
    }
    let mut winners = 0usize;
    for h in nx_handles {
        if h.await?? {
            winners += 1;
        }
    }
    assert_eq!(winners, 1);

    Ok(())
}
