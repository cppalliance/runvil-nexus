# Crates

Every Rust package in the workspace lives in its own flat subdirectory here so Cargo enforces explicit dependency boundaries across the vocabulary, service, feature, server, and build-tooling tiers. Nothing lives at the root of this directory; shared workspace configuration and dependency pins stay in the repository root manifest.

- Dependencies across the server decomposition flow strictly downward from server to features to services to vocabulary, with peer feature crates isolated from one another.
- Every crate opens its root module with an invariants documentation section stating its tier, allowed internal dependencies, and guarantees.
- Every crate inherits workspace lint levels instead of setting crate-root deny attributes.
- Build-tooling crates stay outside the runtime tiers and depend on zero product crates.
