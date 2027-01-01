//! Multi-file shared bundles, immutable revisions, git-style forked patches, rollbacks, and unified patch export.

use std::collections::HashMap;

use nexus_core::{
    BundleFile, Error, Result, compute_line_diff, format_unified_patch, validate_bundle_files,
    validate_bundle_name, validate_patch_meta,
};
use nexus_db::db_error;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};

use crate::room::{RoomHub, ServerSignal, authorize_studio_member};

/// Input payload for publishing a new multi-file shared bundle (`r1`).
#[derive(Debug, Deserialize)]
pub struct CreateBundleInput {
    /// Display name for the shared bundle.
    pub name: String,
    /// Optional initial publication note.
    #[serde(default)]
    pub description: String,
    /// One to sixteen UTF-8 text files bundled together.
    pub files: Vec<BundleFile>,
}

/// Input payload for submitting a forked patch proposal against an existing revision.
#[derive(Debug, Deserialize)]
pub struct SubmitPatchInput {
    /// Revision ID this patch forks from.
    pub base_revision_id: i32,
    /// Concise title explaining what the patch does.
    pub title: String,
    /// Optional longer rationale for the author and agent.
    #[serde(default)]
    pub description: String,
    /// Complete proposed file snapshot after applying the patch.
    pub files: Vec<BundleFile>,
}

/// Lists all shared bundles visible to active installation members, newest updated first.
///
/// # Errors
/// Returns [`Error`] when unauthenticated or the query fails.
pub async fn list_bundles(pool: &PgPool, session_digest: &[u8]) -> Result<Value> {
    let _ = authorize_studio_member(pool, session_digest).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT json_build_object(
            'id', b.id,
            'name', b.name,
            'owner', b.owner,
            'owner_name', u.name,
            'head_seq', coalesce(r.seq, 1),
            'file_count', coalesce(jsonb_array_length(r.files), 0),
            'open_patches', (SELECT count(*) FROM bundle_patches p WHERE p.bundle_id=b.id AND p.status='open'),
            'updated', b.updated
         )
         FROM bundles b
         JOIN users u ON u.id=b.owner
         LEFT JOIN bundle_revisions r ON r.id=b.head_revision
         ORDER BY b.updated DESC, b.id DESC",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| db_error(&e))?;
    Ok(json!(rows))
}

/// Creates a new multi-file shared bundle with initial revision `r1`.
///
/// # Errors
/// Returns [`Error`] when unauthenticated or name/files fail validation.
pub async fn create_bundle(
    pool: &PgPool,
    hub: &RoomHub,
    session_digest: &[u8],
    input: CreateBundleInput,
) -> Result<Value> {
    let (member_id, _) = authorize_studio_member(pool, session_digest).await?;
    let name = validate_bundle_name(&input.name)?;
    let files = validate_bundle_files(&input.files)?;
    let description = input.description.trim();
    if description.chars().count() > 1000 {
        return Err(Error::bad(
            "Shorten the bundle description to 1000 characters.",
        ));
    }

    let files_json =
        serde_json::to_value(&files).map_err(|_| Error::bad("Invalid bundle files."))?;
    let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;

    let bundle_id: i32 =
        sqlx::query_scalar("INSERT INTO bundles(owner, name) VALUES ($1, $2) RETURNING id")
            .bind(member_id)
            .bind(&name)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| db_error(&e))?;

    let rev_id: i32 = sqlx::query_scalar(
        "INSERT INTO bundle_revisions(bundle_id, seq, parent_id, author, title, description, files)
         VALUES ($1, 1, NULL, $2, 'Initial published bundle', $3, $4)
         RETURNING id",
    )
    .bind(bundle_id)
    .bind(member_id)
    .bind(description)
    .bind(files_json)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?;

    sqlx::query("UPDATE bundles SET head_revision=$1, updated=now() WHERE id=$2")
        .bind(rev_id)
        .bind(bundle_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_error(&e))?;

    tx.commit().await.map_err(|e| db_error(&e))?;
    hub.broadcast(&ServerSignal::BundleChanged {
        bundle_id: Some(bundle_id),
    });

    Ok(json!({ "id": bundle_id, "head_revision": rev_id }))
}

#[derive(sqlx::FromRow)]
struct RevisionRow {
    id: i32,
    seq: i32,
    parent_id: Option<i32>,
    author: i32,
    author_name: String,
    title: String,
    description: String,
    files: Value,
    source_patch_id: Option<i32>,
    created: String,
}

