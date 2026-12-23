CREATE TABLE IF NOT EXISTS location_share_session (
    id BIGSERIAL PRIMARY KEY,
    share_token TEXT NOT NULL UNIQUE,
    walker_label TEXT,
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'ended', 'expired')),
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ NOT NULL,
    ended_at TIMESTAMPTZ,
    last_latitude DOUBLE PRECISION,
    last_longitude DOUBLE PRECISION,
    last_heading DOUBLE PRECISION,
    last_accuracy_m DOUBLE PRECISION,
    last_recorded_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_location_share_session_status_expiry
    ON location_share_session (status, expires_at);

CREATE TABLE IF NOT EXISTS location_share_update (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL
        REFERENCES location_share_session(id)
        ON DELETE CASCADE,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    heading DOUBLE PRECISION,
    accuracy_m DOUBLE PRECISION,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_location_share_update_session_recorded_at
    ON location_share_update (session_id, recorded_at DESC);
