-- Monetary amounts use the same integer minor units as v2_order.
CREATE TABLE v2_node_expense (
    server_id bigint NOT NULL,
    server_name text NOT NULL,
    booked_on date NOT NULL,
    amount bigint NOT NULL CHECK (amount >= 0),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(server_id, booked_on)
);
CREATE INDEX idx_node_expense_day ON v2_node_expense(booked_on);

-- Preserve the previous due date when an order changes the subscription.
CREATE TABLE v2_subscription_extension (
    user_id bigint NOT NULL REFERENCES v2_user(id) ON DELETE CASCADE,
    due_at timestamptz NOT NULL,
    extended_at timestamptz NOT NULL,
    PRIMARY KEY (user_id, due_at)
);
CREATE INDEX idx_extension_due ON v2_subscription_extension(due_at);
CREATE TABLE v2_ops_epoch (started_at timestamptz PRIMARY KEY DEFAULT now());
INSERT INTO v2_ops_epoch DEFAULT VALUES;
CREATE INDEX idx_ops_paid_time ON v2_order(paid_at, user_id) WHERE status IN (3,4) AND total_amount > 0;
CREATE INDEX idx_ops_paid_user ON v2_order(user_id, paid_at) WHERE status IN (3,4) AND total_amount > 0;
CREATE INDEX idx_ops_attempt_time ON v2_order_payment_attempt(created_at, payment_id);
CREATE INDEX idx_ops_failed_jobs ON v2_async_job(updated_at DESC, id DESC) WHERE status=3;

CREATE TABLE v2_node_incident (
    id bigserial PRIMARY KEY,
    server_id bigint NOT NULL,
    server_name text NOT NULL,
    reason text NOT NULL,
    opened_at timestamptz NOT NULL,
    closed_at timestamptz,
    resolution text
);
CREATE UNIQUE INDEX idx_node_open_incident ON v2_node_incident(server_id) WHERE closed_at IS NULL;
CREATE INDEX idx_node_incident_recent ON v2_node_incident(opened_at DESC);
-- One observation per enabled node per scheduler slot. Missing slots are unknown.
CREATE TABLE v2_node_observation (
    server_id bigint NOT NULL,
    slot bigint NOT NULL,
    online boolean NOT NULL,
    uploaded bigint NOT NULL,
    downloaded bigint NOT NULL,
    push_at bigint,
    PRIMARY KEY (server_id, slot)
);
CREATE INDEX idx_observation_slot ON v2_node_observation(slot);

-- Webhook retries share the notification concurrency limit, leaving order workers available.
DROP INDEX IF EXISTS idx_async_job_claim_high;
DROP INDEX IF EXISTS idx_async_job_claim_notif;
CREATE INDEX idx_async_job_claim_high ON v2_async_job(available_at,id)
    WHERE status=0 AND queue_name NOT IN ('send_email','send_telegram','send_webhook');
CREATE INDEX idx_async_job_claim_notif ON v2_async_job(available_at,id)
    WHERE status=0 AND queue_name IN ('send_email','send_telegram','send_webhook');

-- The existing log rotation removes server statistics after 60 days. Preserve only
-- per-node daily byte totals for cost allocation, including on node removal. This
-- statement trigger runs on deletion only, never on the reporting write path.
CREATE TABLE v2_node_daily_bytes (
    day date NOT NULL,
    server_id bigint NOT NULL,
    bytes numeric NOT NULL,
    PRIMARY KEY (day, server_id)
);
CREATE FUNCTION archive_node_daily_bytes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO v2_node_daily_bytes(day, server_id, bytes)
    SELECT (record_at AT TIME ZONE 'UTC')::date, server_id, sum(u::numeric+d)
    FROM removed_stats WHERE record_type='d'
    GROUP BY 1, 2 ORDER BY 1, 2
    ON CONFLICT (day, server_id) DO UPDATE
    SET bytes = v2_node_daily_bytes.bytes + excluded.bytes;
    RETURN NULL;
END;
$$;
CREATE TRIGGER archive_node_traffic AFTER DELETE ON v2_stat_server
    REFERENCING OLD TABLE AS removed_stats
    FOR EACH STATEMENT EXECUTE FUNCTION archive_node_daily_bytes();
