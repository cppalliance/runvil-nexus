# nexus-invitations

Owns 24-hour single-use invitations, SMTP sender configuration persistence, revocation, dismissal, and invitation redemption checks. Refuses to depend on HTTP framework types or peer feature crates, staying strictly above the vocabulary and service tiers. Only a one-way digest of each invitation token enters PostgreSQL so plaintext links never survive creation. Outbound email delivery always runs after releasing the database transaction lock.
