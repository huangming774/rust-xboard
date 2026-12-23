WITH totals AS (
    SELECT server_id, sum(u::numeric+d) AS bytes FROM v2_stat_server
    WHERE record_at >= $1 AND record_at < $2 AND record_type='d' GROUP BY 1
    UNION ALL
    SELECT server_id, sum(bytes) FROM v2_node_daily_bytes
    WHERE day >= ($1::timestamptz AT TIME ZONE 'UTC')::date
      AND day < ($2::timestamptz AT TIME ZONE 'UTC')::date GROUP BY 1
), traffic AS (
    SELECT server_id, least(sum(bytes),9000000000000000000)::bigint AS bytes FROM totals GROUP BY 1
), costs AS (
    SELECT server_id, (array_agg(server_name ORDER BY booked_on DESC))[1] AS name,
           sum(amount)::bigint cost FROM v2_node_expense
    WHERE booked_on >= ($1::timestamptz AT TIME ZONE 'UTC')::date AND booked_on < ($2::timestamptz AT TIME ZONE 'UTC')::date
    GROUP BY 1
)
SELECT coalesce(n.id,c.server_id,t.server_id) id,coalesce(n.name,c.name,'已删除节点') AS name,
    n.id IS NOT NULL AS current_node, coalesce(t.bytes,0) AS bytes,c.cost
FROM v2_server n FULL JOIN costs c ON c.server_id=n.id
FULL JOIN traffic t ON t.server_id=coalesce(n.id,c.server_id) ORDER BY bytes DESC,id
