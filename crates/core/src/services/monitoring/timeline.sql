-- Join the historical binding on both sides of each five-minute interval.
-- A missing or changed binding leaves a gap instead of using today's machine.
WITH obs AS MATERIALIZED (
    SELECT o.*,
           CASE WHEN o.online AND o.push_at-p.push_at BETWEEN 1 AND 600
                 AND o.push_at >= o.slot*300-600
                 AND o.uploaded >= p.uploaded AND o.downloaded >= p.downloaded
                THEN (o.push_at-p.push_at)::float8 END AS seconds,
           o.uploaded-p.uploaded AS incoming, o.downloaded-p.downloaded AS outgoing
    FROM v2_node_observation o
    LEFT JOIN v2_node_observation p ON p.server_id=o.server_id AND p.slot=o.slot-1
    WHERE o.server_id=$1 AND o.slot BETWEEN $2::bigint/300 AND $3::bigint/300+1
      AND to_timestamp(o.slot*300)>=$4
), machine AS (
    SELECT floor(extract(epoch FROM h.recorded_at)/60)::bigint*60 AS minute,
           max(h.cpu_bps::float8 / h.cpu_units_per_percent) AS cpu,
           max(100.0::float8*h.mem_used/nullif(h.mem_total,0)) AS memory,
           max(100.0::float8*h.disk_used/nullif(h.disk_total,0)) AS disk,
           avg(h.net_in_speed::float8) FILTER (WHERE h.net_in_speed>=0) AS rx,
           avg(h.net_out_speed::float8) FILTER (WHERE h.net_out_speed>=0) AS tx
    FROM obs a JOIN obs b ON b.slot=a.slot+1 AND b.machine_id=a.machine_id
    JOIN v2_server_machine_load_history h ON h.machine_id=a.machine_id
        AND h.recorded_at>=to_timestamp(a.slot*300)
        AND h.recorded_at<to_timestamp(b.slot*300)
    WHERE h.recorded_at>=greatest(to_timestamp($2),$4) AND h.recorded_at<=$5
    GROUP BY 1
)
SELECT to_timestamp(t.sec) AS at,
       coalesce(m.cpu,o.cpu_pct) AS cpu, coalesce(m.memory,o.memory_pct) AS memory,
       coalesce(m.disk,o.disk_pct) AS disk,
       coalesce(m.rx,o.incoming/o.seconds) AS rx, coalesce(m.tx,o.outgoing/o.seconds) AS tx,
       CASE WHEN m.minute IS NOT NULL THEN 'history' ELSE o.load_source END AS source,
       (m.rx IS NULL OR m.tx IS NULL) AND o.seconds IS NOT NULL AS averaged
FROM generate_series($2::bigint,$3::bigint,60) AS t(sec)
LEFT JOIN machine m ON m.minute=t.sec
LEFT JOIN obs o ON o.slot=t.sec/300 AND t.sec%300=0
ORDER BY t.sec
