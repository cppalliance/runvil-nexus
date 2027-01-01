//! Private Markdown draft reads, optimistic-concurrency saves, snapshots, restoration, and revocation.

use nexus_core::{Error, Result, validate_markdown_document};
use nexus_db::db_error;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::Context;
use crate::presence::Presence;

/// Draft creation or update request validated before writing.
#[derive(Debug, Deserialize)]
pub struct DraftInput {
    /// Existing document ID when updating, or `None` to create a new draft.
    pub id: Option<i32>,
    /// Expected optimistic generation when updating an existing draft.
    pub generation: Option<i32>,
    /// Markdown filename (`*.md` or `*.markdown`).
    pub name: String,
    /// UTF-8 Markdown document text up to 1 MiB.
    pub body: String,
}

/// Publication, restoration, or reader-revocation command for a private document.
#[derive(Debug, Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
pub enum PublicationAction {
    /// Creates (or reuses an identical) immutable edition and optionally grants readers access.
    Snapshot {
        /// Owning document ID.
        id: i32,
        /// Expected document generation.
        generation: i32,
        /// Snapshot note up to 500 bytes.
        note: String,
        /// Teammate IDs granted access to the edition.
        readers: Vec<i32>,
    },
    /// Saves the current draft as a snapshot and restores an older edition's body.
    Restore {
        /// Owning document ID.
        id: i32,
        /// Expected document generation.
        generation: i32,
        /// Target edition ID to restore.
        edition: i32,
    },
    /// Removes a teammate's read access across every edition of document `id`.
    Revoke {
        /// Owning document ID.
        id: i32,
        /// Reader member ID to remove.
        member: i32,
    },
}

impl Context {
    async fn capacity(&mut self, bytes: usize) -> Result<()> {
        let used: i64 = sqlx::query_scalar(
            "SELECT coalesce((SELECT sum(octet_length(body)+1024) FROM documents WHERE owner=$1),0)
             + coalesce((SELECT sum(octet_length(e.body)+1024) FROM editions e JOIN documents d ON e.document=d.id WHERE owner=$1),0)",
        )
        .bind(self.me)
        .fetch_one(&mut *self.tx)
        .await
        .map_err(|e| db_error(&e))?;
        let added = i64::try_from(bytes).unwrap_or(i64::MAX);
        if used.saturating_add(added).saturating_add(1024) > 128 * 1024 * 1024 {
            return Err(Error::bad("Workspace storage limit reached (128 MiB)."));
        }
        Ok(())
    }

    // Snapshot only the acknowledged generation. Repeating an unchanged save reuses its edition.
    async fn snapshot(&mut self, id: i32, generation: i32, note: &str) -> Result<i32> {
        if note.len() > 500 {
            return Err(Error::bad("Shorten the snapshot note."));
        }
        let (version, same, size): (i32, Option<i32>, i32) = sqlx::query_as(
            "SELECT coalesce(e.version,0),
                    CASE WHEN e.name=d.name AND e.body=d.body THEN e.id END,
                    octet_length(d.body)
             FROM documents d LEFT JOIN editions e ON e.document=d.id
             WHERE d.id=$1 AND owner=$2 AND generation=$3
             ORDER BY version DESC LIMIT 1",
        )
        .bind(id)
        .bind(self.me)
        .bind(generation)
        .fetch_optional(&mut *self.tx)
        .await
        .map_err(|e| db_error(&e))?
        .ok_or(Error::STALE_DRAFT)?;

        if let Some(existing) = same {
            return Ok(existing);
        }
        let extra = usize::try_from(size).unwrap_or(0);
        self.capacity(extra).await?;
        sqlx::query_scalar(
            "INSERT INTO editions(document,version,name,body,note)
             SELECT id,$2,name,body,$3 FROM documents WHERE id=$1 RETURNING id",
        )
        .bind(id)
        .bind(version + 1)
        .bind(note)
        .fetch_one(&mut *self.tx)
        .await
        .map_err(|e| db_error(&e))
    }
}