#[derive(sqlx::FromRow)]
struct PatchRow {
    id: i32,
    seq: i32,
    base_revision_id: i32,
    author: i32,
    author_name: String,
    title: String,
    description: String,
    files: Value,
    status: String,
    created: String,
}

fn parse_files(value: &Value) -> Vec<BundleFile> {
    serde_json::from_value(value.clone()).unwrap_or_default()
}

fn file_map(files: &[BundleFile]) -> HashMap<&str, &str> {
    files
        .iter()
        .map(|f| (f.path.as_str(), f.body.as_str()))
        .collect()
}

fn compute_file_diffs(base: &[BundleFile], target: &[BundleFile]) -> Value {
    let base_map = file_map(base);
    let mut diffs = serde_json::Map::new();
    for f in target {
        let old = base_map.get(f.path.as_str()).copied().unwrap_or("");
        let rows = compute_line_diff(old, &f.body);
        if let Ok(encoded) = serde_json::to_value(rows) {
            diffs.insert(f.path.clone(), encoded);
        }
    }
    Value::Object(diffs)
}

fn first_changed_path(base: &[BundleFile], target: &[BundleFile]) -> String {
    let base_map = file_map(base);
    for f in target {
        let old = base_map.get(f.path.as_str()).copied().unwrap_or("");
        if old != f.body {
            return f.path.clone();
        }
    }
    target.first().map(|f| f.path.clone()).unwrap_or_default()
}

fn build_timeline(
    revisions: &[RevisionRow],
    patches: &[PatchRow],
    head_rev_id: Option<i32>,
) -> Vec<Value> {
    let rev_files_by_id: HashMap<i32, Vec<BundleFile>> = revisions
        .iter()
        .map(|r| (r.id, parse_files(&r.files)))
        .collect();
    let rev_seq_by_id: HashMap<i32, i32> = revisions.iter().map(|r| (r.id, r.seq)).collect();

    let mut nodes: Vec<(String, i32, Value)> = Vec::new();
    for rev in revisions {
        let cur_files = rev_files_by_id.get(&rev.id).cloned().unwrap_or_default();
        let base_files = rev
            .parent_id
            .and_then(|pid| rev_files_by_id.get(&pid))
            .cloned()
            .unwrap_or_default();
        let parent_label = rev
            .parent_id
            .and_then(|pid| rev_seq_by_id.get(&pid))
            .map(|seq| format!("r{seq}"));
        let is_head = head_rev_id == Some(rev.id);
        let primary_file = first_changed_path(&base_files, &cur_files);
        let diffs = compute_file_diffs(&base_files, &cur_files);

        nodes.push((
            rev.created.clone(),
            rev.id,
            json!({
                "node_id": format!("r{}", rev.seq),
                "db_id": rev.id,
                "kind": "commit",
                "status": if is_head { "head" } else { "history" },
                "branch": 0,
                "parent": parent_label,
                "base_revision_id": rev.parent_id,
                "source_patch_id": rev.source_patch_id,
                "title": rev.title,
                "description": rev.description,
                "author": rev.author,
                "author_name": rev.author_name,
                "created": rev.created,
                "primary_file": primary_file,
                "files": cur_files,
                "diffs": diffs,
            }),
        ));
    }

    for patch in patches {
        let patch_files = parse_files(&patch.files);
        let base_files = rev_files_by_id
            .get(&patch.base_revision_id)
            .cloned()
            .unwrap_or_default();
        let parent_label = rev_seq_by_id
            .get(&patch.base_revision_id)
            .map(|seq| format!("r{seq}"));
        let primary_file = first_changed_path(&base_files, &patch_files);
        let diffs = compute_file_diffs(&base_files, &patch_files);

        nodes.push((
            patch.created.clone(),
            patch.id + 1_000_000,
            json!({
                "node_id": format!("p{}", patch.seq),
                "db_id": patch.id,
                "kind": "patch",
                "status": patch.status,
                "branch": 1,
                "parent": parent_label,
                "base_revision_id": patch.base_revision_id,
                "title": patch.title,
                "description": patch.description,
                "author": patch.author,
                "author_name": patch.author_name,
                "created": patch.created,
                "primary_file": primary_file,
                "files": patch_files,
                "diffs": diffs,
            }),
        ));
    }

    nodes.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    nodes.into_iter().map(|(_, _, v)| v).collect()
}

