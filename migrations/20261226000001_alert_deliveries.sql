-- Keep a record after completed jobs are removed by the 7-day queue cleanup.
CREATE TABLE v2_ops_alert_delivery (
    id bigserial PRIMARY KEY,
    incident_id bigint REFERENCES v2_node_incident(id) ON DELETE CASCADE,
    event text NOT NULL CHECK (event IN ('opened','recovered','test')),
    channel text NOT NULL CHECK (channel IN ('telegram','email','webhook')),
    requested_by bigint,
    status text NOT NULL CHECK (status IN ('skipped','queued','sending','retry_wait','sent','partial','failed')),
    job_id bigint UNIQUE,
    attempts int NOT NULL DEFAULT 0,
    success_count int,
    target_count int,
    error_code text,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_attempt_at timestamptz,
    finished_at timestamptz,
    sent_at timestamptz,
    next_attempt_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((event='test') = (incident_id IS NULL)),
    UNIQUE (incident_id, event, channel)
);
CREATE INDEX ops_latest_test ON v2_ops_alert_delivery(channel, id DESC) WHERE event='test';

CREATE TABLE v2_ops_alert_request (
    admin_id bigint NOT NULL,
    request_id uuid NOT NULL,
    action text NOT NULL,
    channel text NOT NULL,
    delivery_id bigint NOT NULL REFERENCES v2_ops_alert_delivery(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (admin_id, request_id)
);
CREATE INDEX ops_limit_tests ON v2_ops_alert_request(admin_id,channel,created_at DESC);

ALTER TABLE v2_async_job ADD COLUMN alert_success int, ADD COLUMN alert_targets int;

-- Run under the same lease-guarded UPDATE, including stale lease recovery and
-- manual retries. A late worker whose UPDATE matched zero rows cannot report success.
CREATE FUNCTION xboard_sync_alert_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    next_status text;
    failure text;
BEGIN
    next_status := CASE
        WHEN NEW.status=0 AND NEW.attempts=0 THEN 'queued'
        WHEN NEW.status=0 THEN 'retry_wait'
        WHEN NEW.status=1 THEN 'sending'
        WHEN NEW.status=2 AND NEW.alert_success < NEW.alert_targets THEN 'partial'
        WHEN NEW.status=2 THEN 'sent'
        ELSE 'failed'
    END;
    IF next_status='partial' THEN
        failure := 'partial';
    ELSIF next_status IN ('failed','retry_wait') THEN
        failure := CASE
            WHEN NEW.last_error LIKE 'Corrupted%' THEN 'corrupt'
            WHEN NEW.last_error ILIKE '%lease%' OR NEW.last_error IS NULL THEN 'delivery_unknown'
            WHEN NEW.last_error IN ('telegram_unbound','telegram_failed','email_failed',
                 'channel_disabled','webhook_invalid','webhook_failed','delivery_unknown')
                OR NEW.last_error ~ '^webhook_http_[1-5][0-9]{2}$' THEN NEW.last_error
            ELSE 'delivery_failed'
        END;
    END IF;
    UPDATE v2_ops_alert_delivery SET
        status=next_status, updated_at=now(),
        attempts=attempts + CASE WHEN NEW.status=1 THEN 1 ELSE 0 END,
        last_attempt_at=CASE WHEN NEW.status=1 THEN NEW.locked_at ELSE last_attempt_at END,
        sent_at=CASE WHEN NEW.status=2 THEN now() END,
        finished_at=CASE WHEN NEW.status IN (2,3) THEN now() END,
        next_attempt_at=CASE WHEN NEW.status=0 THEN NEW.available_at END,
        success_count=CASE WHEN NEW.status=2 THEN NEW.alert_success END,
        target_count=CASE WHEN NEW.status=2 THEN NEW.alert_targets END,
        error_code=failure
    WHERE job_id=NEW.id;
    RETURN NEW;
END;
$$;
CREATE TRIGGER sync_alert_delivery AFTER UPDATE OF status ON v2_async_job
    FOR EACH ROW WHEN (NEW.job_name IN ('NodeAlertJob','AlertTestJob') AND OLD.status <> NEW.status)
    EXECUTE FUNCTION xboard_sync_alert_delivery();
