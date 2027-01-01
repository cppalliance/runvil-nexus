//! External OIDC and OAuth 2.0 provider handshakes, Apple ES256 client secrets, and GitHub manifest conversion.
//!
//! ## Invariants
//! - Tier 1 (service): depends only on `nexus-core` within the workspace.
//! - Outbound HTTP uses HTTPS-only clients with redirects disabled and a 12-second timeout.
//! - Never reads or writes PostgreSQL; callers persist PKCE verifiers, nonces, and encrypted credentials.

mod oidc;
mod social;

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use nexus_core::{Error, GOOGLE_PROVIDER, ProviderCredentials, Result, validate_github_code};
use serde_json::json;

pub use crate::oidc::{AuthorizationStart, Broker, exchange_oidc, start_oidc};
pub use crate::social::{authorize_social, exchange_social};

/// Builds a hardened HTTPS-only client for outbound identity-provider requests.
///
/// # Errors
/// Returns [`Error`] if TLS initialization fails.
pub fn http_client() -> Result<reqwest::Client> {
    reqwest::ClientBuilder::new()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Runvil-Nexus")
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| Error::bad("Unable to initialize HTTPS."))
}

/// Computes the canonical OAuth/OIDC callback URL for `provider` under `origin`.
#[must_use]
pub fn redirect_uri(origin: &str, has_broker: bool, provider: &str) -> String {
    if has_broker || provider == GOOGLE_PROVIDER {
        format!("{origin}/auth/callback")
    } else {
        format!("{origin}/auth/callback/{provider}")
    }
}

/// Derives the runtime client secret for `provider`, minting a short-lived ES256 JWT for Sign in with Apple.
///
/// # Errors
/// Returns [`Error`] if Apple Team ID, Key ID, or `.p8` PEM material is invalid.
pub fn runtime_secret(creds: &ProviderCredentials, provider: &str) -> Result<String> {
    if provider != "apple" {
        return Ok(creds.client_secret.clone());
    }
    let bad = || Error::bad("Check the Apple team ID, key ID and Sign in with Apple .p8 file.");
    if [&creds.team_id, &creds.key_id]
        .iter()
        .any(|s| s.len() != 10 || !s.bytes().all(|b| b.is_ascii_alphanumeric()))
    {
        return Err(bad());
    }
    let mut header = jsonwebtoken::Header::new(jsonwebtoken::Algorithm::ES256);
    header.kid = Some(creds.key_id.clone());
    let iat = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| bad())?
        .as_secs();
    let key = jsonwebtoken::EncodingKey::from_ec_pem(creds.client_secret.as_bytes())
        .map_err(|_| bad())?;
    jsonwebtoken::encode(
        &header,
        &json!({
            "iss": creds.team_id,
            "iat": iat,
            "exp": iat + 300,
            "aud": "https://appleid.apple.com",
            "sub": creds.client_id
        }),
        &key,
    )
    .map_err(|_| bad())
}

/// Converts a GitHub App manifest code into freshly created OAuth credentials.
///
/// # Errors
/// Returns [`Error`] if `code` is malformed or the GitHub API rejects the conversion.
pub async fn convert_github_manifest(code: &str) -> Result<ProviderCredentials> {
    validate_github_code(code)?;
    let fail = || Error::bad("GitHub setup failed.");
    http_client()?
        .post(format!(
            "https://api.github.com/app-manifests/{code}/conversions"
        ))
        .send()
        .await
        .map_err(|_| fail())?
        .error_for_status()
        .map_err(|_| fail())?
        .json::<ProviderCredentials>()
        .await
        .map_err(|_| fail())
}
