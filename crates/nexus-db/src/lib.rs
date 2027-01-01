//! PostgreSQL pool setup, migrations, advisory locking, audit writes, and session lookups.
//!
//! ## Invariants
//! - Tier 1 (service): depends only on `nexus-core` within the workspace.
//! - Database migrations live in the repository root `migrations/` directory with LF line endings.
//! - Translates raw `sqlx::Error` into opaque [`nexus_core::Error`] values so SQL internals never reach clients.

use std::time::Duration;

use nexus_core::{Error, ErrorKind, Result};
use sqlx::{Connection, PgConnection, PgPool, postgres::PgPoolOptions};

/// Connects a dedicated migration connection, runs embedded `sqlx` migrations, and builds the runtime pool.
///
/// Enforces a 12-second `statement_timeout` on pooled connections and verifies that `demo` mode matches
/// the installation record so simulated test accounts never share a database with production accounts.
///
/// # Errors
/// Returns an error if PostgreSQL is unreachable, migrations fail, or the installation mode mismatches.
pub async fn connect_and_migrate(database_url: &str, demo: bool) -> anyhow::Result<PgPool> {
    let mut migration =
        tokio::time::timeout(Duration::from_secs(8), PgConnection::connect(database_url)).await??;
    sqlx::migrate!("../../migrations")
        .run(&mut migration)
        .await?;
    drop(migration);

    let pool = PgPoolOptions::new()
        .max_connections(12)
        .acquire_timeout(Duration::from_secs(8))
        .after_connect(|conn, _| {
            Box::pin(async move {
                sqlx::query("SET statement_timeout = '12s'")
                    .execute(conn)
                    .await?;
                Ok(())
            })
        })
        .connect(database_url)
        .await?;

    let matching: bool = sqlx::query_scalar(
        "INSERT INTO installation(singleton,local_test) VALUES (true,$1)
         ON CONFLICT(singleton) DO UPDATE SET singleton=true RETURNING local_test=$1",
    )
    .bind(demo)
    .fetch_one(&pool)
    .await?;

    anyhow::ensure!(
        matching,
        "Test and real accounts require separate databases. Start a fresh Compose project when changing modes."
    );
    Ok(pool)
}

/// Maps a raw `sqlx::Error` into an opaque [`ErrorKind::Internal`] error and logs only its discriminant.
#[must_use]
pub fn db_error(err: &sqlx::Error) -> Error {
    eprintln!(
        "Database operation failed: {:?}",
        std::mem::discriminant(err)
    );
    Error::new(
        ErrorKind::Internal,
        "Database operation failed. Please retry.",
    )
}

/// Verifies database reachability with `SELECT 1`.
///
/// # Errors
/// Returns an internal [`Error`] if the database query fails.
pub async fn ping(pool: &PgPool) -> Result<()> {
    sqlx::query("SELECT 1")
        .execute(pool)
        .await
        .map_err(|e| db_error(&e))?;
    Ok(())
}

/// Acquires the installation-wide PostgreSQL transaction advisory lock.
///
/// Serializes admission decisions, link operations, administrator actions, and workspace write sequence allocation.
/// Callers must never perform outbound network calls while this transaction lock is held.
///
/// # Errors
/// Returns an internal [`Error`] if the lock statement fails.
pub async fn lock(conn: &mut PgConnection) -> Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(730881)")
        .execute(conn)
        .await
        .map_err(|e| db_error(&e))?;
    Ok(())
}

/// Appends one entry to the `audit` table inside the caller's transaction or connection.
///
/// # Errors
/// Returns an internal [`Error`] if the insert fails.
pub async fn audit(
    conn: &mut PgConnection,
    actor: Option<i32>,
    operation: &str,
    detail: &str,
) -> Result<()> {
    sqlx::query("INSERT INTO audit (actor,operation,detail) VALUES ($1,$2,$3)")
        .bind(actor)
        .bind(operation)
        .bind(detail)
        .execute(conn)
        .await
        .map_err(|e| db_error(&e))?;
    Ok(())
}

/// Looks up the active member ID and administrator flag for a hashed session cookie.
///
/// # Errors
/// Returns [`ErrorKind::Forbidden`] if no unexpired session belongs to an active user.
pub async fn active_session(pool: &PgPool, session_digest: &[u8]) -> Result<(i32, bool)> {
    sqlx::query_as(
        "SELECT u.id,u.admin FROM sessions s JOIN users u ON u.id=s.user_id
         WHERE s.digest=$1 AND expires>now() AND u.status='active'",
    )
    .bind(session_digest)
    .fetch_optional(pool)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or_else(|| Error::denied("An approved account is required."))
}

/// Looks up the active administrator ID for a hashed session cookie.
///
/// # Errors
/// Returns [`ErrorKind::Forbidden`] if the caller is not an active administrator.
pub async fn admin_session(pool: &PgPool, session_digest: &[u8]) -> Result<i32> {
    let (id, is_admin) = active_session(pool, session_digest).await?;
    if !is_admin {
        return Err(Error::denied("Administrator access required."));
    }
    Ok(id)
}

/// Looks up an active administrator or operator inside an existing connection or transaction.
///
/// # Errors
/// Returns [`ErrorKind::Forbidden`] if the session does not belong to an active admin or operator.
pub async fn invitation_sender(
    conn: &mut PgConnection,
    session_digest: &[u8],
) -> Result<(i32, bool)> {
    sqlx::query_as(
        "SELECT u.id,u.admin FROM sessions s JOIN users u ON u.id=s.user_id
         WHERE s.digest=$1 AND s.expires>now() AND u.status='active' AND (u.admin OR u.operator)",
    )
    .bind(session_digest)
    .fetch_optional(conn)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or_else(|| Error::denied("Invitation permission required."))
}
