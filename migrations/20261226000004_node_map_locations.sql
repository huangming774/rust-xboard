-- Admin map metadata stays out of public node, subscription and protocol payloads.
CREATE TABLE v2_node_map_location (
    server_id BIGINT PRIMARY KEY REFERENCES v2_server(id) ON DELETE CASCADE,
    label VARCHAR(40) NOT NULL CHECK (length(btrim(label)) > 0),
    latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180)
);
