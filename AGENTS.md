# Runvil Nexus

- Keep all Rust code inside `crates/` and all browser client code inside `ui/`.
- Keep local checks aligned with CI: if it passes locally, it should pass remotely.
- Fix warnings and surplus output at the source so tool output stays quiet and cheap.
- While major version is 0, there are no users: never add backward-compatibility shims or legacy code, and never describe how it used to work.
- Every crate and every UI source or test area directory has an `AGENTS.md` starting with `# <name>` and one short paragraph under 80 words in plain, short sentences without chained clauses: one sentence stating its single responsibility, one stating what it refuses to own or depend on, and up to two on its most surprising constraints. Omit lists of files, symbols, counts, and dependencies, and do not repeat root rules. If a crate's responsibility does not fit in one sentence, split the crate.
- Every aggregate directory (`crates/`, `ui/`, `ui/src/`, `ui/unit/`, `ui/test/`) has an `AGENTS.md` starting with `# <Family>` and one short paragraph under 80 words: what its children have in common, what belongs in a subdirectory, what stays at the root, where exceptions go, and why. Follow with family-wide rules that apply to everything below it. Omit lists of crates, files, symbols, counts, and dependencies, and do not repeat root rules.
- A line stays in any `AGENTS.md` only if it is non-obvious, stale-proof (names no files, symbols, counts, or dependency lists), at the right level, and actionable.

## Avatars

**No circular avatars EVER. Always use rounded rectangles.** Apply this to photos and initials at every size, including the app, Docs, mockups, and screenshots. Reuse the existing avatar style (23% corner radius).

## Engineering

- The server owns work, authority, credentials, and durable state; the client owns interaction with the user's device. Keep that boundary intact.
- Give each decision one owner. Validate untrusted input at every boundary and authorize every operation wherever it can be called.
- Distinguish sending, acceptance, and completion. A disconnect proves only that delivery stopped.
- Behavior changes ship with tests in the same change. Preserve behavior tests during refactors.
- If Cargo rejects a dependency cycle, the design is wrong, not the graph.
- Unsafe code is forbidden across the entire workspace.

## Verification

- UI build and tests: `npm --prefix ui run build && npm --prefix ui test`
- Rust formatting: `cargo fmt --all --check`
- Rust lint: `cargo clippy --workspace --all-targets --all-features -- -D warnings`
- Rust tests and doctests: `cargo test --workspace --all-features && cargo test --workspace --doc`
- Rust docs: `RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps --all-features`
- Structural checks: `cargo xtask tidy`
- End-to-end Docker Compose smoke check: `node tests/smoke.mjs`
