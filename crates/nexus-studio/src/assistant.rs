//! Bundle discussion messages and optional admin-configured OpenAI-compatible web assistant replies.

use std::fmt::Write as _;

use nexus_core::{BundleFile, Error, InferenceConfig, Result, validate_inference_config};
use nexus_crypto::SealingKey;
use nexus_db::{audit, db_error};
use nexus_inference::ChatMessage;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::room::{RoomHub, ServerSignal, authorize_studio_member};

/// Input payload for posting a teammate discussion message to a bundle.
#[derive(Debug, Deserialize)]
pub struct PostMessageInput {
    /// Message text (1 to 4000 characters).
    pub body: String,
    /// Optional revision or patch reference (`r3`, `p1`).
    #[serde(default)]
    pub context_ref: Option<String>,
}

/// Input payload for asking the admin-configured server inference model about a bundle.
#[derive(Debug, Deserialize)]
pub struct AskInput {
    /// Question or review instruction for the assistant.
    pub prompt: String,
    /// Optional revision or patch reference (`r3`, `p1`).
    #[serde(default)]
    pub context_ref: Option<String>,
}

/// Admin configuration payload for optional server-side OpenAI-compatible inference.
#[derive(Debug, Deserialize)]
pub struct InferenceSettingsInput {
    /// Enable or disable web inference.
    pub enabled: bool,
    /// OpenAI-compatible base URL (e.g. `https://api.openai.com/v1`).
    pub base_url: String,
    /// Optional replacement API key (empty keeps existing stored key when updating).
    #[serde(default)]
    pub api_key: String,
    /// Approved model slug.
    pub model: String,
    /// Daily request limit per member.
    pub daily_limit: u32,
}

/// Appends a teammate discussion message to `bundle_id` and broadcasts a bundle update.
///
/// # Errors
/// Returns [`Error`] when unauthenticated, the bundle is missing, or the message is invalid.
pub async fn post_message(
    pool: &PgPool,
    hub: &RoomHub,
    session_digest: &[u8],
    bundle_id: i32,
    input: PostMessageInput,
) -> Result<Value> {
    let (member_id, _) = authorize_studio_member(pool, session_digest).await?;
    let body = input.body.trim();
    if body.is_empty() || body.chars().count() > 4000 {
        return Err(Error::bad("Enter a message up to 4000 characters."));
    }
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM bundles WHERE id=$1)")
        .bind(bundle_id)
        .fetch_one(pool)
        .await
        .map_err(|e| db_error(&e))?;
    if !exists {
        return Err(Error::MISSING);
    }

    let id: i32 = sqlx::query_scalar(
        "INSERT INTO bundle_messages(bundle_id, author, role, context_ref, body)
         VALUES ($1, $2, 'member', $3, $4)
         RETURNING id",
    )
    .bind(bundle_id)
    .bind(member_id)
    .bind(
        input
            .context_ref
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= 32),
    )
    .bind(body)
    .fetch_one(pool)
    .await
    .map_err(|e| db_error(&e))?;

    hub.broadcast(&ServerSignal::BundleChanged {
        bundle_id: Some(bundle_id),
    });
    Ok(json!({ "id": id }))
}

/// Reads non-secret inference settings for the Admin UI (`api_key` is never returned).
///
/// # Errors
/// Returns [`Error`] when caller is not an administrator or database lookup fails.
pub async fn get_inference_settings(
    pool: &PgPool,
    key: &SealingKey,
    session_digest: &[u8],
) -> Result<Value> {
    nexus_db::admin_session(pool, session_digest).await?;
    let blob: Option<Vec<u8>> = sqlx::query_scalar("SELECT inference FROM installation")
        .fetch_one(pool)
        .await
        .map_err(|e| db_error(&e))?;
    let cfg = blob.and_then(|b| key.open::<InferenceConfig>("inference", b).ok());
    Ok(match cfg {
        Some(c) => json!({
            "configured": true,
            "enabled": c.enabled,
            "base_url": c.base_url,
            "model": c.model,
            "daily_limit": c.daily_limit,
        }),
        None => json!({
            "configured": false,
            "enabled": false,
            "base_url": "https://api.openai.com/v1",
            "model": "gpt-4o-mini",
            "daily_limit": 50,
        }),
    })
}

/// Saves or disconnects optional admin-configured OpenAI-compatible inference settings.
///
/// # Errors
/// Returns [`Error`] when caller is not an administrator or validation fails.
pub async fn configure_inference(
    pool: &PgPool,
    key: &SealingKey,
    session_digest: &[u8],
    allow_local_http: bool,
    input: Option<InferenceSettingsInput>,
) -> Result<()> {
    let actor = nexus_db::admin_session(pool, session_digest).await?;
    let blob = if let Some(req) = input {
        let existing_key = if req.api_key.trim().is_empty() {
            let saved: Option<Vec<u8>> = sqlx::query_scalar("SELECT inference FROM installation")
                .fetch_one(pool)
                .await
                .map_err(|e| db_error(&e))?;
            saved
                .and_then(|b| key.open::<InferenceConfig>("inference", b).ok())
                .map(|c| c.api_key)
                .unwrap_or_default()
        } else {
            req.api_key.trim().to_owned()
        };
        let cfg = InferenceConfig {
            base_url: req.base_url.trim().trim_end_matches('/').to_owned(),
            api_key: existing_key,
            model: req.model.trim().to_owned(),
            daily_limit: req.daily_limit,
            enabled: req.enabled,
        };
        validate_inference_config(&cfg, allow_local_http)?;
        Some(key.seal(&cfg, "inference")?)
    } else {
        None
    };

    let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
    sqlx::query("UPDATE installation SET inference=$1")
        .bind(&blob)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_error(&e))?;
    audit(
        &mut tx,
        Some(actor),
        "Web inference",
        if blob.is_some() {
            "Configured"
        } else {
            "Disconnected"
        },
    )
    .await?;
    tx.commit().await.map_err(|e| db_error(&e))?;
    Ok(())
}

