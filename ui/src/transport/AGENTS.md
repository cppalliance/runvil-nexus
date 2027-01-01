# Transport

Owns HTTP request framing, runtime wire-schema validation, workspace API clients, and reconnecting live WebSocket invalidation subscriptions. Refuses to touch DOM nodes, show modals, or store user interface routing state. Every external reply is parsed through a runtime schema before reaching feature code so unexpected server shapes fail loudly. Live reconnects use jittered exponential backoff and retire cleanly when aborted.
