//! Membership on real PostgreSQL: rolling tiers, stacked tier discount, renewal traffic bonus,
//! once-per-day random check-in and the leaderboard.
use chrono::{Duration, Utc};
use serde_json::json;
use sqlx::PgPool;
use xboard_core::{
    redis_pool::RuntimeRedisCache,
    services::{
        admin_ops::{AdminOpsStore, AdminOrderOpenPolicy, PgRedisAdminOpsStore},
        membership::{self, BYTES_PER_GB, CheckinPrize, MemberConfig},
        order::{OrderPolicyConfig, OrderSaveRequest, OrderStore, PgOrderStore},
    },
    settings::SettingService,
};

fn renew() -> OrderSaveRequest {
    OrderSaveRequest {
        plan_id: 1,
        period: "month_price".into(),
        coupon_code: None,
    }
}

fn policy(enabled: bool) -> OrderPolicyConfig {
    OrderPolicyConfig {
        membership_enable: enabled,
        ..OrderPolicyConfig::default()
    }
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn tier_discount_and_renewal_bonus_follow_rolling_spend(db: PgPool) -> anyhow::Result<()> {
    let now = Utc::now();
    sqlx::raw_sql(
        r#"
        INSERT INTO v2_plan(name,prices,transfer_enable,renew,sell,show)
        VALUES ('P','{"monthly":10000}',100,true,true,true);
        INSERT INTO v2_user(email,password,uuid,token,transfer_enable,plan_id,expired_at,discount) VALUES
            ('gold@example.test','x',gen_random_uuid(),'gold',100,1,now()+interval '3 days',10),
            ('lapsed@example.test','x',gen_random_uuid(),'lapsed',100,1,now()+interval '3 days',NULL);
        -- Gold: 300.00 paid 10 days ago. Lapsed: 900.00 paid 400 days ago (outside the window).
        INSERT INTO v2_order(user_id,plan_id,type,period,trade_no,total_amount,balance_amount,status,paid_at) VALUES
            (1,1,1,'month_price','old-gold',25000,5000,3,now()-interval '10 days'),
            (2,1,1,'month_price','old-lapsed',90000,0,3,now()-interval '400 days');
        "#,
    )
    .execute(&db)
    .await?;

    let store = PgOrderStore::new(db.clone());

    // Disabled: no tier effect at all.
    let off = store.preview_order(1, renew(), policy(false), now).await?;
    assert_eq!((off.tier_discount, off.renewal_bonus_gb), (0, 0));
    assert_eq!(off.total_amount, 9_000);

    // Gold (5%, +30 GB) stacks on the 10% personal discount: 10000 -> 9000 -> 8550.
    let quote = store.preview_order(1, renew(), policy(true), now).await?;
    assert_eq!(quote.order_type, 2);
    assert_eq!(quote.member_discount, 1_000);
    assert_eq!(quote.tier_discount, 450);
    assert_eq!(quote.discount_amount, Some(1_450));
    assert_eq!(quote.total_amount, 8_550);
    assert_eq!(quote.renewal_bonus_gb, 30);
    assert!(quote.tier_name.as_deref().is_some_and(|n| n.contains("黄金")));

    // Rolling window: the 400-day-old order no longer counts, so the entry tier applies.
    let lapsed = store.preview_order(2, renew(), policy(true), now).await?;
    assert_eq!((lapsed.tier_discount, lapsed.renewal_bonus_gb), (0, 0));
    assert_eq!(lapsed.total_amount, 10_000);

    // Checkout snapshots the tier; later tier edits must not change it.
    let order = store.create_order_tx(1, renew(), policy(true), now).await?;
    assert_eq!(order.total_amount, 8_550);
    sqlx::query("UPDATE v2_member_tier SET renewal_bonus_gb = 999, discount_pct = 50")
        .execute(&db)
        .await?;
    let snap: (Option<i64>, Option<i64>, Option<i32>) = sqlx::query_as(
        "SELECT member_tier_id, tier_discount_amount, renewal_bonus_gb FROM v2_order WHERE id=$1",
    )
    .bind(order.id)
    .fetch_one(&db)
    .await?;
    assert!(snap.0.is_some());
    assert_eq!((snap.1, snap.2), (Some(450), Some(30)));

    // Opening the renewal adds the snapshotted bonus exactly once.
    let admin = PgRedisAdminOpsStore::new(db.clone());
    let open_policy = AdminOrderOpenPolicy {
        system_reset_method: 0,
        new_order_event_id: 0,
        renew_order_event_id: 0,
        change_order_event_id: 0,
    };
    admin
        .mark_order_processing_tx(&order.trade_no, None, true, now)
        .await?;
    let (_, user, _) = admin
        .open_order_tx(&order.trade_no, now, open_policy)
        .await?
        .expect("renewal opens");
    let plan_bytes = 100 * BYTES_PER_GB;
    assert_eq!(user.transfer_enable, plan_bytes + 30 * BYTES_PER_GB);
    assert!(admin.open_order_tx(&order.trade_no, now, open_policy).await?.is_none());
    let rewards: Vec<(i32, String)> =
        sqlx::query_as("SELECT bonus_gb, tier_name FROM v2_member_reward")
            .fetch_all(&db)
            .await?;
    assert_eq!(rewards.len(), 1);
    assert_eq!(rewards[0].0, 30);
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn checkin_is_once_per_day_and_feeds_the_leaderboard(db: PgPool) -> anyhow::Result<()> {
    sqlx::raw_sql(
        "INSERT INTO v2_user(email,password,uuid,token) VALUES
            ('alice@example.test','x',gen_random_uuid(),'a'),
            ('bob@example.test','x',gen_random_uuid(),'b');",
    )
    .execute(&db)
    .await?;
    let settings = SettingService::new(db.clone(), RuntimeRedisCache::new(None));
    let now = Utc::now();

    // Disabled by default.
    assert!(membership::checkin(&db, &settings, 1, "wheel", now).await.is_err());

    // Two prizes; assertions accept whichever one the server draws.
    let mut cfg = membership::load_config(&db, &settings).await?;
    cfg.enabled = true;
    cfg.prizes = vec![
        CheckinPrize { label: "七".into(), points: 7, weight: 1 },
        CheckinPrize { label: "零".into(), points: 0, weight: 1 },
    ];
    let saved = membership::save_config(&db, &settings, cfg).await?;
    assert!(saved.enabled);
    assert!(membership::save_config(
        &db,
        &settings,
        MemberConfig { tiers: vec![], ..saved },
    )
    .await
    .is_err());

    let first = membership::checkin(&db, &settings, 1, "wheel", now).await?;
    assert!(first.points == 7 || first.points == 0);
    assert_eq!(first.streak, 1);
    assert!(membership::checkin(&db, &settings, 1, "scratch", now).await.is_err());
    assert!(membership::checkin(&db, &settings, 1, "dice", now + Duration::days(1)).await.is_err());

    // Next day continues the streak; skipping a day resets it.
    let second = membership::checkin(&db, &settings, 1, "scratch", now + Duration::days(1)).await?;
    assert_eq!(second.streak, 2);
    assert_eq!(second.total_points, i64::from(first.points + second.points));
    let third = membership::checkin(&db, &settings, 1, "wheel", now + Duration::days(3)).await?;
    assert_eq!((third.streak, third.best_streak), (1, 2));

    // Bob gets a fixed lead to make ranking deterministic.
    sqlx::query("INSERT INTO v2_member_point(user_id,points) VALUES (2, 10000)")
        .execute(&db)
        .await?;
    settings.set(membership::SETTING_PRIZES, json!([{"label":"x","points":5,"weight":1},{"label":"y","points":5,"weight":1}])).await?;
    let board = membership::leaderboard(&db, Some(1), now, 20).await?;
    assert_eq!(board.entries[0].name, "bo***");
    assert_eq!(board.entries[0].rank, 1);
    let alice_points = third.total_points;
    if alice_points > 0 {
        assert_eq!(board.my_rank, Some(2));
        assert!(board.entries.iter().any(|e| e.is_me));
    }

    let overview = membership::overview(&db, &settings, 1, now + Duration::days(3)).await?;
    assert!(overview.enabled && overview.checked_in_today);
    assert_eq!(overview.total_checkins, 3);
    assert_eq!(overview.prizes.len(), 2);
    assert!(overview.tier.is_some());
    Ok(())
}
