-- Writers serialize directory changes using the admission lock.
ALTER TABLE users ADD COLUMN revision bigserial;
CREATE INDEX users_revision ON users(revision);
CREATE INDEX users_pending ON users(id) WHERE status='pending';
ALTER TABLE users ADD COLUMN initials_only boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN decided_at timestamptz;


