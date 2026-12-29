//! Real scheduler observations and admin decisions share one isolated database per test.
use chrono::{DateTime, Duration, Utc};
use sqlx::PgPool;
use xboard_core::services::{
    monitoring::dispatch::{self, DispatchDecision, DispatchOverview},
    node_registry::NodeRegistry,
};
use xboard_jobs::alerts::observe;

struct Fleet {
    db: PgPool,
    registry: NodeRegistry,
    start: DateTime<Utc>,
}

impl Fleet {
    async fn new(db: PgPool) -> anyhow::Result<Self> {
        sqlx::raw_sql(
            r#"
            INSERT INTO v2_server_group(name) VALUES ('East'),('West');
            INSERT INTO v2_server(type,name,host,port,server_port,show,group_ids,created_at)
            VALUES ('test','primary','localhost','1',1,true,'[1]',now()-interval '1 day'),
                   ('test','backup','localhost','2',2,true,'["1"]',now()-interval '1 day');
            INSERT INTO v2_server_runtime_state(server_id) SELECT id FROM v2_server;
            "#,
        )
        .execute(&db)
        .await?;
        Ok(Self {
            db,
            registry: NodeRegistry::new(),
            start: Utc::now(),
        })
    }

    fn time(&self, slot: i64) -> DateTime<Utc> {
        self.start + Duration::minutes(slot * 5)
    }

    async fn report(&self) -> anyhow::Result<DispatchOverview> {
        Ok(dispatch::overview(&self.db).await?)
    }

    async fn configure(&self, mode: &str, minimum: i32) -> anyhow::Result<()> {
        let mut policy = self.report().await?.policy;
        policy.mode = mode.into();
        policy.fail_checks = 2;
        policy.recover_checks = 2;
        policy.min_available = minimum;
        assert!(dispatch::set_policy(&self.db, 17, policy).await?);
        Ok(())
    }

    // Keep all alternatives online. None sends a heartbeat without recycling the CPU sample.
    async fn record(&self, slot: i64, cpu: Option<i32>) -> anyhow::Result<()> {
        sqlx::query(
            "UPDATE v2_server_runtime_state SET last_check_at=$1,
             load_status=CASE WHEN server_id=1 AND $2::int IS NOT NULL
               THEN jsonb_build_object('updated_at',$1::bigint,'cpu',$2::int)
               ELSE load_status END",
        )
        .bind(self.time(slot).timestamp())
        .bind(cpu)
        .execute(&self.db)
        .await?;
        Ok(())
    }

    async fn scan(&self, slot: i64) -> anyhow::Result<DispatchOverview> {
        observe(&self.db, &self.registry, self.time(slot)).await?;
        self.report().await
    }

    async fn sample(&self, slot: i64, cpu: i32) -> anyhow::Result<DispatchOverview> {
        self.record(slot, Some(cpu)).await?;
        self.scan(slot).await
    }

