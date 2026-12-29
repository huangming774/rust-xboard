-- All scheduler, policy and decision writers lock this single row first.
CREATE TABLE v2_node_dispatch_policy (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    mode text NOT NULL DEFAULT 'notify' CHECK (mode IN ('notify','auto','approval')),
    fail_checks int NOT NULL DEFAULT 2 CHECK (fail_checks BETWEEN 2 AND 10),
    recover_checks int NOT NULL DEFAULT 2 CHECK (recover_checks BETWEEN 2 AND 10),
    min_available int NOT NULL DEFAULT 1 CHECK (min_available BETWEEN 1 AND 100),
    revision bigint NOT NULL DEFAULT 1,
    last_slot bigint NOT NULL DEFAULT -1
);
INSERT INTO v2_node_dispatch_policy DEFAULT VALUES;

-- Preserve the name and actor for audit even after a node or administrator is removed.
CREATE TABLE v2_node_dispatch_action (
    id bigserial PRIMARY KEY,
    server_id bigint,
    server_name text NOT NULL,
    action text NOT NULL CHECK (action IN ('pause','resume','policy')),
    status text NOT NULL CHECK (status IN ('pending','applied','rejected','cancelled')),
    reason text NOT NULL,
    actor_id bigint,
    created_at timestamptz NOT NULL DEFAULT now(),
    decided_at timestamptz,
    CHECK ((action='policy') = (server_id IS NULL))
);
CREATE UNIQUE INDEX idx_dispatch_pending ON v2_node_dispatch_action(server_id) WHERE status='pending';
CREATE INDEX idx_dispatch_history ON v2_node_dispatch_action(decided_at DESC,id DESC) WHERE status<>'pending';

-- A pause filters subscriptions without disabling node authentication, telemetry or manual flags.
CREATE TABLE v2_node_dispatch_pause (
    server_id bigint PRIMARY KEY REFERENCES v2_server(id) ON DELETE CASCADE,
    action_id bigint NOT NULL UNIQUE REFERENCES v2_node_dispatch_action(id)
);

-- Only store nodes in a fault/recovery cycle. Vetoes are scoped to a single incident or recovery.
CREATE TABLE v2_node_dispatch_progress (
    server_id bigint PRIMARY KEY REFERENCES v2_server(id) ON DELETE CASCADE,
    config_version bigint NOT NULL,
    incident_id bigint,
    pause_id bigint,
    last_slot bigint NOT NULL,
    evidence bigint,
    checks int NOT NULL,
    veto boolean NOT NULL,
    blocked_reason text
);
