//! Real PostgreSQL regression tests. No payment providers, queue workers or remote services.
use chrono::{DateTime, Duration, Utc};
use sqlx::PgPool;
use xboard_core::{
    models::Order,
    redis_pool::RuntimeRedisCache,
    services::{
        admin::{dto::MachineHistoryQuery, pg_store::PgRedisAdminStore, store::AdminStore},
        admin_ops::{
            AdminOpsService, AdminOpsStore, AdminOrderAssignRequest, AdminOrderOpenPolicy,
            PgRedisAdminOpsStore,
        },
        device::DeviceStateService,
        mail::MailService,
        monitoring::{NodeLocationUpdate, NodePosition, live_nodes, set_node_location},
        node_registry::NodeRegistry,
        order::{OrderPolicyConfig, OrderSaveRequest, OrderStore, PaidOutcome, PgOrderStore},
        server::{MachineStatusReport, ServerNodeService},
        traffic_reset_admin::TrafficResetService,
    },
    settings::SettingService,
};
use xboard_jobs::alerts::observe;

fn purchase(id: i64) -> OrderSaveRequest {
    OrderSaveRequest {
        plan_id: id,
        period: "month_price".into(),
        coupon_code: None,
    }
}

async fn subscriber(db: &PgPool) -> anyhow::Result<PgOrderStore> {
    sqlx::raw_sql(r#"
        INSERT INTO v2_plan(name,prices,transfer_enable,renew,sell,show,speed_limit,device_limit) VALUES
        ('A','{"monthly":2000,"reset_traffic":200}',100,true,true,true,10,1),
        ('B','{"monthly":5000,"reset_traffic":500}',200,true,true,true,100,5);
        INSERT INTO v2_user(email,password,uuid,token,transfer_enable,plan_id,expired_at,speed_limit,device_limit,u,next_reset_at)
        VALUES ('a@example.test','unused',gen_random_uuid(),'a',100,1,now()+interval '29 days',10,1,100,now()+interval '20 days');
    "#).execute(db).await?;
    Ok(PgOrderStore::new(db.clone()))
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn second_payment_during_processing_is_reconciled_once(db: PgPool) -> anyhow::Result<()> {
    let store = subscriber(&db).await?;
    let now = Utc::now();
    // Hold the plan lock so gateway A commits its payment but cannot yet activate it.
    sqlx::raw_sql(r#"
        INSERT INTO v2_payment(uuid,payment,name) VALUES('one','method','A'),('two','other','B');
        INSERT INTO v2_order(user_id,plan_id,type,period,trade_no,total_amount,status,paid_at,payment_id,callback_no)
        VALUES(1,2,3,'month_price','two-checkouts',5000,0,NULL,1,NULL);
        INSERT INTO v2_order_payment_attempt(order_id,trade_no,payment_id,payment_method,payment_uuid,total_amount,payable_amount)
        SELECT id,trade_no,2,'other','two',5000,5000 FROM v2_order;
    "#).execute(&db).await?;
    let settle = |pid, cb: &str| {
        store.mark_paid_and_open_tx(
            "two-checkouts".into(),
            cb.into(),
            Some(5000),
            Some(pid),
            OrderPolicyConfig::default(),
            now,
        )
    };
    let mut gate = db.begin().await?;
    sqlx::query("SELECT id FROM v2_plan WHERE id=2 FOR UPDATE")
        .execute(&mut *gate)
        .await?;
    let race = async {
        while sqlx::query_scalar::<_, i16>("SELECT status FROM v2_order")
            .fetch_one(&db)
            .await?
            != Order::STATUS_PROCESSING
        {
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        let second = settle(2, "second").await?;
        assert!(matches!(second, PaidOutcome::LatePaymentRecorded { .. }));
        let state: (i16, i64, String, i64) = sqlx::query_as(
            "SELECT status,payment_id,callback_no,(SELECT count(*) FROM v2_payment_reconciliation) FROM v2_order"
        ).fetch_one(&db).await?;
        assert_eq!(state, (Order::STATUS_PROCESSING, 1, "first".into(), 1));
        gate.commit().await?;
        Ok::<_, anyhow::Error>(second)
    };
    let (first, second) = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        tokio::join!(settle(1, "first"), race)
    })
    .await?;
    assert!(matches!(first?, PaidOutcome::Opened { .. }));
    assert_eq!(settle(2, "second").await?, second?);
    assert!(matches!(
        settle(1, "first").await?,
        PaidOutcome::AlreadyProcessed { .. }
    ));
    let rows: Vec<(i64, String, i64)> =
        sqlx::query_as("SELECT payment_id,callback_no,paid_amount FROM v2_payment_reconciliation")
            .fetch_all(&db)
            .await?;
    assert_eq!(rows, vec![(2, "second".into(), 5000)]);
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn expired_plan_is_not_a_capacity_reservation(db: PgPool) -> anyhow::Result<()> {
    let store = subscriber(&db).await?;
    let now = Utc::now();
    let config = OrderPolicyConfig::default();
    sqlx::raw_sql(
        "UPDATE v2_plan SET capacity_limit=1 WHERE id=1;
        INSERT INTO v2_user(email,password,uuid,token,transfer_enable,plan_id,expired_at)
        VALUES ('b@example.test','unused',gen_random_uuid(),'b',100,1,now()-interval '1 day')",
    )
    .execute(&db)
    .await?;
    assert!(
        store
            .preview_order(2, purchase(1), config.clone(), now)
            .await
            .is_err()
    );
    assert!(
        store
            .create_order_tx(2, purchase(1), config.clone(), now)
            .await
            .is_err()
    );
    assert_eq!(
        store
            .preview_order(1, purchase(1), config.clone(), now)
            .await?
            .order_type,
        Order::TYPE_RENEWAL
    );
    // A pre-existing or manually assigned new order must also be checked at activation.
    sqlx::query(
        "INSERT INTO v2_order(user_id,plan_id,type,period,trade_no,total_amount,status,paid_at)
        VALUES (2,1,1,'month_price','previous',2000,1,now())",
    )
    .execute(&db)
    .await?;
    assert!(
        store
            .open_processing_order_tx(1, config, now)
            .await
            .is_err()
    );
    let active: i64 =
        sqlx::query_scalar("SELECT count(*) FROM v2_user WHERE plan_id=1 AND expired_at>now()")
            .fetch_one(&db)
            .await?;
    assert_eq!(active, 1);
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn upgrade_discounts_only_current_contiguous_periods(db: PgPool) -> anyhow::Result<()> {
    let store = subscriber(&db).await?;
    let now: DateTime<Utc> = "2026-03-01T00:00:00Z".parse()?;
    sqlx::raw_sql("UPDATE v2_user SET expired_at='2026-03-28 00:00:00+00', u=0;
        INSERT INTO v2_order(user_id,plan_id,type,period,trade_no,total_amount,status,paid_at,created_at) VALUES
        (1,1,1,'month_price','old',2000,3,'2025-10-01 00:00:00+00','2025-10-01 00:00:00+00'),
        (1,1,1,'month_price','new',2000,3,'2026-01-31 00:00:00+00','2026-01-30 00:00:00+00'),
        (1,1,2,'month_price','early',2000,3,'2026-02-10 00:00:00+00','2026-02-10 00:00:00+00')").execute(&db).await?;
    let config = OrderPolicyConfig::default();
    let quote = store
        .preview_order(1, purchase(2), config.clone(), now)
        .await?;
    // Jan 31 -> Feb 28 -> Mar 28. 27 of the 56 days remain.
    assert_eq!(quote.surplus_amount, Some(4000 * 27 / 56));
    let order = store
        .create_order_tx(1, purchase(2), config.clone(), now)
        .await?;
    assert_eq!(order.total_amount, quote.total_amount);
    assert_eq!(order.surplus_order_ids.as_deref().unwrap(), &[2, 3]);
    store
        .mark_paid_and_open_tx(
            order.trade_no,
            "paid".into(),
            Some(order.total_amount),
            None,
            config,
            now,
        )
        .await?;
    let statuses: Vec<i16> = sqlx::query_scalar("SELECT status FROM v2_order ORDER BY id")
        .fetch_all(&db)
        .await?;
    assert_eq!(statuses, vec![3, 4, 4, 3]);
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn reset_pack_checks_both_assignment_and_locked_entitlement(
    db: PgPool,
) -> anyhow::Result<()> {
    subscriber(&db).await?;
    let redis = RuntimeRedisCache::new(None);
    let settings = SettingService::new(db.clone(), redis.clone());
    let admin = AdminOpsService::from_pg_redis(
        db.clone(),
        redis.clone(),
        settings.clone(),
        MailService::from_pg_redis(db.clone(), redis.clone(), settings.clone()),
        TrafficResetService::from_pg_redis(db.clone(), redis, settings),
    );
    let assign = |plan_id| AdminOrderAssignRequest {
        email: "a@example.test".into(),
        plan_id,
        period: "reset_price".into(),
        total_amount: 200,
    };
    assert!(admin.assign_order(&assign(2)).await.is_err());
    let trade = admin.assign_order(&assign(1)).await?;
    let store = PgRedisAdminOpsStore::new(db.clone());
    let policy = AdminOrderOpenPolicy {
        system_reset_method: 0,
        new_order_event_id: 0,
        renew_order_event_id: 0,
        change_order_event_id: 0,
    };
    let now = Utc::now();
    store
        .mark_order_processing_tx(&trade, None, true, now)
        .await?;
    sqlx::query("UPDATE v2_user SET plan_id=2,speed_limit=100,device_limit=5")
        .execute(&db)
        .await?;
    assert!(store.open_order_tx(&trade, now, policy).await.is_err());
    let state:(i64,i64,i64,i64,bool)=sqlx::query_as("SELECT plan_id,speed_limit::bigint,device_limit::bigint,u,next_reset_at IS NULL FROM v2_user").fetch_one(&db).await?;
    assert_eq!(state, (2, 100, 5, 100, false));
    sqlx::query("UPDATE v2_user SET plan_id=1,expired_at=$1")
        .bind(now)
        .execute(&db)
        .await?;
    assert!(store.open_order_tx(&trade, now, policy).await.is_err());
    sqlx::query("UPDATE v2_user SET expired_at=now()+interval '2 days'")
        .execute(&db)
        .await?;
    assert!(store.open_order_tx(&trade, now, policy).await?.is_some());
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT u FROM v2_user")
            .fetch_one(&db)
            .await?,
        0
    );
    Ok(())
}

async fn machine(db: &PgPool, registry: NodeRegistry) -> anyhow::Result<ServerNodeService> {
    sqlx::raw_sql(
        "INSERT INTO v2_server_machine(name,token) VALUES ('host','test');
        INSERT INTO v2_server(type,name,host,port,server_port,machine_id,created_at)
        VALUES ('test','ws','localhost','1234',1234,1,now()-interval '2 days')",
    )
    .execute(db)
    .await?;
    let redis = RuntimeRedisCache::new(None);
    Ok(ServerNodeService::from_pg_redis(
        db.clone(),
        redis.clone(),
        SettingService::new(db.clone(), redis.clone()),
        DeviceStateService::from_pg_redis(db.clone(), redis),
        registry,
    ))
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn globe_locations_follow_the_node_and_require_an_explicit_clear(
    db: PgPool,
) -> anyhow::Result<()> {
    let registry = NodeRegistry::new();
    let _service = machine(&db, registry.clone()).await?;
    let save = |latitude, longitude| NodeLocationUpdate {
        server_id: 1,
        clear: false,
        position: Some(NodePosition {
            label: "  测试位置  ".into(),
            latitude,
            longitude,
        }),
    };
    let nodes = || live_nodes(&db, &registry, Utc::now().timestamp());
    assert!(nodes().await?[0].location.is_none());
    set_node_location(&db, save(0., 0.)).await?;
    set_node_location(&db, save(-33.86, 151.21)).await?;
    for (lat, lon) in [(91., 0.), (0., -181.), (f64::NAN, 3.)] {
        assert!(set_node_location(&db, save(lat, lon)).await.is_err());
    }
    let mut update = save(0., 0.);
    update.position = None;
    assert!(set_node_location(&db, update).await.is_err());
    let live = nodes().await?;
    let point = live[0].location.as_ref().unwrap();
    assert_eq!(point.label, "测试位置");
    assert_eq!((point.latitude, point.longitude), (-33.86, 151.21));
    set_node_location(
        &db,
        NodeLocationUpdate {
            server_id: 1,
            clear: true,
            position: None,
        },
    )
    .await?;
    assert!(nodes().await?[0].location.is_none());
    set_node_location(&db, save(90., 180.)).await?;
    sqlx::query("DELETE FROM v2_server WHERE id=1")
        .execute(&db)
        .await?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM v2_node_map_location")
        .fetch_one(&db)
        .await?;
    assert_eq!(count, 0);
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn disconnected_node_cannot_refresh_itself_from_a_legacy_lease(
    db: PgPool,
) -> anyhow::Result<()> {
    let registry = NodeRegistry::new();
    let svc = machine(&db, registry.clone()).await?;
    let now = Utc::now();
    sqlx::query("INSERT INTO v2_server_runtime_state(server_id,last_check_at,ws_alive_until) VALUES(1,$1,now()+interval '23 hours')")
        .bind(now.timestamp()-3600).execute(&db).await?;
    let stale = live_nodes(&db, &registry, now.timestamp()).await?;
    assert!(!stale[0].online);
    assert_eq!(stale[0].issue.as_deref(), Some("心跳中断"));
    svc.store()
        .set_cache_json("node_ws_alive:1", &serde_json::json!(true), 165)
        .await?;
    let fresh = live_nodes(&db, &registry, now.timestamp()).await?;
    let seen = fresh[0].last_seen.unwrap();
    assert!(fresh[0].online && seen.abs_diff(now.timestamp()) < 10);
    assert!(!live_nodes(&db, &registry, seen + 301).await?[0].online);
    for delay in [1800, 2100] {
        observe(
            &db,
            &registry,
            DateTime::from_timestamp(seen + delay, 0).unwrap(),
        )
        .await?;
    }
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM v2_node_incident WHERE closed_at IS NULL"
        )
        .fetch_one(&db)
        .await?,
        1
    );
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn reported_cpu_and_history_use_the_same_percent(db: PgPool) -> anyhow::Result<()> {
    let registry = NodeRegistry::new();
    let svc = machine(&db, registry.clone()).await?;
    let history = PgRedisAdminStore::new(db.clone(), RuntimeRedisCache::new(None));
    let query = MachineHistoryQuery {
        machine_id: 1,
        limit: None,
        range_hours: None,
    };
    for cpu in [0., 0.5, 1., 42.5, 100.] {
        svc.report_machine_status(
            1,
            "test",
            &MachineStatusReport {
                cpu,
                ..Default::default()
            },
        )
        .await?;
        let stored: i32 = sqlx::query_scalar(
            "SELECT cpu_bps FROM v2_server_machine_load_history ORDER BY id DESC LIMIT 1",
        )
        .fetch_one(&db)
        .await?;
        let node = &live_nodes(&db, &registry, Utc::now().timestamp()).await?[0];
        assert_eq!(node.cpu, Some(cpu));
        assert_eq!(f64::from(stored) / 100., cpu);
        assert_eq!(
            history
                .list_machine_history(&query)
                .await?
                .last()
                .unwrap()
                .cpu,
            cpu
        );
    }
    // Same raw value as a new 50% sample, but written by the legacy percentage reporter.
    sqlx::query("INSERT INTO v2_server_machine_load_history(machine_id,cpu_bps,cpu_units_per_percent,recorded_at)
        VALUES(1,5000,10000,now()-interval '1 day')").execute(&db).await?;
    assert_eq!(history.list_machine_history(&query).await?[0].cpu, 0.5);
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn paid_reset_after_plan_change_goes_to_reconciliation(db: PgPool) -> anyhow::Result<()> {
    let store = subscriber(&db).await?;
    let now = Utc::now();
    sqlx::raw_sql(
        "UPDATE v2_user SET balance=50;
        INSERT INTO v2_payment(uuid,payment,name) VALUES('one','method','A');",
    )
    .execute(&db)
    .await?;
    let order = store
        .create_order_tx(
            1,
            OrderSaveRequest {
                period: "reset_price".into(),
                ..purchase(1)
            },
            OrderPolicyConfig::default(),
            now,
        )
        .await?;
    assert_eq!(order.total_amount, 150);
    sqlx::raw_sql("UPDATE v2_order SET payment_id=1; UPDATE v2_user SET plan_id=2")
        .execute(&db)
        .await?;
    let settle = || {
        store.mark_paid_and_open_tx(
            order.trade_no.clone(),
            "stale".into(),
            Some(150),
            Some(1),
            OrderPolicyConfig::default(),
            now,
        )
    };
    let first = settle().await?;
    assert!(
        matches!(&first,PaidOutcome::LatePaymentRecorded{reason,..} if reason=="reset_subscription_changed")
    );
    assert_eq!(settle().await?, first);
    let state: (i64, i64, i64, i16, i64) = sqlx::query_as(
        "SELECT u.plan_id,u.balance,u.u,o.status,(SELECT count(*) FROM v2_payment_reconciliation)
        FROM v2_user u JOIN v2_order o ON o.user_id=u.id",
    )
    .fetch_one(&db)
    .await?;
    assert_eq!(state, (2, 50, 100, Order::STATUS_CANCELLED, 1));
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn upgrade_uses_actual_renewal_start_even_when_paid_in_advance(
    db: PgPool,
) -> anyhow::Result<()> {
    let store = subscriber(&db).await?;
    let now: DateTime<Utc> = "2026-01-01T00:00:00Z".parse()?;
    let expiry = now + Duration::days(10);
    sqlx::query("UPDATE v2_user SET expired_at=$1,u=0")
        .bind(expiry)
        .execute(&db)
        .await?;
    let policy = OrderPolicyConfig::default();
    let order = store
        .create_order_tx(1, purchase(1), policy.clone(), now)
        .await?;
    store
        .mark_paid_and_open_tx(
            order.trade_no,
            "advance".into(),
            Some(2000),
            None,
            policy.clone(),
            now,
        )
        .await?;
    let start: DateTime<Utc> = sqlx::query_scalar("SELECT period_started_at FROM v2_order")
        .fetch_one(&db)
        .await?;
    assert_eq!(start, expiry);
    let quote = store
        .preview_order(1, purchase(2), policy, now + Duration::days(5))
        .await?;
    assert_eq!(quote.surplus_amount, Some(2000));
    Ok(())
}
