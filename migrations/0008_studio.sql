CREATE TABLE room_slots (
    slot SMALLINT PRIMARY KEY CHECK (slot BETWEEN 1 AND 8),
    member INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL,
    assigned TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO room_slots(slot) VALUES (1),(2),(3),(4),(5),(6),(7),(8);

CREATE TABLE bundles (
    id SERIAL PRIMARY KEY,
    owner INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    head_revision INTEGER,
    created TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE bundle_revisions (
    id SERIAL PRIMARY KEY,
    bundle_id INTEGER NOT NULL REFERENCES bundles(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    parent_id INTEGER REFERENCES bundle_revisions(id),
    author INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    files JSONB NOT NULL,
    source_patch_id INTEGER,
    created TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (bundle_id, seq)
);

ALTER TABLE bundles
    ADD CONSTRAINT bundles_head_revision_fkey
    FOREIGN KEY (head_revision) REFERENCES bundle_revisions(id);

CREATE TABLE bundle_patches (
    id SERIAL PRIMARY KEY,
    bundle_id INTEGER NOT NULL REFERENCES bundles(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    base_revision_id INTEGER NOT NULL REFERENCES bundle_revisions(id),
    author INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    files JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'applied', 'dismissed')),
    created TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (bundle_id, seq)
);

CREATE TABLE bundle_messages (
    id SERIAL PRIMARY KEY,
    bundle_id INTEGER NOT NULL REFERENCES bundles(id) ON DELETE CASCADE,
    author INTEGER REFERENCES users(id) ON DELETE SET NULL,
    role TEXT NOT NULL CHECK (role IN ('member', 'assistant')),
    model TEXT,
    context_ref TEXT,
    body TEXT NOT NULL,
    created TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX bundle_messages_bundle_idx ON bundle_messages (bundle_id, id);

ALTER TABLE installation ADD COLUMN inference BYTEA;

CREATE TABLE inference_usage (
    member INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day DATE NOT NULL DEFAULT CURRENT_DATE,
    requests INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (member, day)
);
