//! Direct-message and snapshot-discussion thread loading, idempotent sends, read markers, and mutes.

use nexus_core::{Error, Result, validate_message_input};
use nexus_db::db_error;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::Context;
use crate::presence::Presence;

/// Mutation on either a direct-message thread (`key > 0`) or a snapshot discussion (`key < 0`).
#[derive(Debug, Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
pub enum ThreadAction {
    /// Appends a message idempotently keyed by `(sender, operation)`.
    Send {
        /// Thread key: positive member ID for DM, negative edition ID for discussion.
        key: i32,
        /// Caller-generated idempotency key.
        operation: String,
        /// Message body (1..=8000 bytes).
        body: String,
        /// Optional quoted excerpt from a shared edition (empty for DMs).
        quote: String,
    },
    /// Advances the caller's read cursor up to message `id`.
    Seen {
        /// Target thread key.
        key: i32,
        /// Highest message ID seen.
        id: i32,
    },
    /// Mutes or unmutes desktop/toast notifications for `key`.
    Mute {
        /// Target thread key.
        key: i32,
        /// Whether notifications are muted.
        muted: bool,
    },
}

impl Context {
    async fn participants(&mut self, key: i32) -> Result<Vec<i32>> {
        if key < 0 {
            return self
                .audience(key.checked_neg().ok_or(Error::MISSING)?)
                .await;
        }
        if key == self.me {
            return Err(Error::MISSING);
        }
        sqlx::query("SELECT id FROM users WHERE id=$1 AND status='active'")
            .bind(key)
            .fetch_optional(&mut *self.tx)
            .await
            .map_err(|e| db_error(&e))?
            .ok_or(Error::MISSING)?;
        Ok(vec![self.me, key])
    }
}

/// Loads up to 50 messages before `before`, active viewers (for edition discussions), and participants.
///
/// # Errors
/// Returns [`Error::MISSING`] if the caller is not an authorized participant of `key`.
pub async fn load_thread(
    pool: &PgPool,
    live: &Presence,
    session_digest: &[u8],
    expected_member: Option<i32>,
    key: i32,
    before: Option<i32>,
) -> Result<Value> {
    let mut ctx = Context::begin(pool, live, session_digest, expected_member, false).await?;
    let members = ctx.participants(key).await?;
    let viewers: Vec<i32> = if key < 0 {
        let edition_id = key.checked_neg().ok_or(Error::MISSING)?;
        ctx.live
            .online(Some(edition_id))
            .into_iter()
            .filter(|id| members.contains(id))
            .collect()
    } else {
        vec![]
    };
    let messages: Vec<Value> = sqlx::query_scalar(
        "SELECT json_build_object('id',id,'sender',sender,'body',body,'quote',quote,'sent',sent)
         FROM messages
         WHERE id<$3 AND (edition=-$2 OR (recipient=$1 AND sender=$2) OR (sender=$1 AND recipient=$2))
         ORDER BY id DESC LIMIT 50",
    )
    .bind(ctx.me)
    .bind(key)
    .bind(before.unwrap_or(i32::MAX))
    .fetch_all(&mut *ctx.tx)
    .await
    .map_err(|e| db_error(&e))?;

    Ok(json!({
        "viewers": viewers,
        "messages": messages,
        "members": members,
    }))
}

/// Applies a thread send, seen, or mute action and notifies affected members.
///
/// # Errors
/// Returns [`Error::MISSING`] if unauthorized or [`nexus_core::ErrorKind::BadRequest`] on invalid lengths.
pub async fn update_thread(
    pool: &PgPool,
    live: &Presence,
    session_digest: &[u8],
    expected_member: Option<i32>,
    action: ThreadAction,
) -> Result<Value> {
    let mut ctx = Context::begin(pool, live, session_digest, expected_member, true).await?;
    let me = ctx.me;
    let mut refresh = vec![me];
    match action {
        ThreadAction::Send {
            key,
            operation,
            body,
            quote,
        } => {
            refresh = ctx.participants(key).await?;
            validate_message_input(key, &operation, &body, &quote)?;
            sqlx::query(
                "INSERT INTO messages(sender,recipient,edition,operation,body,quote)
                 VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(sender,operation) DO NOTHING",
            )
            .bind(me)
            .bind((key > 0).then_some(key))
            .bind((key < 0).then_some(-key))
            .bind(operation)
            .bind(body)
            .bind(quote)
            .execute(&mut *ctx.tx)
            .await
            .map_err(|e| db_error(&e))?;
        }
        ThreadAction::Seen { key, id } => {
            ctx.participants(key).await?;
            sqlx::query(
                "INSERT INTO thread_state(member,thread,seen)
                 SELECT $1,$2,id FROM messages
                 WHERE id=$3 AND (edition=-$2 OR (recipient=$1 AND sender=$2) OR (sender=$1 AND recipient=$2))
                 ON CONFLICT(member,thread) DO UPDATE SET seen=greatest(thread_state.seen,excluded.seen)",
            )
            .bind(me)
            .bind(key)
            .bind(id)
            .execute(&mut *ctx.tx)
            .await
            .map_err(|e| db_error(&e))?;
        }
        ThreadAction::Mute { key, muted } => {
            ctx.participants(key).await?;
            sqlx::query(
                "INSERT INTO thread_state(member,thread,muted) VALUES ($1,$2,$3)
                 ON CONFLICT(member,thread) DO UPDATE SET muted=$3",
            )
            .bind(me)
            .bind(key)
            .bind(muted)
            .execute(&mut *ctx.tx)
            .await
            .map_err(|e| db_error(&e))?;
        }
    }
    ctx.finish(&refresh, json!({})).await
}
