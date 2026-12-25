CREATE TABLE users (
    id serial PRIMARY KEY,
    name text NOT NULL,
    email text,
    verified boolean NOT NULL DEFAULT false,
    picture text,
    avatar text,
    admin boolean NOT NULL DEFAULT false,
    status text NOT NULL CHECK (status IN ('pending','active','disabled')),
    admission text NOT NULL,
    joined timestamptz NOT NULL DEFAULT now(),
    last_seen timestamptz NOT NULL DEFAULT now(),
    CHECK (NOT admin OR status='active')
);
CREATE UNIQUE INDEX first_admin ON users(admin) WHERE admin;
CREATE TABLE identities (
    issuer text NOT NULL,
    subject text NOT NULL,
    provider text NOT NULL,
    user_id integer NOT NULL REFERENCES users,
    PRIMARY KEY(issuer, subject),
    UNIQUE(user_id, provider)
);
CREATE TABLE sessions (
    digest bytea PRIMARY KEY,
    user_id integer NOT NULL REFERENCES users,
    created timestamptz NOT NULL DEFAULT now(),
    expires timestamptz NOT NULL DEFAULT now()+interval '12 hours'
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE setup_links (
    digest bytea PRIMARY KEY,
    login text NOT NULL UNIQUE,
    expires timestamptz NOT NULL DEFAULT now()+interval '10 minutes'
);
CREATE TABLE attempts (
    state_hash bytea PRIMARY KEY,
    browser_hash bytea NOT NULL,
    provider text NOT NULL,
    nonce text NOT NULL,
    verifier text NOT NULL,
    link_session bytea,
    expires timestamptz NOT NULL DEFAULT now()+interval '10 minutes'
);
CREATE TABLE domains (name text PRIMARY KEY);
CREATE TABLE providers (name text PRIMARY KEY, enabled boolean NOT NULL DEFAULT true);
INSERT INTO providers (name) VALUES ('github'),('google-oauth2'),('apple'),('windowslive'),('facebook');
CREATE TABLE audit (
    id serial PRIMARY KEY,
    happened timestamptz NOT NULL DEFAULT now(),
    actor integer REFERENCES users,
    operation text NOT NULL,
    detail text NOT NULL
);
