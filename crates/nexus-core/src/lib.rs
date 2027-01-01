//! Vocabulary types, public errors, line diffs, and pure validation rules for Runvil Nexus.
//!
//! ## Invariants
//! - Tier 0 (vocabulary): depends on no internal workspace crates.
//! - Performs no network, filesystem, or database I/O.
//! - Every error variant maps to a stable public category without leaking secrets or internal paths.

mod diff;
mod error;
mod types;
mod validation;

pub use crate::diff::{DiffKind, DiffLine, compute_line_diff, format_unified_patch};
pub use crate::error::{Error, ErrorKind, LoginCode, Result};
pub use crate::types::{
    BundleFile, GOOGLE_ISSUER, GOOGLE_PROVIDER, InferenceConfig, MailConfig, PendingRef, Profile,
    ProviderCredentials,
};
pub use crate::validation::{
    domain_keys, domain_rule, validate_avatar_jpeg, validate_bundle_files, validate_bundle_name,
    validate_bundle_path, validate_display_name, validate_domain, validate_email,
    validate_github_code, validate_google_photo, validate_inference_config, validate_mail_host,
    validate_markdown_document, validate_message_input, validate_patch_meta,
    validate_provider_credentials, verified_domain,
};
