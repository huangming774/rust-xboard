-- For an advance renewal this is the previous expiry, not the payment date.
-- Historical orders are reconstructed from their payment/creation timestamps.
ALTER TABLE v2_order ADD COLUMN period_started_at TIMESTAMPTZ;

-- The original machine reporter stored percentage * 10000, even below 1%.
-- Preserve raw measurements. PostgreSQL assigns the initial constant to existing
-- rows without rewriting the history table, then uses 100 for new samples.
ALTER TABLE v2_server_machine_load_history
    ADD COLUMN cpu_units_per_percent SMALLINT NOT NULL DEFAULT 10000;
ALTER TABLE v2_server_machine_load_history
    ALTER COLUMN cpu_units_per_percent SET DEFAULT 100,
    ADD CONSTRAINT machine_cpu_units CHECK (cpu_units_per_percent IN (100, 10000)) NOT VALID;

-- The old handshake/pong wrote NOW() + 86400 seconds. Recover that heartbeat,
-- never the expiry as the observation time, and retire the long lease.
UPDATE v2_server_runtime_state
SET last_check_at = greatest(last_check_at, floor(extract(epoch FROM ws_alive_until))::bigint - 86400),
    ws_alive_until = NULL
WHERE ws_alive_until IS NOT NULL AND ws_alive_until <= now() + interval '24 hours';