/// Opens an owner's private draft together with up to 30 snapshot history items before `before`.
///
/// # Errors
/// Returns [`Error::MISSING`] if the draft does not exist or belongs to another member.
pub async fn open(
    pool: &PgPool,
    live: &Presence,
    session_digest: &[u8],
    expected_member: Option<i32>,
    id: i32,
    before: Option<i32>,
) -> Result<Value> {
    let mut ctx = Context::begin(pool, live, session_digest, expected_member, false).await?;
    sqlx::query_scalar::<_, Value>(
        "SELECT json_build_object(
            'name',name,'body',body,'generation',generation,
            'history',ARRAY(
                SELECT json_build_object(
                    'id',e.id,'version',version,'name',e.name,'note',note,'created',created,
                    'readers',ARRAY(SELECT member FROM readers WHERE edition=e.id ORDER BY member)
                ) FROM editions e WHERE document=$1 AND version<$3 ORDER BY version DESC LIMIT 30
            )
         ) FROM documents WHERE id=$1 AND owner=$2",
    )
    .bind(id)
    .bind(ctx.me)
    .bind(before.unwrap_or(i32::MAX))
    .fetch_optional(&mut *ctx.tx)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or(Error::MISSING)
}

/// Reads an immutable shared edition if the caller is the owner or an authorized reader.
///
/// # Errors
/// Returns [`Error::MISSING`] if the edition does not exist or access was revoked.
pub async fn read_edition(
    pool: &PgPool,
    live: &Presence,
    session_digest: &[u8],
    expected_member: Option<i32>,
    id: i32,
) -> Result<Value> {
    let mut ctx = Context::begin(pool, live, session_digest, expected_member, false).await?;
    sqlx::query_scalar::<_, Value>(
        "SELECT json_build_object(
            'name',e.name,'body',e.body,'version',version,
            'owner',d.owner,'document',document,'note',note
         )
         FROM editions e
         JOIN documents d ON document=d.id
         JOIN edition_access a ON a.edition=e.id
         WHERE e.id=$1 AND a.member=$2",
    )
    .bind(id)
    .bind(ctx.me)
    .fetch_optional(&mut *ctx.tx)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or(Error::MISSING)
}

/// Creates a new private draft or saves edits with optimistic generation checking.
///
/// # Errors
/// Returns [`Error::STALE_DRAFT`] on generation mismatch, [`Error::MISSING`] if unowned,
/// or [`nexus_core::ErrorKind::BadRequest`] on filename/size/quota violations.
pub async fn save(
    pool: &PgPool,
    live: &Presence,
    session_digest: &[u8],
    expected_member: Option<i32>,
    draft: DraftInput,
) -> Result<Value> {
    let mut ctx = Context::begin(pool, live, session_digest, expected_member, true).await?;
    validate_markdown_document(&draft.name, &draft.body)?;

    let duplicate: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT FROM documents WHERE owner=$1 AND name=$2 AND id IS DISTINCT FROM $3)",
    )
    .bind(ctx.me)
    .bind(&draft.name)
    .bind(draft.id)
    .fetch_one(&mut *ctx.tx)
    .await
    .map_err(|e| db_error(&e))?;
    if duplicate {
        return Err(Error::bad(
            "That filename already exists. Choose another name.",
        ));
    }

    let (id, generation): (i32, i32) = if let Some(id) = draft.id {
        let (generation, size, same): (i32, i32, bool) = sqlx::query_as(
            "SELECT generation,octet_length(body),body=$3 AND name=$4
             FROM documents WHERE id=$1 AND owner=$2",
        )
        .bind(id)
        .bind(ctx.me)
        .bind(&draft.body)
        .bind(&draft.name)
        .fetch_optional(&mut *ctx.tx)
        .await
        .map_err(|e| db_error(&e))?
        .ok_or(Error::MISSING)?;

        if same {
            return Ok(json!({ "id": id, "generation": generation }));
        }
        if Some(generation) != draft.generation {
            return Err(Error::STALE_DRAFT);
        }
        let current_len = usize::try_from(size).unwrap_or(0);
        if draft.body.len() > current_len {
            ctx.capacity(draft.body.len() - current_len).await?;
        }
        sqlx::query_as(
            "UPDATE documents SET body=$2,name=$3,generation=generation+1,modified=now()
             WHERE id=$1 RETURNING id,generation",
        )
        .bind(id)
        .bind(draft.body)
        .bind(draft.name)
        .fetch_one(&mut *ctx.tx)
        .await
        .map_err(|e| db_error(&e))?
    } else {
        ctx.capacity(draft.body.len()).await?;
        let id: i32 = sqlx::query_scalar(
            "INSERT INTO documents(owner,name,body) VALUES ($1,$2,$3) RETURNING id",
        )
        .bind(ctx.me)
        .bind(draft.name)
        .bind(draft.body)
        .fetch_one(&mut *ctx.tx)
        .await
        .map_err(|e| db_error(&e))?;
        ctx.snapshot(id, 1, "Imported").await?;
        (id, 1)
    };

    let me = ctx.me;
    ctx.finish(&[me], json!({ "id": id, "generation": generation }))
        .await
}

