-- Historical ownership must survive a later rebind or machine deletion.
ALTER TABLE v2_node_incident ADD COLUMN machine_id_at_open bigint;
ALTER TABLE v2_node_observation
    ADD COLUMN machine_id bigint,
    ADD COLUMN cpu_pct double precision,
    ADD COLUMN memory_pct double precision,
    ADD COLUMN disk_pct double precision,
    ADD COLUMN sample_at bigint,
    ADD COLUMN last_seen_at bigint,
    ADD COLUMN load_source text;
