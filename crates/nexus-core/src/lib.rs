//! Vocabulary types, public errors, and pure validation rules for Runvil Nexus.
//!
//! ## Invariants
//! - Tier 0 (vocabulary): depends on no internal workspace crates.
//! - Performs no network, filesystem, or database I/O.
//! - Every error variant maps to a stable public category without leaking secrets or internal paths.

mod error;
mod types;
mod validation;

pub use crate::error::{Error, ErrorKind, LoginCode, Result};
pub use crate::types::{
    GOOGLE_ISSUER, GOOGLE_PROVIDER, MailConfig, PendingRef, Profile, ProviderCredentials,
};
pub use crate::validation::{
    domain_keys, domain_rule, validate_avatar_jpeg, validate_display_name, validate_domain,
    validate_email, validate_github_code, validate_google_photo, validate_mail_host,
    validate_markdown_document, validate_message_input, validate_provider_credentials,
    verified_domain,
};
