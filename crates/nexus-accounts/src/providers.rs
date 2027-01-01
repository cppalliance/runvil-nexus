//! Installation-owned OAuth/OIDC provider storage and GitHub App manifest handshakes.

use nexus_core::{Error, ProviderCredentials, Result, validate_provider_credentials};
use nexus_crypto::{SealingKey, hash, secret};
use nexus_db::db_error;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;

/// Installation flags required by provider configuration operations.
#[derive(Debug, Clone, Copy)]
pub struct ProviderConfig<'a> {
    /// Canonical installation origin URL.
    pub origin: &'a str,
    /// Human-readable site name.
    pub site: &'a str,
    /// Whether origin is loopback HTTP.
    pub local: bool,
    /// Whether an external OIDC broker is configured.
    pub has_broker: bool,
}

/// Request payload for saving encrypted OAuth/OIDC credentials.
#[derive(Debug, Deserialize)]
pub struct ProviderSaveInput {
    /// Client ID, secret, and optional Apple identifiers.
    #[serde(flatten)]
    pub credentials: ProviderCredentials,
    /// Whether overwriting already saved credentials is explicitly authorized.
    #[serde(default)]
    pub replace: bool,
}

/// Reads and decrypts enabled provider credentials together with their monotonic generation counter.
///
/// # Errors
/// Returns [`Error`] if the provider is disabled, unconfigured, or decryption fails.
pub async fn read_provider(
    pool: &PgPool,
    key: &SealingKey,
    has_broker: bool,
    provider: &str,
) -> Result<(Option<ProviderCredentials>, i64)> {
    let (blob, generation): (Option<Vec<u8>>, i64) =
        sqlx::query_as("SELECT credentials,generation FROM providers WHERE name=$1 AND enabled")
            .bind(provider)
            .fetch_optional(pool)
            .await
            .map_err(|e| db_error(&e))?
            .ok_or_else(|| Error::denied("Sign-in unavailable."))?;
    if has_broker {
        return Ok((None, generation));
    }
    let blob = blob.ok_or_else(|| Error::bad("Set up this provider first."))?;
    Ok((
        Some(key.open::<ProviderCredentials>(provider, blob)?),
        generation,
    ))
}

/// Validates, seals, and stores OAuth/OIDC credentials for `provider` as an administrator.
///
/// # Errors
/// Returns [`Error`] if unauthorized, an external broker is active, validation fails, or credentials already exist without `replace`.
pub async fn save_provider(
    pool: &PgPool,
    key: &SealingKey,
    session_digest: &[u8],
    cfg: ProviderConfig<'_>,
    provider: &str,
    creds: ProviderCredentials,
    replace: bool,
) -> Result<()> {
    let actor = nexus_db::admin_session(pool, session_digest).await?;
    if cfg.has_broker {
        return Err(Error::bad("This installation uses an external broker."));
    }
    validate_provider_credentials(provider, &creds, cfg.local)?;
    nexus_oauth::runtime_secret(&creds, provider)?;
    let sealed = key.seal(&creds, provider)?;

    let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;
    let n = sqlx::query(
        "UPDATE providers SET credentials=$1,enabled=true,generation=generation+1
         WHERE name=$2 AND ($3 OR credentials IS NULL)",
    )
    .bind(sealed)
    .bind(provider)
    .bind(replace)
    .execute(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?
    .rows_affected();
    if n != 1 {
        return Err(Error::bad(
            "Already configured. Refresh to replace the credentials.",
        ));
    }
    nexus_db::audit(&mut tx, Some(actor), "Configured sign-in", provider).await?;
    tx.commit().await.map_err(|e| db_error(&e))?;
    Ok(())
}

/// Creates a browser-bound GitHub App manifest registration state and payload.
///
/// # Errors
/// Returns [`Error`] if the caller is not an administrator or an external broker is active.
pub async fn create_github_manifest(
    pool: &PgPool,
    session_digest: &[u8],
    cfg: ProviderConfig<'_>,
) -> Result<Value> {
    nexus_db::admin_session(pool, session_digest).await?;
    if cfg.has_broker {
        return Err(Error::bad("This installation uses an external broker."));
    }
    let state = secret();
    sqlx::query(
        "INSERT INTO github_setup(session_hash,state_hash) VALUES($1,$2)
         ON CONFLICT(session_hash) DO UPDATE SET state_hash=excluded.state_hash,expires=excluded.expires",
    )
    .bind(session_digest)
    .bind(hash(&state))
    .execute(pool)
    .await
    .map_err(|e| db_error(&e))?;

    // GitHub requires a webhook URL whenever hook_attributes is present,
    // even for an inactive hook. Sign-in needs no webhook.
    Ok(json!({
        "state": state,
        "manifest": {
            "url": cfg.origin,
            "name": cfg.site.chars().take(34).collect::<String>(),
            "redirect_url": format!("{}/admin/github-return", cfg.origin),
            "callback_urls": [nexus_oauth::redirect_uri(cfg.origin, false, "github")],
            "public": true,
            "default_permissions": { "emails": "read" },
            "default_events": []
        }
    }))
}

/// Verifies and consumes a pending GitHub App manifest setup state, converts the code, and stores credentials.
///
/// # Errors
/// Returns [`Error`] if state verification, GitHub conversion, or credential storage fails.
pub async fn consume_github_manifest(
    pool: &PgPool,
    key: &SealingKey,
    session_digest: &[u8],
    cfg: ProviderConfig<'_>,
    code: Option<&str>,
    state: Option<&str>,
) -> Result<()> {
    nexus_db::admin_session(pool, session_digest).await?;
    let fail = || Error::bad("GitHub setup failed.");
    let code = code.ok_or_else(fail)?;
    let state = state.ok_or_else(fail)?;
    nexus_core::validate_github_code(code)?;
    let n = sqlx::query(
        "DELETE FROM github_setup WHERE session_hash=$1 AND state_hash=$2 AND expires>now()",
    )
    .bind(session_digest)
    .bind(hash(state))
    .execute(pool)
    .await
    .map_err(|e| db_error(&e))?
    .rows_affected();
    if n != 1 {
        return Err(fail());
    }
    let creds = nexus_oauth::convert_github_manifest(code).await?;
    save_provider(pool, key, session_digest, cfg, "github", creds, false).await
}
