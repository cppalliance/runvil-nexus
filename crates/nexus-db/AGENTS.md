# nexus-db

Owns PostgreSQL pool initialization, migration execution, installation mode guards, transaction advisory locking, audit writes, and session lookups. Refuses to own domain feature rules or HTTP transport types and depends only on the vocabulary tier. Migrations require LF line endings because deployment checks verify exact checksums. Advisory locks serialize state transitions, so callers must never perform outbound network calls while holding a locked transaction.