    async fn decide(&self, slot: i64, id: i64, decision: &str, actor: i64) -> anyhow::Result<bool> {
        Ok(dispatch::decide(
            &self.db,
            &self.registry,
            actor,
            DispatchDecision {
                id,
                decision: decision.into(),
            },
            self.time(slot),
        )
        .await?)
    }
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn auto_requires_consecutive_slots_and_distinct_samples(db: PgPool) -> anyhow::Result<()> {
    let f = Fleet::new(db).await?;
    assert_eq!(f.report().await?.policy.mode, "notify");
    f.sample(0, 95).await?;
    let notify = f.sample(1, 95).await?;
    assert!(notify.pending.is_empty() && notify.paused.is_empty());

    f.configure("auto", 1).await?;
    assert!(f.sample(2, 95).await?.paused.is_empty());
    assert!(f.scan(2).await?.paused.is_empty());
    // The same high CPU sample is still fresh at the next check.
    f.record(3, None).await?;
    assert!(f.scan(3).await?.paused.is_empty());
    assert!(f.sample(5, 91).await?.paused.is_empty()); // one missed slot
    let paused = f.sample(6, 96).await?;
    assert_eq!(paused.paused.len(), 1);
    assert_eq!(paused.paused[0].server_id, 1);
    assert_eq!(f.scan(6).await?.paused[0].id, paused.paused[0].id);

    assert_eq!(f.sample(7, 85).await?.paused.len(), 1);
    assert_eq!(f.sample(8, 84).await?.paused.len(), 1);
    f.record(9, None).await?;
    assert_eq!(f.scan(9).await?.paused.len(), 1);
    f.sample(10, 81).await?;
    let recovered = f.sample(11, 80).await?;
    assert!(recovered.paused.is_empty());
    for action in ["pause", "resume"] {
        assert_eq!(
            recovered
                .history
                .iter()
                .filter(|a| a.action == action && a.status == "applied" && a.actor_id.is_none())
                .count(),
            1
        );
    }
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn heartbeat_recovery_needs_new_evidence_and_never_overwrites_admin_flags(
    db: PgPool,
) -> anyhow::Result<()> {
    let f = Fleet::new(db).await?;
    f.configure("auto", 1).await?;
    for slot in [0, 1] {
        f.record(slot, None).await?;
        sqlx::query("UPDATE v2_server_runtime_state SET last_check_at=NULL WHERE server_id=1")
            .execute(&f.db)
            .await?;
        f.scan(slot).await?;
    }
    assert_eq!(f.report().await?.paused.len(), 1);
    f.record(2, None).await?;
    assert_eq!(f.scan(2).await?.paused.len(), 1);
    // Heartbeat is exactly five minutes old, still online but not a new observation.
    assert_eq!(f.scan(3).await?.paused.len(), 1);
    for slot in [4, 5] {
        f.record(slot, None).await?;
        f.scan(slot).await?;
    }
    assert!(f.report().await?.paused.is_empty());

    f.sample(6, 94).await?;
    assert_eq!(f.sample(7, 94).await?.paused.len(), 1);
    sqlx::query("UPDATE v2_server SET show=false,enabled=false WHERE id=1")
        .execute(&f.db)
        .await?;
    f.sample(8, 10).await?;
    f.sample(9, 10).await?;
    let flags: (bool, bool) = sqlx::query_as("SELECT show,enabled FROM v2_server WHERE id=1")
        .fetch_one(&f.db)
        .await?;
    assert_eq!(flags, (false, false));
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn every_group_needs_distinct_healthy_distributable_alternatives(
    db: PgPool,
) -> anyhow::Result<()> {
    let f = Fleet::new(db).await?;
    sqlx::raw_sql(
        r#"
        UPDATE v2_server SET group_ids='[1,2.0]' WHERE id=1;
        INSERT INTO v2_server(type,name,host,port,server_port,show,group_ids) VALUES
          ('test','east B','localhost','3',3,true,'[1]'),
          ('test','west A','localhost','4',4,true,'[2]'),
          ('test','alias of west A','localhost','5',5,true,'["2"]'),
          ('test','hidden','localhost','6',6,false,'[2]'),
          ('test','disabled','localhost','7',7,true,'[2]'),
          ('test','exhausted','localhost','8',8,true,'[2]'),
          ('test','offline','localhost','9',9,true,'[2]');
        UPDATE v2_server SET parent_id=4 WHERE id=5;
        UPDATE v2_server SET enabled=false WHERE id=7;
        UPDATE v2_server SET transfer_enable=100,u=55,d=45 WHERE id=8;
        UPDATE v2_server SET created_at=now()-interval '1 day' WHERE id=9;
        INSERT INTO v2_server_runtime_state(server_id) SELECT id FROM v2_server WHERE id BETWEEN 3 AND 8;
        "#,
    ).execute(&f.db).await?;
    f.configure("auto", 2).await?;
    f.sample(0, 93).await?;
    let guarded = f.sample(1, 93).await?;
    assert!(guarded.paused.is_empty());
    assert!(guarded.blocked.iter().any(|b| b.server_id == 1));
    sqlx::query("UPDATE v2_server SET show=true WHERE id=6")
        .execute(&f.db)
        .await?;
    f.sample(2, 93).await?;
    let ready = f.sample(3, 93).await?;
    assert!(ready.paused.iter().any(|p| p.server_id == 1));
    assert!(!ready.blocked.iter().any(|b| b.server_id == 1));
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn approval_is_atomic_in_both_directions_and_revalidates_health(
    db: PgPool,
) -> anyhow::Result<()> {
    let f = Fleet::new(db).await?;
    f.configure("approval", 1).await?;
    f.sample(0, 95).await?;
    let request = f.sample(1, 95).await?;
    assert!(request.paused.is_empty());
    assert_eq!(request.pending.len(), 1);
    assert_eq!(request.pending[0].action, "pause");
    let id = request.pending[0].id;
    let (a, b) = tokio::join!(
        f.decide(1, id, "approve", 77),
        f.decide(1, id, "approve", 88)
    );
    assert_ne!(matches!(a, Ok(true)), matches!(b, Ok(true)));
    let paused = f.report().await?;
    assert_eq!(paused.paused.len(), 1);
    assert!(paused.pending.is_empty());
    assert!(
        paused
            .history
            .iter()
            .any(|a| a.id == id && a.status == "applied" && matches!(a.actor_id, Some(77 | 88)))
    );

    f.sample(2, 20).await?;
    let resume = f.sample(3, 20).await?;
    assert_eq!(resume.paused.len(), 1);
    assert_eq!(resume.pending.len(), 1);
    assert_eq!(resume.pending[0].action, "resume");
    // The node fails again between rendering the approval form and submitting it.
    f.record(4, Some(95)).await?;
    assert!(!matches!(
        f.decide(4, resume.pending[0].id, "approve", 99).await,
        Ok(true)
    ));
    assert_eq!(f.scan(4).await?.paused.len(), 1);
    f.sample(5, 12).await?;
    let again = f.sample(6, 14).await?;
    assert_ne!(again.pending[0].id, resume.pending[0].id);
    assert!(f.decide(6, again.pending[0].id, "approve", 99).await?);
    assert!(f.report().await?.paused.is_empty());
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn recovery_awaiting_approval_is_not_a_backup(db: PgPool) -> anyhow::Result<()> {
    let f = Fleet::new(db).await?;
    f.configure("approval", 1).await?;
    f.sample(0, 95).await?;
    let id = f.sample(1, 95).await?.pending[0].id;
    assert!(f.decide(1, id, "approve", 77).await?);
    f.sample(2, 30).await?;
    let resume = f.sample(3, 30).await?.pending[0].id;
    for slot in [4, 5] {
        f.record(slot, Some(30)).await?;
        sqlx::query("UPDATE v2_server_runtime_state SET last_check_at=NULL WHERE server_id=2")
            .execute(&f.db)
            .await?;
        f.scan(slot).await?;
    }
    let guarded = f.report().await?;
    assert_eq!(guarded.paused.len(), 1);
    assert_eq!(guarded.paused[0].server_id, 1);
    assert!(guarded.blocked.iter().any(|b| b.server_id == 2));
    assert!(guarded.pending.iter().all(|a| a.server_id != Some(2)));
    // Switching to notifications cancels outstanding decisions, but is not a manual release.
    f.configure("notify", 1).await?;
    assert_eq!(f.report().await?.paused.len(), 1);
    assert!(!matches!(
        f.decide(5, resume, "approve", 99).await,
        Ok(true)
    ));
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn rejected_or_manually_released_incidents_do_not_requeue(db: PgPool) -> anyhow::Result<()> {
    let f = Fleet::new(db).await?;
    f.configure("approval", 1).await?;
    f.sample(0, 91).await?;
    let id = f.sample(1, 91).await?.pending[0].id;
    assert!(f.decide(1, id, "reject", 17).await?);
    let rejected = f.sample(2, 91).await?;
    assert!(rejected.pending.is_empty() && rejected.paused.is_empty());
    assert!(
        rejected
            .history
            .iter()
            .any(|a| a.id == id && a.status == "rejected" && a.actor_id == Some(17))
    );
    f.sample(3, 20).await?;
    f.sample(4, 20).await?;
    f.sample(5, 98).await?;
    let retry = f.sample(6, 98).await?.pending[0].id;
    assert_ne!(retry, id);
    assert!(f.decide(6, retry, "approve", 17).await?);
    let pause = f.report().await?.paused[0].id;
    assert!(f.decide(6, pause, "release", 18).await?);
    assert!(!matches!(f.decide(6, pause, "release", 19).await, Ok(true)));
    sqlx::query("UPDATE v2_server SET sort=3,config_version=config_version+1 WHERE id=1")
        .execute(&f.db)
        .await?;
    f.sample(7, 98).await?;
    let released = f.sample(8, 98).await?;
    assert!(released.pending.is_empty() && released.paused.is_empty());
    assert!(
        released
            .history
            .iter()
            .any(|a| a.action == "resume" && a.actor_id == Some(18))
    );
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn a_child_cannot_replace_a_failed_node_until_its_parent_recovers(
    db: PgPool,
) -> anyhow::Result<()> {
    let f = Fleet::new(db).await?;
    f.configure("auto", 1).await?;
    f.record(0, Some(94)).await?;
    sqlx::query("UPDATE v2_server_runtime_state SET load_status=jsonb_build_object('updated_at',last_check_at,'cpu',95) WHERE server_id=2")
        .execute(&f.db).await?;
    f.scan(0).await?;
    sqlx::query(
        "INSERT INTO v2_server(type,name,host,port,server_port,parent_id,show,group_ids)
        VALUES ('test','alias','localhost','3',3,2,true,'[1]')",
    )
    .execute(&f.db)
    .await?;
    // A new alias shares the parent's heartbeat but has no open incident of its own.
    for slot in [1, 2] {
        f.record(slot, Some(94)).await?;
        sqlx::query("UPDATE v2_server_runtime_state SET load_status=jsonb_build_object('updated_at',last_check_at,'cpu',87) WHERE server_id=2")
            .execute(&f.db).await?;
        let report = f.scan(slot).await?;
        assert!(report.paused.is_empty());
        assert!(report.blocked.iter().any(|b| b.server_id == 1));
    }
    f.record(3, Some(94)).await?;
    sqlx::query("UPDATE v2_server_runtime_state SET load_status=jsonb_build_object('updated_at',last_check_at,'cpu',70) WHERE server_id=2")
        .execute(&f.db).await?;
    assert_eq!(f.scan(3).await?.paused[0].server_id, 1);
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn missed_checks_invalidate_approval_even_if_latest_sample_still_fails(
    db: PgPool,
) -> anyhow::Result<()> {
    let f = Fleet::new(db).await?;
    f.configure("approval", 1).await?;
    f.sample(0, 95).await?;
    let expired = f.sample(1, 95).await?.pending[0].id;
    // Scheduler missed two windows. A new high reading alone cannot validate the old request.
    f.record(4, Some(95)).await?;
    assert!(!matches!(
        f.decide(4, expired, "approve", 88).await,
        Ok(true)
    ));
    let first = f.scan(4).await?;
    assert!(first.pending.is_empty() && first.paused.is_empty());
    let next = f.sample(5, 95).await?;
    assert_eq!(next.pending.len(), 1);
    assert_ne!(next.pending[0].id, expired);
    assert!(
        next.history
            .iter()
            .any(|a| a.id == expired && a.status == "cancelled")
    );
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "requires PostgreSQL with CREATE DATABASE"]
async fn policy_revision_and_last_backup_are_rechecked_before_applying(
    db: PgPool,
) -> anyhow::Result<()> {
    let f = Fleet::new(db).await?;
    let stale = f.report().await?.policy;
    f.configure("approval", 1).await?;
    assert!(dispatch::set_policy(&f.db, 33, stale).await.is_err());
    f.sample(0, 95).await?;
    let id = f.sample(1, 95).await?.pending[0].id;
    // A different administrator hides the only backup after the request was generated.
    sqlx::query("UPDATE v2_server SET show=false WHERE id=2")
        .execute(&f.db)
        .await?;
    assert!(!matches!(f.decide(1, id, "approve", 99).await, Ok(true)));
    assert!(f.report().await?.paused.is_empty());
    sqlx::query("UPDATE v2_server SET show=true WHERE id=2")
        .execute(&f.db)
        .await?;
    f.sample(2, 95).await?;
    let pending = f.sample(3, 95).await?.pending[0].id;
    f.configure("notify", 1).await?;
    let switched = f.report().await?;
    assert!(switched.pending.is_empty());
    assert!(
        switched
            .history
            .iter()
            .any(|a| a.id == pending && a.status == "cancelled")
    );
    assert!(!matches!(
        f.decide(3, pending, "approve", 99).await,
        Ok(true)
    ));
    assert!(f.report().await?.paused.is_empty());
    Ok(())
}
