# nexus-oauth

Owns external OpenID Connect discovery, OAuth authorization URLs, token and profile exchanges, Apple client-secret signing, and GitHub manifest conversions. Refuses to persist attempts, sessions, or credentials in PostgreSQL and depends only on the vocabulary tier. Every outbound request uses HTTPS only, disables redirects, and enforces a fixed network timeout. Callers must verify persisted CSRF state, nonce, and provider generation after exchange.
