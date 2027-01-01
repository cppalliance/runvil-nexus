//! Private Markdown drafts, immutable snapshots, sharing, discussions, and live presence invalidation.
//!
//! ## Invariants
//! - Tier 2 (feature): depends only on `nexus-core` and `nexus-db` within the workspace.
//! - Contains no HTTP transport or `axum` types; every operation binds writes to the tab's member ID under PostgreSQL locks.
//! - Releases all locks before broadcasting coalesced invalidations; authorized HTTP reads supply all state.

mod documents;
mod presence;
mod threads;

use nexus_core::{Error, Result};
use nexus_db::db_error;
use serde_json::Value;
use sqlx::{PgPool, Postgres, Transaction};

pub use crate::documents::{DraftInput, PublicationAction, open, publish, read_edition, save};
pub use crate::presence::Presence;
pub use crate::threads::{ThreadAction, load_thread, update_thread};

/// Authorized transactional workspace context bound to one active member's tab.
pub(crate) struct Context {
    pub(crate) me: i32,
    pub(crate) tx: Transaction<'static, Postgres>,
    pub(crate) live: Presence,
}

impl Context {
    pub(crate) async fn begin(
        pool: &PgPool,
        live: &Presence,
        session_digest: &[u8],
        expected_member: Option<i32>,
        write: bool,
    ) -> Result<Self> {
        let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
        if write {
            nexus_db::lock(&mut tx).await?;
        }
        let me: i32 = sqlx::query_scalar(
            "SELECT user_id FROM sessions JOIN users ON users.id=user_id
             WHERE digest=$1 AND expires>now() AND status='active'",
        )
        .bind(session_digest)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| db_error(&e))?
        .ok_or_else(|| Error::denied("Sign in again."))?;

        if expected_member != Some(me) {
            return Err(Error::denied("Account changed. Reload the page."));
        }
        Ok(Self {
            me,
            tx,
            live: live.clone(),
        })
    }

    pub(crate) async fn finish(self, members: &[i32], value: Value) -> Result<Value> {
        self.tx.commit().await.map_err(|e| db_error(&e))?;
        self.live.refresh(members);
        Ok(value)
    }

    pub(crate) async fn audience(&mut self, edition_id: i32) -> Result<Vec<i32>> {
        let ids: Vec<i32> =
            sqlx::query_scalar("SELECT member FROM edition_access WHERE edition=$1")
                .bind(edition_id)
                .fetch_all(&mut *self.tx)
                .await
                .map_err(|e| db_error(&e))?;
        if !ids.contains(&self.me) {
            return Err(Error::MISSING);
        }
        Ok(ids)
    }
}

/// Loads the authenticated Home/Inbox dashboard snapshot (people, private files, shares, threads).
///
/// # Errors
/// Returns [`Error`] if the session is invalid or the tab member header mismatches.
pub async fn home(
    pool: &PgPool,
    live: &Presence,
    session_digest: &[u8],
    expected_member: Option<i32>,
) -> Result<Value> {
    let mut ctx = Context::begin(pool, live, session_digest, expected_member, false).await?;
    let data = sqlx::query_scalar::<_, Value>(include_str!("home.sql"))
        .bind(ctx.me)
        .bind(ctx.live.online(None))
        .fetch_one(&mut *ctx.tx)
        .await
        .map_err(|e| db_error(&e))?;
    Ok(data)
}

/// Authorizes a live presence subscription for `member` and optional `edition`.
///
/// # Errors
/// Returns [`Error::MISSING`] or [`nexus_core::ErrorKind::Forbidden`] when the caller lacks access.
pub async fn authorize_watch(
    pool: &PgPool,
    session_digest: &[u8],
    member: i32,
    edition: Option<i32>,
) -> Result<()> {
    if nexus_db::active_session(pool, session_digest).await?.0 != member {
        return Err(Error::MISSING);
    }
    if let Some(id) = edition {
        sqlx::query("SELECT 1 FROM edition_access WHERE edition=$1 AND member=$2")
            .bind(id)
            .bind(member)
            .fetch_optional(pool)
            .await
            .map_err(|e| db_error(&e))?
            .ok_or(Error::MISSING)?;
    }
    Ok(())
}
