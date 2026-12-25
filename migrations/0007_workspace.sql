CREATE TABLE documents (
    id serial PRIMARY KEY,
    owner integer NOT NULL REFERENCES users ON DELETE CASCADE,
    name text NOT NULL,
    body text NOT NULL,
    generation integer NOT NULL DEFAULT 1,
    modified timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner, name)
);

CREATE TABLE editions (
    id serial PRIMARY KEY,
    document integer NOT NULL REFERENCES documents ON DELETE CASCADE,
    version integer NOT NULL,
    name text NOT NULL,
    body text NOT NULL,
    note text NOT NULL,
    created timestamptz NOT NULL DEFAULT now(),
    UNIQUE (document, version)
);

CREATE TABLE readers (
    edition integer NOT NULL REFERENCES editions ON DELETE CASCADE,
    member integer NOT NULL REFERENCES users ON DELETE CASCADE,
    shared timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (edition, member)
);
CREATE INDEX member_shares ON readers(member, shared DESC);

-- A private rename never changes the title that readers see.
CREATE VIEW edition_access AS
SELECT e.id AS edition, d.owner AS member FROM editions e JOIN documents d ON e.document=d.id
UNION ALL
SELECT r.edition,r.member FROM readers r JOIN editions e ON e.id=r.edition
JOIN documents d ON d.id=e.document JOIN users u ON u.id=d.owner WHERE u.status='active';

CREATE TABLE messages (
    id serial PRIMARY KEY,
    sender integer REFERENCES users ON DELETE SET NULL,
    recipient integer REFERENCES users ON DELETE CASCADE,
    edition integer REFERENCES editions ON DELETE CASCADE,
    operation text NOT NULL,
    body text NOT NULL,
    quote text NOT NULL,
    sent timestamptz NOT NULL DEFAULT now(),
    CHECK ((recipient IS NULL) <> (edition IS NULL)),
    UNIQUE (sender,operation)
);
CREATE INDEX discussion ON messages(edition,id);
CREATE INDEX inbox ON messages(recipient,sender,id);
CREATE TABLE thread_state (
    member integer NOT NULL REFERENCES users ON DELETE CASCADE,
    -- Positive keys are direct contacts, negative keys are editions.
    thread integer NOT NULL,
    seen integer NOT NULL DEFAULT 0,
    muted boolean NOT NULL DEFAULT false,
    PRIMARY KEY (member,thread)
);
