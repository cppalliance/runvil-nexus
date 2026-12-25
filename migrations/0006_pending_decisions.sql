-- Bind a transfer to the reviewed account and the existing browser-bound OAuth attempt.
ALTER TABLE attempts
    ADD COLUMN transfer_user integer REFERENCES users ON DELETE CASCADE,
    ADD COLUMN transfer_revision bigint,
    ADD CHECK ((transfer_user IS NULL) = (transfer_revision IS NULL)),
    ADD CHECK (transfer_user IS NULL OR (link_session IS NOT NULL AND invitation IS NULL));

-- Restored applicants may have previous activity or invitation history.
ALTER TABLE audit DROP CONSTRAINT audit_actor_fkey,
    ADD FOREIGN KEY (actor) REFERENCES users ON DELETE SET NULL;
ALTER TABLE invitations ALTER COLUMN sender DROP NOT NULL,
    DROP CONSTRAINT invitations_sender_fkey,
    ADD FOREIGN KEY (sender) REFERENCES users ON DELETE SET NULL,
    DROP CONSTRAINT invitations_accepted_by_fkey,
    ADD FOREIGN KEY (accepted_by) REFERENCES users ON DELETE SET NULL;