/// Loads one shared bundle with its reverse-chronological timeline (commits + forks), diffs, viewers, and messages.
///
/// # Errors
/// Returns [`Error::MISSING`] if the bundle does not exist or [`Error`] if unauthenticated.
pub async fn get_bundle(
    pool: &PgPool,
    hub: &RoomHub,
    session_digest: &[u8],
    bundle_id: i32,
) -> Result<Value> {
    let _ = authorize_studio_member(pool, session_digest).await?;

    let meta: (i32, String, i32, String, Option<i32>) = sqlx::query_as(
        "SELECT b.id, b.name, b.owner, u.name, b.head_revision
         FROM bundles b JOIN users u ON u.id=b.owner
         WHERE b.id=$1",
    )
    .bind(bundle_id)
    .fetch_optional(pool)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or(Error::MISSING)?;

    let revisions: Vec<RevisionRow> = sqlx::query_as(
        "SELECT r.id, r.seq, r.parent_id, r.author, u.name AS author_name,
                r.title, r.description, r.files, r.source_patch_id,
                to_char(r.created AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created
         FROM bundle_revisions r
         JOIN users u ON u.id=r.author
         WHERE r.bundle_id=$1
         ORDER BY r.seq ASC",
    )
    .bind(bundle_id)
    .fetch_all(pool)
    .await
    .map_err(|e| db_error(&e))?;

    let patches: Vec<PatchRow> = sqlx::query_as(
        "SELECT p.id, p.seq, p.base_revision_id, p.author, u.name AS author_name,
                p.title, p.description, p.files, p.status,
                to_char(p.created AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created
         FROM bundle_patches p
         JOIN users u ON u.id=p.author
         WHERE p.bundle_id=$1
         ORDER BY p.seq ASC",
    )
    .bind(bundle_id)
    .fetch_all(pool)
    .await
    .map_err(|e| db_error(&e))?;

    let timeline = build_timeline(&revisions, &patches, meta.4);

    let messages: Vec<Value> = sqlx::query_scalar(
        "SELECT json_build_object(
            'id', m.id,
            'author', m.author,
            'author_name', coalesce(u.name, 'Nexus Assistant'),
            'role', m.role,
            'model', m.model,
            'context_ref', m.context_ref,
            'body', m.body,
            'created', m.created
         )
         FROM bundle_messages m
         LEFT JOIN users u ON u.id=m.author
         WHERE m.bundle_id=$1
         ORDER BY m.id ASC LIMIT 200",
    )
    .bind(bundle_id)
    .fetch_all(pool)
    .await
    .map_err(|e| db_error(&e))?;

    let viewer_ids = hub.viewers_for_bundle(bundle_id);
    let viewers: Vec<Value> = if viewer_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_scalar(
            "SELECT json_build_object('id', id, 'name', name, 'avatar', photo)
             FROM profiles WHERE id=ANY($1) AND status='active' ORDER BY id ASC",
        )
        .bind(&viewer_ids)
        .fetch_all(pool)
        .await
        .map_err(|e| db_error(&e))?
    };

    let inference_enabled: bool =
        sqlx::query_scalar("SELECT inference IS NOT NULL FROM installation")
            .fetch_one(pool)
            .await
            .map_err(|e| db_error(&e))?;

    Ok(json!({
        "id": meta.0,
        "name": meta.1,
        "owner": meta.2,
        "owner_name": meta.3,
        "head_revision_id": meta.4,
        "timeline": timeline,
        "viewers": viewers,
        "messages": messages,
        "inference_configured": inference_enabled,
    }))
}

async fn next_revision_seq(conn: &mut PgConnection, bundle_id: i32) -> Result<i32> {
    let max_seq: i32 =
        sqlx::query_scalar("SELECT coalesce(max(seq), 0) FROM bundle_revisions WHERE bundle_id=$1")
            .bind(bundle_id)
            .fetch_one(conn)
            .await
            .map_err(|e| db_error(&e))?;
    Ok(max_seq + 1)
}

