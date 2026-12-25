ALTER TABLE users ADD COLUMN operator boolean NOT NULL DEFAULT false CHECK (NOT operator OR (status='active' AND NOT admin));
ALTER TABLE installation ADD COLUMN registration text NOT NULL DEFAULT 'review' CHECK (registration IN ('closed','review','automatic'));
ALTER TABLE installation ADD COLUMN mail bytea;
-- Load uploaded images separately, after checking directory access.
CREATE VIEW profiles AS
SELECT u.*, CASE WHEN initials_only THEN NULL
                WHEN avatar IS NULL THEN picture
                ELSE '/api/v1/avatars/' || id || '?v=' || revision
           END AS photo
FROM users u;
ALTER TABLE attempts ADD COLUMN invitation bytea;

CREATE TABLE invitations (
    id serial PRIMARY KEY,
    sender integer NOT NULL REFERENCES users,
    email text NOT NULL,
    digest bytea NOT NULL UNIQUE,
    created timestamptz NOT NULL DEFAULT now(),
    expires timestamptz NOT NULL DEFAULT now()+interval '24 hours',
    state text NOT NULL CHECK (state IN ('sending','sent','manual','failed','revoked','accepted')),
    failure text,
    accepted_by integer REFERENCES users,
    finished timestamptz,
    dismissed timestamptz
);
CREATE INDEX invitations_visible ON invitations(id DESC) WHERE dismissed IS NULL;
CREATE INDEX invitations_email ON invitations(email);
CREATE INDEX invitations_sender ON invitations(sender,created);
CREATE VIEW invitation_status AS
SELECT i.*, CASE
    WHEN state='sending' AND created < now()-interval '2 minutes' THEN 'failed'
    WHEN state IN ('sent','manual') AND expires<=now() THEN 'expired'
    ELSE state END AS status
FROM invitations i;
