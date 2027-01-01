//! Session snapshot (`me`), member directory, avatar retrieval, profile edits, and admin settings.

use base64::{Engine, engine::general_purpose::STANDARD};
use nexus_core::{Error, ErrorKind, Result, validate_avatar_jpeg, validate_display_name};
use nexus_db::db_error;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::admission::claimed;

/// Static installation flags required to assemble the `/api/v1/me` payload.
#[derive(Debug, Clone, Copy)]
pub struct MeContext<'a> {
    /// Human-readable site name.
    pub site: &'a str,
    /// Whether the origin is loopback HTTP.
    pub local: bool,
    /// Whether disposable local-test identities are enabled.
    pub demo: bool,
    /// Whether an external OIDC broker is configured.
    pub has_broker: bool,
}

/// Returns the current session snapshot, enabled providers, and optional admin review summary.
///
/// # Errors
/// Returns an internal [`Error`] if any database query fails.
pub async fn me(pool: &PgPool, session_digest: &[u8], ctx: MeContext<'_>) -> Result<Value> {
    let providers: Vec<String> =
        sqlx::query_scalar("SELECT name FROM providers WHERE enabled ORDER BY name")
            .fetch_all(pool)
            .await
            .map_err(|e| db_error(&e))?;
    let current: Option<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object(
            'id',u.id,'name',u.name,'email',u.email,'verified',u.verified,
            'avatar',u.photo,'picture',u.picture,'initials_only',u.initials_only,
            'admin',u.admin,'operator',u.operator,'status',u.status,
            'providers',ARRAY(SELECT provider FROM identities WHERE user_id=u.id ORDER BY provider)
         ) FROM profiles u JOIN sessions s ON u.id=s.user_id
         WHERE s.digest=$1 AND s.expires>now() AND u.status<>'disabled'",
    )
    .bind(session_digest)
    .fetch_optional(pool)
    .await
    .map_err(|e| db_error(&e))?;

    let is_admin = current.as_ref().is_some_and(|u| u["admin"] == true);
    let available: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM providers p
         WHERE enabled AND ($1 OR credentials IS NOT NULL)
           AND (NOT $2 OR $3 OR EXISTS (
               SELECT 1 FROM identities i JOIN users u ON u.id=i.user_id
               WHERE u.admin AND i.provider=p.name
           ))
         ORDER BY name",
    )
    .bind(ctx.has_broker)
    .bind(ctx.demo)
    .bind(is_admin)
    .fetch_all(pool)
    .await
    .map_err(|e| db_error(&e))?;

    let registration: String = sqlx::query_scalar("SELECT registration FROM installation")
        .fetch_one(pool)
        .await
        .map_err(|e| db_error(&e))?;

    let review = if is_admin {
        Some(
            sqlx::query_scalar::<_, Value>(
                "SELECT jsonb_build_object(
                    'revision',(SELECT max(revision) FROM users),
                    'pending',(SELECT count(*) FROM users WHERE status='pending')
                 )",
            )
            .fetch_one(pool)
            .await
            .map_err(|e| db_error(&e))?,
        )
    } else {
        None
    };

    Ok(json!({
        "registration": registration,
        "review": review,
        "site": ctx.site,
        "local": ctx.local,
        "claimed": claimed(pool).await?,
        "demo": ctx.demo,
        "available": available,
        "configured": !available.is_empty(),
        "providers": providers,
        "user": current,
    }))
}

/// Returns the member directory scoped to the caller's role (admins see pending/disabled rows and emails).
///
/// # Errors
/// Returns [`ErrorKind::Forbidden`] when the caller is not an active member.
pub async fn directory(pool: &PgPool, session_digest: &[u8]) -> Result<Value> {
    let (_, is_admin) = nexus_db::active_session(pool, session_digest).await?;
    let people: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object(
            'id',u.id,'name',u.name,'avatar',u.photo,'admin',u.admin,
            'operator',u.operator,'status',u.status,'joined',u.joined
         ) || CASE WHEN $1 THEN jsonb_build_object(
            'email',u.email,'verified',u.verified,'admission',u.admission,
            'seen',u.last_seen,'revision',u.revision,'decided',u.decided_at,
            'providers',ARRAY(SELECT provider FROM identities WHERE user_id=u.id ORDER BY provider)
         ) ELSE '{}'::jsonb END
         FROM profiles u
         WHERE $1 OR status='active'
         ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, joined DESC, id DESC",
    )
    .bind(is_admin)
    .fetch_all(pool)
    .await
    .map_err(|e| db_error(&e))?;
    Ok(json!(people))
}

