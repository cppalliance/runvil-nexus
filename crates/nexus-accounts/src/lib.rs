//! Member admission, directory reads, profile updates, provider credentials, and session lifecycle.
//!
//! ## Invariants
//! - Tier 2 (feature): depends only on `nexus-core` and Tier 1 services (`nexus-crypto`, `nexus-db`, `nexus-oauth`).
//! - Contains no HTTP transport or `axum` types; every operation receives explicit session digests and configuration.
//! - Serializes admission, transfer, and role changes under PostgreSQL advisory locks without holding locks across network calls.

mod admission;
mod directory;
mod providers;
mod sessions;

pub use crate::admission::{
    MemberChangeOutcome, PolicyUpdate, admit, change_member, claimed, finish_pending_delete,
    transfer, update_policy,
};
pub use crate::directory::{
    MeContext, ProfileUpdate, avatar_bytes, directory, me, settings, update_profile,
};
pub use crate::providers::{
    ProviderConfig, ProviderSaveInput, consume_github_manifest, create_github_manifest,
    read_provider, save_provider,
};
pub use crate::sessions::{
    LoginAttempt, NewAttempt, check_provider_generation, create_attempt, create_session,
    issue_operator_link, logout, redeem_operator_token, require_recent_session, take_attempt,
    verify_transfer_eligibility,
};
