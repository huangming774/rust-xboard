-- A single, revisable evaluation per assistant reply. Session deletion removes its feedback.
CREATE TABLE v2_ai_feedback (
    message_id bigint PRIMARY KEY REFERENCES v2_ai_message(id) ON DELETE CASCADE,
    helpful boolean,
    resolved boolean,
    comment varchar(240) NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now(),
    revision bigint NOT NULL DEFAULT 1,
    reviewed_at timestamptz,
    knowledge_id bigint REFERENCES v2_knowledge(id) ON DELETE SET NULL,
    CHECK (helpful IS NOT NULL OR resolved IS NOT NULL)
);
CREATE INDEX idx_ai_feedback_recent ON v2_ai_feedback(updated_at DESC, message_id DESC);