/// Loads raw JPEG bytes for member `target_id` if visible to the caller's session.
///
/// # Errors
/// Returns [`ErrorKind::NotFound`] if the photo does not exist or the caller cannot view it.
pub async fn avatar_bytes(pool: &PgPool, session_digest: &[u8], target_id: i32) -> Result<Vec<u8>> {
    let photo: Option<String> = sqlx::query_scalar(
        "SELECT t.avatar FROM sessions s
         JOIN users viewer ON viewer.id=s.user_id
         JOIN users t ON t.id=$2
         WHERE s.digest=$1 AND s.expires>now() AND viewer.status<>'disabled'
           AND t.avatar IS NOT NULL AND NOT t.initials_only
           AND (viewer.admin OR viewer.id=t.id OR (viewer.status='active' AND t.status='active'))",
    )
    .bind(session_digest)
    .bind(target_id)
    .fetch_optional(pool)
    .await
    .map_err(|e| db_error(&e))?;

    photo
        .as_deref()
        .and_then(|s| s.strip_prefix("data:image/jpeg;base64,"))
        .and_then(|s| STANDARD.decode(s).ok())
        .ok_or_else(|| Error::new(ErrorKind::NotFound, "Photo unavailable."))
}

/// Returns installation administration settings, approved domains, registered providers, and recent audit events.
///
/// # Errors
/// Returns [`ErrorKind::Forbidden`] when the caller is not an administrator.
pub async fn settings(
    pool: &PgPool,
    session_digest: &[u8],
    origin: &str,
    has_broker: bool,
    version: &str,
) -> Result<Value> {
    nexus_db::admin_session(pool, session_digest).await?;
    let domains: Vec<String> = sqlx::query_scalar("SELECT name FROM domains ORDER BY name")
        .fetch_all(pool)
        .await
        .map_err(|e| db_error(&e))?;
    let events: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object(
            'actor',coalesce(u.name,'Deleted account'),
            'action',a.operation,'detail',a.detail,'date',a.happened
         ) FROM audit a LEFT JOIN users u ON u.id=a.actor ORDER BY a.id DESC LIMIT 100",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| db_error(&e))?;
    let registered: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM providers WHERE credentials IS NOT NULL ORDER BY name",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| db_error(&e))?;
    Ok(json!({
        "registered": registered,
        "broker": has_broker,
        "domains": domains,
        "events": events,
        "origin": origin,
        "version": version,
    }))
}

/// Profile edit payload submitted by a signed-in user.
#[derive(Debug, Deserialize)]
pub struct ProfileUpdate {
    /// Updated display name (1 to 80 non-control characters).
    pub name: String,
    /// Optional 192×192 JPEG data URI, `"initials"`, `""` (reset to provider), or `None` (unchanged).
    pub avatar: Option<String>,
}

/// Validates and persists profile changes for the signed-in caller.
///
/// # Errors
/// Returns [`ErrorKind::Forbidden`] if signed out or disabled, or [`ErrorKind::BadRequest`] on invalid input.
pub async fn update_profile(
    pool: &PgPool,
    session_digest: &[u8],
    input: ProfileUpdate,
) -> Result<()> {
    let id: i32 = sqlx::query_scalar(
        "SELECT s.user_id FROM sessions s JOIN users u ON s.user_id=u.id
         WHERE s.digest=$1 AND s.expires>now() AND u.status<>'disabled'",
    )
    .bind(session_digest)
    .fetch_optional(pool)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or_else(|| Error::denied("Sign in to edit your profile."))?;

    let name = validate_display_name(&input.name)?;
    let initials = input.avatar.as_deref() == Some("initials");
    let avatar = if initials {
        Some(String::new())
    } else {
        input.avatar
    };
    if let Some(data) = avatar.as_ref().filter(|s| !s.is_empty()) {
        validate_avatar_jpeg(data)?;
    }

    let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;
    let result = sqlx::query(
        "UPDATE users SET name=$1,revision=DEFAULT,
         avatar=CASE WHEN $2='' THEN NULL ELSE coalesce($2,avatar) END,
         initials_only=CASE WHEN $2 IS NULL THEN initials_only ELSE $4 END
         WHERE id=$3 AND status<>'disabled'
           AND EXISTS(SELECT 1 FROM sessions WHERE digest=$5 AND user_id=$3 AND expires>now())",
    )
    .bind(&name)
    .bind(&avatar)
    .bind(id)
    .bind(initials)
    .bind(session_digest)
    .execute(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?;
    if result.rows_affected() != 1 {
        return Err(Error::denied("Sign in to edit your profile."));
    }
    tx.commit().await.map_err(|e| db_error(&e))?;
    Ok(())
}