/// Submits a named patch proposal forked off `input.base_revision_id`.
///
/// # Errors
/// Returns [`Error::MISSING`] if the base revision does not belong to `bundle_id`, or [`Error`] on invalid input.
pub async fn submit_patch(
    pool: &PgPool,
    hub: &RoomHub,
    session_digest: &[u8],
    bundle_id: i32,
    input: SubmitPatchInput,
) -> Result<Value> {
    let (member_id, _) = authorize_studio_member(pool, session_digest).await?;
    let (title, description) = validate_patch_meta(&input.title, &input.description)?;
    let files = validate_bundle_files(&input.files)?;
    let files_json =
        serde_json::to_value(&files).map_err(|_| Error::bad("Invalid patch files."))?;

    let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;

    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM bundle_revisions WHERE id=$1 AND bundle_id=$2)",
    )
    .bind(input.base_revision_id)
    .bind(bundle_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?;
    if !exists {
        return Err(Error::MISSING);
    }

    let next_seq: i32 = sqlx::query_scalar::<_, i32>(
        "SELECT coalesce(max(seq), 0) + 1 FROM bundle_patches WHERE bundle_id=$1",
    )
    .bind(bundle_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?;

    let patch_id: i32 = sqlx::query_scalar(
        "INSERT INTO bundle_patches(bundle_id, seq, base_revision_id, author, title, description, files)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id",
    )
    .bind(bundle_id)
    .bind(next_seq)
    .bind(input.base_revision_id)
    .bind(member_id)
    .bind(&title)
    .bind(&description)
    .bind(files_json)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?;

    sqlx::query("UPDATE bundles SET updated=now() WHERE id=$1")
        .bind(bundle_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_error(&e))?;

    tx.commit().await.map_err(|e| db_error(&e))?;
    hub.broadcast(&ServerSignal::BundleChanged {
        bundle_id: Some(bundle_id),
    });

    Ok(json!({ "id": patch_id, "node_id": format!("p{next_seq}") }))
}

/// Applies an open patch to create a new head revision (`rN`). Only the bundle owner or an administrator may apply.
///
/// # Errors
/// Returns [`Error`] with [`nexus_core::ErrorKind::Forbidden`] if caller is neither owner nor admin, or [`Error::MISSING`] if missing.
pub async fn apply_patch(
    pool: &PgPool,
    hub: &RoomHub,
    session_digest: &[u8],
    bundle_id: i32,
    patch_id: i32,
) -> Result<Value> {
    let (member_id, is_admin) = authorize_studio_member(pool, session_digest).await?;
    let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;

    let (owner, head_rev): (i32, Option<i32>) =
        sqlx::query_as("SELECT owner, head_revision FROM bundles WHERE id=$1")
            .bind(bundle_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| db_error(&e))?
            .ok_or(Error::MISSING)?;
    if owner != member_id && !is_admin {
        return Err(Error::denied(
            "Only the bundle owner or an administrator can apply patches.",
        ));
    }

    let (seq, title, files): (i32, String, Value) = sqlx::query_as(
        "SELECT seq, title, files FROM bundle_patches
         WHERE id=$1 AND bundle_id=$2 AND status='open'",
    )
    .bind(patch_id)
    .bind(bundle_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or_else(|| Error::bad("Patch is already applied or unavailable."))?;

    let next_seq = next_revision_seq(&mut tx, bundle_id).await?;
    let rev_id: i32 = sqlx::query_scalar(
        "INSERT INTO bundle_revisions(bundle_id, seq, parent_id, author, title, description, files, source_patch_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id",
    )
    .bind(bundle_id)
    .bind(next_seq)
    .bind(head_rev)
    .bind(member_id)
    .bind(format!("Applied: {title}"))
    .bind(format!("Applied patch p{seq}."))
    .bind(files)
    .bind(patch_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?;

    sqlx::query("UPDATE bundle_patches SET status='applied' WHERE id=$1")
        .bind(patch_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_error(&e))?;
    sqlx::query("UPDATE bundles SET head_revision=$1, updated=now() WHERE id=$2")
        .bind(rev_id)
        .bind(bundle_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_error(&e))?;

    tx.commit().await.map_err(|e| db_error(&e))?;
    hub.broadcast(&ServerSignal::BundleChanged {
        bundle_id: Some(bundle_id),
    });

    Ok(json!({ "revision_id": rev_id, "node_id": format!("r{next_seq}") }))
}

/// Rolls back a bundle by appending a new head revision copying an older revision's files.
///
/// # Errors
/// Returns [`Error`] when unauthorized or the target revision does not exist.
pub async fn rollback_revision(
    pool: &PgPool,
    hub: &RoomHub,
    session_digest: &[u8],
    bundle_id: i32,
    target_revision_id: i32,
) -> Result<Value> {
    let (member_id, is_admin) = authorize_studio_member(pool, session_digest).await?;
    let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;

    let (owner, head_rev): (i32, Option<i32>) =
        sqlx::query_as("SELECT owner, head_revision FROM bundles WHERE id=$1")
            .bind(bundle_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| db_error(&e))?
            .ok_or(Error::MISSING)?;
    if owner != member_id && !is_admin {
        return Err(Error::denied(
            "Only the bundle owner or an administrator can roll back revisions.",
        ));
    }

    let (target_seq, files): (i32, Value) =
        sqlx::query_as("SELECT seq, files FROM bundle_revisions WHERE id=$1 AND bundle_id=$2")
            .bind(target_revision_id)
            .bind(bundle_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| db_error(&e))?
            .ok_or(Error::MISSING)?;

    let next_seq = next_revision_seq(&mut tx, bundle_id).await?;
    let rev_id: i32 = sqlx::query_scalar(
        "INSERT INTO bundle_revisions(bundle_id, seq, parent_id, author, title, description, files)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id",
    )
    .bind(bundle_id)
    .bind(next_seq)
    .bind(head_rev)
    .bind(member_id)
    .bind(format!("Rolled back to r{target_seq}"))
    .bind(format!("Restored snapshot from r{target_seq}."))
    .bind(files)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?;

    sqlx::query("UPDATE bundles SET head_revision=$1, updated=now() WHERE id=$2")
        .bind(rev_id)
        .bind(bundle_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_error(&e))?;

    tx.commit().await.map_err(|e| db_error(&e))?;
    hub.broadcast(&ServerSignal::BundleChanged {
        bundle_id: Some(bundle_id),
    });

    Ok(json!({ "revision_id": rev_id, "node_id": format!("r{next_seq}") }))
}

/// Exports a standard unified `.patch` text document for a revision (`rN`) or fork (`pN`).
///
/// # Errors
/// Returns [`Error::MISSING`] if the target node is not found.
pub async fn export_patch(
    pool: &PgPool,
    session_digest: &[u8],
    bundle_id: i32,
    node_id: &str,
) -> Result<String> {
    let _ = authorize_studio_member(pool, session_digest).await?;

    let (base_files, target_files): (Vec<BundleFile>, Vec<BundleFile>) = if let Some(seq_str) =
        node_id.strip_prefix('p')
    {
        let seq: i32 = seq_str.parse().map_err(|_| Error::MISSING)?;
        let (base_rev_id, files): (i32, Value) = sqlx::query_as(
            "SELECT base_revision_id, files FROM bundle_patches WHERE bundle_id=$1 AND seq=$2",
        )
        .bind(bundle_id)
        .bind(seq)
        .fetch_optional(pool)
        .await
        .map_err(|e| db_error(&e))?
        .ok_or(Error::MISSING)?;
        let base: Value = sqlx::query_scalar("SELECT files FROM bundle_revisions WHERE id=$1")
            .bind(base_rev_id)
            .fetch_one(pool)
            .await
            .map_err(|e| db_error(&e))?;
        (parse_files(&base), parse_files(&files))
    } else if let Some(seq_str) = node_id.strip_prefix('r') {
        let seq: i32 = seq_str.parse().map_err(|_| Error::MISSING)?;
        let (parent_id, files): (Option<i32>, Value) = sqlx::query_as(
            "SELECT parent_id, files FROM bundle_revisions WHERE bundle_id=$1 AND seq=$2",
        )
        .bind(bundle_id)
        .bind(seq)
        .fetch_optional(pool)
        .await
        .map_err(|e| db_error(&e))?
        .ok_or(Error::MISSING)?;
        let base = if let Some(pid) = parent_id {
            let raw: Value = sqlx::query_scalar("SELECT files FROM bundle_revisions WHERE id=$1")
                .bind(pid)
                .fetch_one(pool)
                .await
                .map_err(|e| db_error(&e))?;
            parse_files(&raw)
        } else {
            Vec::new()
        };
        (base, parse_files(&files))
    } else {
        return Err(Error::MISSING);
    };

    let base_map = file_map(&base_files);
    let mut patch_text = String::new();
    for file in &target_files {
        let old = base_map.get(file.path.as_str()).copied().unwrap_or("");
        if old != file.body {
            patch_text.push_str(&format_unified_patch(&file.path, old, &file.body));
        }
    }
    if patch_text.is_empty() {
        patch_text.push_str("# No file changes in this revision.\n");
    }
    Ok(patch_text)
}
