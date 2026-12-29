-- One visibility rule for subscriptions, the user node list and connection checks.
-- $1 is the user's group. Pause applies to the advertised line, not its heartbeat source.
WHERE s.show AND s.enabled IS NOT FALSE AND $1::bigint IS NOT NULL
  AND (s.group_ids @> jsonb_build_array($1::bigint)
       OR s.group_ids @> jsonb_build_array($1::bigint::text))
  AND (s.transfer_enable IS NULL OR s.transfer_enable = 0
       OR s.u::numeric + s.d::numeric < s.transfer_enable::numeric)
  AND NOT EXISTS (SELECT 1 FROM v2_node_dispatch_pause p WHERE p.server_id = s.id)
