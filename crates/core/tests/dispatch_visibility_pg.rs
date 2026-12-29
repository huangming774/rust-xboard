use sqlx::PgPool;
use xboard_core::{
    redis_pool::RuntimeRedisCache,
    services::{
        ai::AiService, client::ClientService, node_registry::NodeRegistry, user::UserCenterService,
    },
    settings::SettingService,
};

const TOKEN: &str = "0123456789abcdef0123456789abcdef";

async fn subscription_ids(client: &ClientService) -> anyhow::Result<Vec<i64>> {
    let context = client
        .prepare_subscription(Some(TOKEN), None, None)
        .await?
        .expect("the user's subscription should remain valid");
    Ok(context.nodes.into_iter().map(|node| node.id).collect())
}

async fn pause(db: &PgPool) -> anyhow::Result<()> {
    sqlx::query(
        "WITH action AS (
            INSERT INTO v2_node_dispatch_action(server_id, server_name, action, status, reason)
            VALUES(1, 'primary', 'pause', 'applied', '测试') RETURNING id
         )
         INSERT INTO v2_node_dispatch_pause(server_id, action_id) SELECT 1, id FROM action",
    )
    .execute(db)
    .await?;
    Ok(())
}

#[sqlx::test(migrations = "../../migrations")]
#[ignore = "uses a temporary PostgreSQL database"]
async fn pauses_apply_to_cached_subscriptions_user_list_and_diagnosis(
    db: PgPool,
) -> anyhow::Result<()> {
    sqlx::raw_sql(r#"
        INSERT INTO v2_server_group (name) VALUES ('public');
        INSERT INTO v2_user(email,password,uuid,token,group_id,transfer_enable)
          VALUES ('example@example.test','unused',gen_random_uuid(),'0123456789abcdef0123456789abcdef',1,100);
        INSERT INTO v2_server(type,name,host,port,server_port,show,enabled,group_ids)
          VALUES ('vmess','primary','local','443',443,true,true,'["1"]'),
                 ('vmess','secondary','local','443',443,true,true,'[1]'),
                 ('vmess','other','local','443',443,true,true,'[2]'),
                 ('vmess','hidden','local','443',443,false,true,'[1]'),
                 ('vmess','disabled','local','443',443,true,false,'[1]'),
                 ('vmess','spent','local','443',443,true,true,'[1]');
        UPDATE v2_server SET parent_id=1 WHERE id=2;
        UPDATE v2_server SET u=100,transfer_enable=100 WHERE id=6;
        INSERT INTO v2_server_runtime_state(server_id,last_check_at)
          VALUES (1,extract(epoch from now())::bigint);
    "#).execute(&db).await?;
    let settings = SettingService::new(db.clone(), RuntimeRedisCache::new(None));
    let first = ClientService::from_pg(db.clone(), settings.clone());
    let second = ClientService::from_pg(db.clone(), settings.clone());
    let users = UserCenterService::from_pg_redis(
        db.clone(),
        RuntimeRedisCache::new(None),
        settings.clone(),
    )?;
    let ai = AiService::new(db.clone(), settings, None, 1)?;
    let registry = NodeRegistry::new();
    for client in [&first, &second] {
        assert_eq!(subscription_ids(client).await?, [1, 2]);
    }
    let (before, original_etag) = users.fetch_user_servers(1).await?;
    assert_eq!(before.len(), 2);

    pause(&db).await?;
    for client in [&first, &second] {
        assert_eq!(subscription_ids(client).await?, [2]);
    }
    let (lines, paused_etag) = users.fetch_user_servers(1).await?;
    assert_ne!(original_etag, paused_etag);
    assert_eq!(lines.len(), 1);
    assert_eq!(lines[0].id, 2);
    // A sibling can still inherit the paused line's heartbeat.
    let check = ai.connection_check(1, &registry).await?;
    assert_eq!(
        (check.visible_nodes, check.online_nodes),
        (Some(1), Some(1))
    );

    sqlx::query("DELETE FROM v2_node_dispatch_pause WHERE server_id=1")
        .execute(&db)
        .await?;
    for client in [&first, &second] {
        assert_eq!(subscription_ids(client).await?, [1, 2]);
    }
    assert_eq!(users.fetch_user_servers(1).await?.1, original_etag);
    assert_eq!(
        ai.connection_check(1, &registry).await?.visible_nodes,
        Some(2)
    );

    // Even a warm cache must respect a manual disable while a pause was active.
    pause(&db).await?;
    sqlx::raw_sql(
        "UPDATE v2_server SET enabled=false WHERE id=1;
                   DELETE FROM v2_node_dispatch_pause WHERE server_id=1;",
    )
    .execute(&db)
    .await?;
    assert_eq!(subscription_ids(&first).await?, [2]);
    assert_eq!(users.fetch_user_servers(1).await?.0.len(), 1);
    assert_eq!(
        ai.connection_check(1, &registry).await?.visible_nodes,
        Some(1)
    );
    Ok(())
}
