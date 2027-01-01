//! Session tokens, operator setup links, and short-lived OAuth login attempts.

use nexus_core::{Error, PendingRef, Result};
use nexus_crypto::{hash, secret};
use nexus_db::db_error;
use sqlx::{PgConnection, PgPool};

/// Persisted browser-bound OAuth/OIDC attempt retrieved and deleted once on callback.
#[derive(Debug, sqlx::FromRow)]
pub struct LoginAttempt {
    /// Provider slug that initiated the login.
    pub provider: String,
    /// OIDC nonce expected in the ID token.
    pub nonce: String,
    /// PKCE code verifier paired with the authorization request.
    pub verifier: String,
    /// Session digest when linking an additional login to an existing user.
    pub link_session: Option<Vec<u8>>,
    /// Provider credential generation recorded when the login started.
    pub generation: i64,
    /// Optional hashed invitation token attached to this sign-in.
    pub invitation: Option<Vec<u8>>,
    /// Optional pending user ID for administrator login transfer.
    pub transfer_user: Option<i32>,
    /// Optimistic revision of `transfer_user`.
    pub transfer_revision: Option<i64>,
}

/// Parameters for storing a new browser-bound OAuth/OIDC attempt.
#[derive(Debug)]
pub struct NewAttempt<'a> {
    /// Raw OAuth CSRF state token (hashed before storage).
    pub state: &'a str,
    /// Raw browser binding cookie value (hashed before storage).
    pub browser_token: &'a str,
    /// Provider slug.
    pub provider: &'a str,
    /// OIDC nonce.
    pub nonce: &'a str,
    /// PKCE verifier.
    pub verifier: &'a str,
    /// Optional hashed session when linking a provider.
    pub link_session: Option<Vec<u8>>,
    /// Provider credential generation.
    pub generation: i64,
    /// Optional hashed invitation token.
    pub invitation: Option<Vec<u8>>,
    /// Optional pending transfer target.
    pub transfer: Option<PendingRef>,
}

/// Issues a fresh single-use operator setup link and returns its full URL (`<origin>/#operator=<token>`).
///
/// # Errors
/// Returns an error if writing the setup link digest fails.
pub async fn issue_operator_link(pool: &PgPool, origin: &str) -> anyhow::Result<String> {
    let token = secret();
    sqlx::query(
        "INSERT INTO setup_links (login,digest) VALUES ('operator',$1)
         ON CONFLICT(login) DO UPDATE SET digest=excluded.digest,expires=excluded.expires",
    )
    .bind(hash(&token))
    .execute(pool)
    .await?;
    Ok(format!("{origin}/#operator={token}"))
}

/// Atomically consumes a single-use operator setup token inside a locked transaction.
///
/// # Errors
/// Returns [`Error`] with [`nexus_core::ErrorKind::Forbidden`] if the token expired or was already used.
pub async fn redeem_operator_token(conn: &mut PgConnection, token: &str) -> Result<()> {
    let n = sqlx::query(
        "DELETE FROM setup_links WHERE digest=$1 AND expires>now() AND login='operator'",
    )
    .bind(hash(token))
    .execute(conn)
    .await
    .map_err(|e| db_error(&e))?
    .rows_affected();
    if n == 0 {
        return Err(Error::denied(
            "This link expired or was used. Generate a new administrator link.",
        ));
    }
    Ok(())
}

/// Replaces any previous session for `old_session_digest` and returns a fresh plaintext session token.
///
/// # Errors
/// Returns an internal [`Error`] if inserting the new session row fails.
pub async fn create_session(
    conn: &mut PgConnection,
    old_session_digest: &[u8],
    user_id: i32,
) -> Result<String> {
    let token = secret();
    sqlx::query("DELETE FROM sessions WHERE digest=$1 OR expires<=now()")
        .bind(old_session_digest)
        .execute(&mut *conn)
        .await
        .map_err(|e| db_error(&e))?;
    sqlx::query("INSERT INTO sessions(digest,user_id) VALUES ($1,$2)")
        .bind(hash(&token))
        .bind(user_id)
        .execute(&mut *conn)
        .await
        .map_err(|e| db_error(&e))?;
    Ok(token)
}

/// Deletes both the active session and any in-flight login attempt associated with the browser cookies.
///
/// # Errors
/// Returns an internal [`Error`] if deletion fails.
pub async fn logout(pool: &PgPool, session_digest: &[u8], attempt_digest: &[u8]) -> Result<()> {
    sqlx::query("DELETE FROM sessions WHERE digest=$1")
        .bind(session_digest)
        .execute(pool)
        .await
        .map_err(|e| db_error(&e))?;
    sqlx::query("DELETE FROM attempts WHERE browser_hash=$1")
        .bind(attempt_digest)
        .execute(pool)
        .await
        .map_err(|e| db_error(&e))?;
    Ok(())
}

