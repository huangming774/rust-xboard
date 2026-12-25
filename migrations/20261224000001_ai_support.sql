-- Authoritative links are attached to the answer, never scraped from model text.
ALTER TABLE v2_ai_message ADD COLUMN support jsonb, ADD COLUMN support_request jsonb;

-- The analysis is private to admins. Only the newest customer turn is actionable.
CREATE TABLE v2_ai_ticket_draft (
    ticket_id bigint PRIMARY KEY REFERENCES v2_ticket(id) ON DELETE CASCADE,
    message_id bigint NOT NULL REFERENCES v2_ticket_message(id) ON DELETE CASCADE,
    category text NOT NULL,
    summary text NOT NULL,
    draft text NOT NULL,
    by_model boolean NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_ai_ticket_turn ON v2_ticket_message(ticket_id,id DESC);
CREATE TABLE v2_ai_digest (
    cadence text NOT NULL CHECK(cadence IN ('day','week')),
    start_on date NOT NULL,
    end_on date NOT NULL,
    facts text NOT NULL,
    analysis text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(cadence,start_on)
);
-- One generation per ticket revision / complete reporting period across replicas.
-- Keep the quota reservation recoverable after a cancelled request or process exit.
CREATE TABLE v2_ai_work (
    task text PRIMARY KEY,
    lease uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    attempts int NOT NULL DEFAULT 1,
    usage_date date NOT NULL,
    reserved bigint NOT NULL,
    finished boolean NOT NULL DEFAULT false
);
CREATE INDEX idx_ai_work_expired ON v2_ai_work(expires_at) WHERE reserved>0;