/// Executes a snapshot/share, restore, or revoke action and notifies affected teammates.
///
/// # Errors
/// Returns [`Error::STALE_DRAFT`], [`Error::MISSING`], or [`nexus_core::ErrorKind::BadRequest`] on invalid input.
pub async fn publish(
    pool: &PgPool,
    live: &Presence,
    session_digest: &[u8],
    expected_member: Option<i32>,
    action: PublicationAction,
) -> Result<Value> {
    let mut ctx = Context::begin(pool, live, session_digest, expected_member, true).await?;
    let mut notify = vec![ctx.me];
    let edition_id = match action {
        PublicationAction::Snapshot {
            id,
            generation,
            note,
            readers,
        } => {
            let eid = ctx.snapshot(id, generation, &note).await?;
            let added: Vec<i32> = sqlx::query_scalar(
                "INSERT INTO readers(edition,member)
                 SELECT $1,id FROM users WHERE id=ANY($2) AND id<>$3 AND status='active'
                 ON CONFLICT DO NOTHING RETURNING member",
            )
            .bind(eid)
            .bind(&readers)
            .bind(ctx.me)
            .fetch_all(&mut *ctx.tx)
            .await
            .map_err(|e| db_error(&e))?;
            let audience = ctx.audience(eid).await?;
            if readers
                .iter()
                .any(|m| *m == ctx.me || !audience.contains(m))
            {
                return Err(Error::bad("Choose active teammates."));
            }
            notify.extend(added);
            eid
        }
        PublicationAction::Restore {
            id,
            generation,
            edition,
        } => {
            ctx.snapshot(id, generation, "Before restore").await?;
            sqlx::query(
                "UPDATE documents d SET body=e.body,generation=generation+1,modified=now()
                 FROM editions e WHERE d.id=$1 AND e.document=d.id AND e.id=$2 RETURNING d.id",
            )
            .bind(id)
            .bind(edition)
            .fetch_optional(&mut *ctx.tx)
            .await
            .map_err(|e| db_error(&e))?
            .ok_or(Error::MISSING)?;
            edition
        }
        PublicationAction::Revoke { id, member } => {
            sqlx::query(
                "DELETE FROM readers r USING editions e,documents d
                 WHERE r.edition=e.id AND e.document=d.id AND d.id=$1 AND d.owner=$2 AND r.member=$3",
            )
            .bind(id)
            .bind(ctx.me)
            .bind(member)
            .execute(&mut *ctx.tx)
            .await
            .map_err(|e| db_error(&e))?;
            notify.push(member);
            0
        }
    };
    ctx.finish(&notify, json!({ "edition": edition_id })).await
}
