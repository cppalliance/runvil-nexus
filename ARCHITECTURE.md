# Runvil Nexus Architecture

Runvil Nexus is a self-hosted collaboration server serving a TypeScript single-page application and static field guide from a single Rust binary backed by PostgreSQL.

## Bird's-Eye View

```
                         ┌────────────────────────┐
                         │      ui/ (SPA+Docs)    │
                         │  feature areas + CSS   │
                         └───────────┬────────────┘
                                     │ HTTP / WebSocket (JSON + cookies)
                         ┌───────────▼────────────┐
  Tier 3 · Server        │      nexus-server      │  axum routes, middleware, CSP, CLI, assets
                         └─────┬──────┬──────┬────┘
                               │      │      │
              ┌────────────────┘      │      └────────────────┐
              ▼                       ▼                       ▼
  Tier 2 · Features   nexus-accounts   nexus-invitations   nexus-workspace
              │                       │                       │
              └───────────┬───────────┴───────────┬───────────┘
                          ▼                       ▼
  Tier 1 · Services   nexus-db   nexus-crypto   nexus-mail   nexus-oauth
                          │           │             │             │
                          └───────────┴──────┬──────┴─────────────┘
                                             ▼
  Tier 0 · Vocabulary                   nexus-core               (pure types, errors, validation)
```

Meta tooling (`crates/nexus-xtask`) sits outside the runtime graph, depends on zero product crates, and enforces every boundary in CI via `cargo test -p nexus-xtask` and `cargo xtask tidy`.

## Code Map

| Path | Tier / Role | Responsibility |
| --- | --- | --- |
| `crates/nexus-core` | Tier 0 · Vocabulary | Domain structs, typed `Error`/`LoginCode`, and pure boundary validators. Zero I/O. |
| `crates/nexus-crypto` | Tier 1 · Service | Installation AEAD key file (`providers.key`), sealing/opening, CSPRNG tokens, SHA-256 digests. |
| `crates/nexus-db` | Tier 1 · Service | PostgreSQL pool, embedded SQLx migrations, advisory lock, audit writes, session lookups. |
| `crates/nexus-mail` | Tier 1 · Service | Outbound SMTP TLS/STARTTLS transport, sender self-tests, and invitation delivery. |
| `crates/nexus-oauth` | Tier 1 · Service | External OIDC discovery/exchange, GitHub/Facebook OAuth, Apple ES256 client secrets, GitHub manifest conversion. |
| `crates/nexus-inference` | Tier 1 · Service | Outbound OpenAI-compatible chat completions for optional admin-enabled web inference. |
| `crates/nexus-accounts` | Tier 2 · Feature | Member admission, directory reads, profile updates, provider credential storage, sessions, login attempts. |
| `crates/nexus-invitations` | Tier 2 · Feature | 24-hour single-use invitations, SMTP sender persistence, revocation, redemption validation. |
| `crates/nexus-workspace` | Tier 2 · Feature | Private Markdown drafts, optimistic saves, immutable editions, sharing, discussions, live presence hub. |
| `crates/nexus-studio` | Tier 2 · Feature | 8-slot presence room hub, WebRTC signaling relay, multi-file shared bundles, timeline forks, and bundle assistant. |
| `crates/nexus-server` | Tier 3 · Server | `axum` router grouped by deadline policy, browser checks, CSP nonces, embedded assets, `nexus` binary. |
| `crates/nexus-xtask` | Meta · Tooling | Structural verification for crate tiers, lints, `//! ## Invariants`, `AGENTS.md`, and UI hygiene. |
| `migrations/` | Schema | LF-only SQLx migrations verified by byte checksum in release tests. |
| `ui/src/` | Client SPA | Root startup (`app.ts`, `app.css`, `index.html`, lazy `editor.ts`) and vertical feature areas (`transport`, `shell`, `auth`, `account`, `people`, `admin`, `invitations`, `workspace`). |
| `ui/docs/` | Field Guide | Static site generator compiling `design/*.md` and illustrations into embedded Rust asset maps. |
| `ui/unit/` | Client Unit Tests | Pure-Node tests driving state machines, wire schemas, and parsers without a DOM or Rust build. |
| `ui/test/` | Built UI Tests | JSDOM suites exercising the built SPA bundle and every generated field-guide page. |
| `tests/` | End-to-End Tests | Docker Compose smoke, workspace isolation, and Caddy release verification scripts. |

## Key Invariants

- **Strict downward crate dependencies:** Tier 0 has no internal dependencies; Tier 1 depends only on Tier 0; Tier 2 depends only on Tiers 0 and 1 with zero peer edges; Tier 3 coordinates cross-feature transactions (such as invitation redemption during sign-in or invitation revocation when decommissioning a member).
- **No `axum` types below Tier 3:** Feature crates take explicit session digests and typed payloads and return `nexus_core::Result`.
- **Single-writer optimistic concurrency:** Draft saves and pending-member decisions check expected revisions inside a transaction serialized by the PostgreSQL advisory lock (`nexus_db::lock`), and no outbound network call runs while that lock is held.
- **Browser boundary enforcement:** Every route passes through `Host` authority validation, security headers (`Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, CSP), and per-route deadlines (`3s` health, `60s` mail/OAuth, `15s` ordinary API/UI). POST requests require matching `Origin`, non-cross-site `Sec-Fetch-Site`, and `X-Nexus-Request` (except Apple's cross-site `form_post` redirect).
- **TypeScript and CSS discipline:** Every handwritten module under `ui/src/` opens with `// Scope:` and `// Excludes:`, validates wire payloads with Valibot before dispatch, never imports CSS from TypeScript, and never uses `index.ts` barrels. `ui/src/app.css` owns cascade order via `@layer` and imports every feature stylesheet so zero orphan stylesheets ship.