/// Verifies that the caller's session was created within the last 10 minutes before linking a provider.
///
/// # Errors
/// Returns [`Error`] with [`nexus_core::ErrorKind::Forbidden`] when the session is older than 10 minutes.
pub async fn require_recent_session(pool: &PgPool, session_digest: &[u8]) -> Result<()> {
    let recent: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sessions WHERE digest=$1 AND created>now()-interval '10 minutes')",
    )
    .bind(session_digest)
    .fetch_one(pool)
    .await
    .map_err(|e| db_error(&e))?;
    if !recent {
        return Err(Error::denied("Sign in again before linking a provider."));
    }
    Ok(())
}

/// Checks whether a pending user's provider login is eligible to transfer to `admin_id`.
///
/// # Errors
/// Returns [`Error`] with [`nexus_core::ErrorKind::BadRequest`] if the pending request changed or the provider is already linked.
pub async fn verify_transfer_eligibility(
    pool: &PgPool,
    admin_id: i32,
    provider: &str,
    source: PendingRef,
) -> Result<()> {
    let eligible: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT FROM users u JOIN identities i ON i.user_id=u.id
         WHERE u.id=$1 AND u.revision=$2 AND u.status='pending' AND NOT u.admin
           AND i.provider=$3
           AND NOT EXISTS (SELECT FROM identities WHERE user_id=$4 AND provider=$3))",
    )
    .bind(source.id)
    .bind(source.revision)
    .bind(provider)
    .bind(admin_id)
    .fetch_one(pool)
    .await
    .map_err(|e| db_error(&e))?;
    if !eligible {
        return Err(Error::bad(
            "Request changed or provider already connected. Refresh People.",
        ));
    }
    Ok(())
}

/// Cleans expired attempts and inserts a new browser-bound OAuth/OIDC login attempt.
///
/// # Errors
/// Returns an internal [`Error`] if the database write fails.
pub async fn create_attempt(pool: &PgPool, attempt: NewAttempt<'_>) -> Result<()> {
    sqlx::query("DELETE FROM attempts WHERE expires<=now()")
        .execute(pool)
        .await
        .map_err(|e| db_error(&e))?;
    sqlx::query(
        "INSERT INTO attempts(state_hash,browser_hash,provider,nonce,verifier,link_session,generation,invitation,transfer_user,transfer_revision)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
    )
    .bind(hash(attempt.state))
    .bind(hash(attempt.browser_token))
    .bind(attempt.provider)
    .bind(attempt.nonce)
    .bind(attempt.verifier)
    .bind(attempt.link_session)
    .bind(attempt.generation)
    .bind(attempt.invitation)
    .bind(attempt.transfer.map(|s| s.id))
    .bind(attempt.transfer.map(|s| s.revision))
    .execute(pool)
    .await
    .map_err(|e| db_error(&e))?;
    Ok(())
}

/// Atomically consumes a matching unexpired login attempt for `(state, attempt_digest)`.
///
/// # Errors
/// Returns [`Error`] with [`nexus_core::ErrorKind::Forbidden`] if no matching unexpired attempt exists.
pub async fn take_attempt(
    pool: &PgPool,
    state: &str,
    attempt_digest: &[u8],
) -> Result<LoginAttempt> {
    sqlx::query_as(
        "DELETE FROM attempts WHERE state_hash=$1 AND browser_hash=$2 AND expires>now()
         RETURNING provider,nonce,verifier,link_session,generation,invitation,transfer_user,transfer_revision",
    )
    .bind(hash(state))
    .bind(attempt_digest)
    .fetch_optional(pool)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or_else(|| Error::denied("Login failed."))
}

/// Verifies inside a locked transaction that `provider` remains enabled at `expected_generation`.
///
/// # Errors
/// Returns [`Error`] with [`nexus_core::ErrorKind::Forbidden`] if the provider was disabled or rotated mid-login.
pub async fn check_provider_generation(
    conn: &mut PgConnection,
    provider: &str,
    expected_generation: i64,
) -> Result<()> {
    let allowed: bool =
        sqlx::query_scalar("SELECT enabled AND generation=$2 FROM providers WHERE name=$1")
            .bind(provider)
            .bind(expected_generation)
            .fetch_one(conn)
            .await
            .map_err(|e| db_error(&e))?;
    if !allowed {
        return Err(Error::denied("Login failed."));
    }
    Ok(())
}
