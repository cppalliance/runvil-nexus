//! Shared domain and wire structs free of I/O or transport framework types.

use serde::{Deserialize, Serialize};

/// Canonical OIDC issuer URL for direct Google sign-in.
pub const GOOGLE_ISSUER: &str = "https://accounts.google.com";

/// Provider identifier used for Google across routes, database rows, and UI.
pub const GOOGLE_PROVIDER: &str = "google-oauth2";

/// Verified or self-asserted identity attributes returned by an authentication flow.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Profile {
    /// Identity issuer URI or local-mode tag.
    pub issuer: String,
    /// Stable subject identifier unique within `issuer`.
    pub subject: String,
    /// Provider slug (`github`, `google-oauth2`, `apple`, `windowslive`, `facebook`, `operator`, `local`).
    pub provider: String,
    /// Display name trimmed and length-bounded for storage.
    pub name: String,
    /// Optional email address supplied by the provider.
    pub email: Option<String>,
    /// Whether the provider verified ownership of `email`.
    pub verified: bool,
    /// Optional validated HTTPS portrait URL supplied by the provider.
    pub picture: Option<String>,
}

/// Optimistic concurrency reference to a pending member record.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
pub struct PendingRef {
    /// Pending user's numeric identifier.
    pub id: i32,
    /// Monotonic revision observed by the administrator before acting.
    pub revision: i64,
}

/// Installation-owned OAuth/OIDC credentials stored encrypted in PostgreSQL.
#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct ProviderCredentials {
    /// Public client or application identifier.
    pub client_id: String,
    /// Confidential client secret or Apple `.p8` PEM private key.
    pub client_secret: String,
    /// Apple 10-character Team ID (empty for other providers).
    #[serde(default)]
    pub team_id: String,
    /// Apple 10-character Key ID (empty for other providers).
    #[serde(default)]
    pub key_id: String,
}

impl std::fmt::Debug for ProviderCredentials {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ProviderCredentials")
            .field("client_id", &self.client_id)
            .field("client_secret", &"[redacted]")
            .field("team_id", &self.team_id)
            .field("key_id", &self.key_id)
            .finish()
    }
}

/// Outbound SMTP relay settings stored encrypted in PostgreSQL.
#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct MailConfig {
    /// SMTP server hostname.
    pub host: String,
    /// SMTP TLS (`465`) or STARTTLS (`587`) port.
    pub port: u16,
    /// SMTP authentication username.
    pub username: String,
    /// SMTP authentication password or app password.
    pub password: String,
    /// Verified sender email address.
    pub from: String,
}

impl std::fmt::Debug for MailConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MailConfig")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("username", &self.username)
            .field("password", &"[redacted]")
            .field("from", &self.from)
            .finish()
    }
}
