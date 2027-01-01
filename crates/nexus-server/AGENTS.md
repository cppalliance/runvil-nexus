# nexus-server

Owns the HTTP router, browser boundary guards, per-route deadlines, CSP nonces, embedded client and guide assets, WebSocket upgrades, and CLI commands. Refuses to bury domain validation or SQL queries inside route handlers, delegating business rules to feature crates while coordinating cross-feature transactions. Unknown API paths and missing assets always return not found rather than falling back to the application shell.
