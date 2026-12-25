ALTER TABLE providers ADD COLUMN credentials bytea;
ALTER TABLE providers ADD COLUMN generation bigint NOT NULL DEFAULT 0;
ALTER TABLE attempts ADD COLUMN generation bigint NOT NULL DEFAULT 0;
CREATE TABLE github_setup (
    session_hash bytea PRIMARY KEY REFERENCES sessions(digest) ON DELETE CASCADE,
    state_hash bytea NOT NULL,
    expires timestamptz NOT NULL DEFAULT now()+interval '30 minutes'
);