/// Invokes the admin-configured server inference model with the bundle's files as context,
/// enforcing per-member daily limits and recording both prompt and reply in `bundle_messages`.
///
/// # Errors
/// Returns [`Error`] if inference is disabled, the member's daily cap is exceeded, or the upstream call fails.
pub async fn ask_assistant(
    pool: &PgPool,
    hub: &RoomHub,
    key: &SealingKey,
    session_digest: &[u8],
    allow_local_http: bool,
    bundle_id: i32,
    input: AskInput,
) -> Result<Value> {
    let (member_id, _) = authorize_studio_member(pool, session_digest).await?;
    let prompt = input.prompt.trim();
    if prompt.is_empty() || prompt.chars().count() > 4000 {
        return Err(Error::bad("Enter a prompt up to 4000 characters."));
    }

    let blob: Option<Vec<u8>> = sqlx::query_scalar("SELECT inference FROM installation")
        .fetch_one(pool)
        .await
        .map_err(|e| db_error(&e))?;
    let cfg = blob
        .and_then(|b| key.open::<InferenceConfig>("inference", b).ok())
        .filter(|c| c.enabled)
        .ok_or_else(|| {
            Error::bad(
                "Server inference is disabled. An administrator can enable an OpenAI-compatible model in Admin.",
            )
        })?;

    // Load bundle head files as context and increment daily usage atomically before calling out.
    let (bundle_name, raw_files): (String, Value) = sqlx::query_as(
        "SELECT b.name, r.files
         FROM bundles b JOIN bundle_revisions r ON r.id=b.head_revision
         WHERE b.id=$1",
    )
    .bind(bundle_id)
    .fetch_optional(pool)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or(Error::MISSING)?;

    let used: i32 = sqlx::query_scalar(
        "INSERT INTO inference_usage(member, day, requests) VALUES ($1, CURRENT_DATE, 1)
         ON CONFLICT(member, day) DO UPDATE SET requests = inference_usage.requests + 1
         RETURNING requests",
    )
    .bind(member_id)
    .fetch_one(pool)
    .await
    .map_err(|e| db_error(&e))?;

    let limit = i32::try_from(cfg.daily_limit).unwrap_or(i32::MAX);
    if used > limit {
        return Err(Error::bad(
            "Daily server inference limit reached for today.",
        ));
    }

    let files: Vec<BundleFile> = serde_json::from_value(raw_files).unwrap_or_default();
    let mut context_block = format!("Shared bundle: {bundle_name}\n");
    for file in files.iter().take(16) {
        let snippet: String = file.body.chars().take(6000).collect();
        let _ = write!(context_block, "\n--- {} ---\n{}\n", file.path, snippet);
    }

    let ctx_ref = input
        .context_ref
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 32)
        .map(str::to_owned);

    // Record the member's prompt first.
    sqlx::query(
        "INSERT INTO bundle_messages(bundle_id, author, role, context_ref, body)
         VALUES ($1, $2, 'member', $3, $4)",
    )
    .bind(bundle_id)
    .bind(member_id)
    .bind(&ctx_ref)
    .bind(prompt)
    .execute(pool)
    .await
    .map_err(|e| db_error(&e))?;

    let reply = nexus_inference::complete(
        &cfg,
        &[
            ChatMessage {
                role: "system".into(),
                content: "You are a concise technical reviewer inside Runvil Nexus. Refer directly to the shared bundle files, spot risks or conflicts, and keep replies brief and actionable.".into(),
            },
            ChatMessage {
                role: "user".into(),
                content: format!("{context_block}\nRequest: {prompt}"),
            },
        ],
        allow_local_http,
    )
    .await?;

    let reply_id: i32 = sqlx::query_scalar(
        "INSERT INTO bundle_messages(bundle_id, author, role, model, context_ref, body)
         VALUES ($1, NULL, 'assistant', $2, $3, $4)
         RETURNING id",
    )
    .bind(bundle_id)
    .bind(&cfg.model)
    .bind(&ctx_ref)
    .bind(&reply)
    .fetch_one(pool)
    .await
    .map_err(|e| db_error(&e))?;

    hub.broadcast(&ServerSignal::BundleChanged {
        bundle_id: Some(bundle_id),
    });

    Ok(json!({ "id": reply_id, "model": cfg.model, "body": reply }))
}
