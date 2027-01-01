//! 24-hour single-use invitations, SMTP sender configuration, and invitation redemption validation.
//!
//! ## Invariants
//! - Tier 2 (feature): depends only on `nexus-core` and Tier 1 services (`nexus-crypto`, `nexus-db`, `nexus-mail`).
//! - Only a SHA-256 digest of an invitation token survives creation; plaintext tokens never enter PostgreSQL.
//! - Contains no HTTP transport or `axum` types; every operation enforces role and state preconditions directly.

use nexus_core::{Error, LoginCode, MailConfig, Profile, Result};
use nexus_crypto::{SealingKey, hash, secret};
use nexus_db::{audit, db_error, invitation_sender};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};

/// Installation parameters required when issuing or delivering invitation links.
#[derive(Debug, Clone, Copy)]
pub struct InviteContext<'a> {
    /// Canonical installation origin used to format `/join#invite=<token>`.
    pub origin: &'a str,
    /// Human-readable site name included in the invitation body.
    pub site: &'a str,
    /// Whether disposable local-test mode is active (disables SMTP).
    pub demo: bool,
    /// Whether an external OIDC broker is configured.
    pub has_broker: bool,
}

/// Request payload for creating a manual or SMTP-delivered invitation.
#[derive(Debug, Deserialize)]
pub struct CreateInvite {
    /// Target recipient email address.
    pub email: String,
    /// When `true`, returns a one-time link and draft body instead of sending via SMTP.
    pub manual: bool,
}

/// Request payload for revoking or dismissing invitations.
#[derive(Debug, Deserialize)]
pub struct ManageInvite {
    /// Operation (`revoke`, `dismiss`, or `clear`).
    pub action: String,
    /// Target invitation ID (required for `revoke` and `dismiss`).
    pub id: Option<i32>,
}

/// Tests the currently saved SMTP sender by delivering a self-test message to its own From address.
///
/// # Errors
/// Returns [`Error`] if unauthorized, running in local test mode, unconfigured, or SMTP submission fails.
pub async fn test_saved_mail(
    pool: &PgPool,
    key: &SealingKey,
    session_digest: &[u8],
    demo: bool,
) -> Result<()> {
    nexus_db::admin_session(pool, session_digest).await?;
    if demo {
        return Err(Error::bad("Local testing cannot send mail."));
    }
    let blob: Option<Vec<u8>> = sqlx::query_scalar("SELECT mail FROM installation")
        .fetch_one(pool)
        .await
        .map_err(|e| db_error(&e))?;
    let mail: MailConfig = key.open(
        "smtp",
        blob.ok_or_else(|| Error::bad("Configure a sender first."))?,
    )?;
    nexus_mail::send_test(&mail).await
}

/// Tests and saves (or disconnects when `input` is `None`) the installation SMTP sender.
///
/// # Errors
/// Returns [`Error`] if unauthorized, validation or SMTP self-test fails, or storage fails.
pub async fn configure_mail(
    pool: &PgPool,
    key: &SealingKey,
    session_digest: &[u8],
    demo: bool,
    input: Option<MailConfig>,
) -> Result<()> {
    let actor = nexus_db::admin_session(pool, session_digest).await?;
    let blob = if let Some(mut mail) = input {
        if demo {
            return Err(Error::bad("Local testing cannot send mail."));
        }
        mail.from = nexus_mail::validate_smtp_address(&mail.from)?;
        mail.host = mail.host.trim().to_ascii_lowercase();
        mail.username = mail.username.trim().to_owned();
        if mail.host == "smtp.gmail.com" {
            mail.password.retain(|c| !c.is_whitespace());
            if mail.password.len() != 16 {
                return Err(Error::bad("Use a 16-character Google app password."));
            }
        }
        nexus_mail::send_test(&mail).await?;
        Some(key.seal(&mail, "smtp")?)
    } else {
        None
    };

    let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
    sqlx::query("UPDATE installation SET mail=$1")
        .bind(&blob)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_error(&e))?;
    audit(
        &mut tx,
        Some(actor),
        "Invitation mail",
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

/// Lists active/historical non-dismissed invitations visible to an administrator or operator.
///
/// # Errors
/// Returns [`Error`] with [`nexus_core::ErrorKind::Forbidden`] when the caller cannot send invitations.
pub async fn list(pool: &PgPool, key: &SealingKey, session_digest: &[u8]) -> Result<Value> {
    let mut conn = pool.acquire().await.map_err(|e| db_error(&e))?;
    let (actor, admin) = invitation_sender(&mut conn, session_digest).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object(
            'id',i.id,'email',i.email,'sender',coalesce(u.name,'Deleted account'),
            'created',i.created,'expires',i.expires,'status',i.status,'finished',i.finished,
            'failure',CASE WHEN i.status='failed' AND i.failure IS NULL
                           THEN 'Mail submission interrupted.' ELSE i.failure END
         )
         FROM invitation_status i LEFT JOIN users u ON u.id=i.sender
         WHERE dismissed IS NULL AND ($1 OR sender=$2) ORDER BY i.id DESC",
    )
    .bind(admin)
    .bind(actor)
    .fetch_all(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?;

    let blob: Option<Vec<u8>> = sqlx::query_scalar("SELECT mail FROM installation")
        .fetch_one(&mut *conn)
        .await
        .map_err(|e| db_error(&e))?;
    let sender = if admin {
        blob.as_ref()
            .and_then(|b| key.open::<MailConfig>("smtp", b.clone()).ok())
            .map(|m| (m.from, m.host))
    } else {
        None
    };

    Ok(json!({
        "items": rows,
        "smtp": blob.is_some(),
        "from": sender.as_ref().map(|s| &s.0),
        "host": sender.as_ref().map(|s| &s.1),
    }))
}

async fn check_invite_preconditions(
    conn: &mut PgConnection,
    actor: i32,
    email: &str,
    ctx: InviteContext<'_>,
) -> Result<()> {
    let configured: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM providers WHERE enabled AND (credentials IS NOT NULL OR $1))",
    )
    .bind(ctx.has_broker)
    .fetch_one(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?;
    if !ctx.demo && !configured {
        return Err(Error::bad(
            "Enable a sign-in provider before inviting people.",
        ));
    }

    let blocked: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM users WHERE lower(email)=$1 AND verified AND status<>'pending')",
    )
    .bind(email)
    .fetch_one(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?;
    if blocked {
        return Err(Error::bad(
            "This address cannot be invited. An administrator can review the directory.",
        ));
    }

    let too_many: bool = sqlx::query_scalar(
        "SELECT count(*)>=50 FROM invitations WHERE sender=$1 AND created>now()-interval '1 hour'",
    )
    .bind(actor)
    .fetch_one(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?;
    if too_many {
        return Err(Error::bad("Hourly invitation limit reached. Try later."));
    }
    Ok(())
}

/// Creates a 24-hour single-use invitation and either returns the manual link or submits it via SMTP.
///
/// Releases the PostgreSQL advisory lock before performing outbound SMTP delivery.
///
/// # Errors
/// Returns [`Error`] if unauthorized, rate-limited, address is blocked, or delivery state changed.
pub async fn create(
    pool: &PgPool,
    key: &SealingKey,
    session_digest: &[u8],
    ctx: InviteContext<'_>,
    input: CreateInvite,
) -> Result<Value> {
    let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;
    let (actor, admin) = invitation_sender(&mut tx, session_digest).await?;
    let email = nexus_mail::validate_smtp_address(&input.email)?;
    check_invite_preconditions(&mut tx, actor, &email, ctx).await?;

    let mail = if input.manual {
        None
    } else {
        if ctx.demo {
            return Err(Error::bad("Local test mode uses preview links only."));
        }
        let blob: Option<Vec<u8>> = sqlx::query_scalar("SELECT mail FROM installation")
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| db_error(&e))?;
        Some(key.open::<MailConfig>(
            "smtp",
            blob.ok_or_else(|| Error::bad("Connect a mail server first."))?,
        )?)
    };

    // Reissuing replaces this sender's outstanding link, retaining its history.
    sqlx::query(
        "UPDATE invitations SET state='revoked',finished=now()
         WHERE email=$1 AND (sender=$2 OR $3) AND state IN ('manual','sent','sending')
           AND expires>now() AND NOT(state='sending' AND created<now()-interval '2 minutes')",
    )
    .bind(&email)
    .bind(actor)
    .bind(admin)
    .execute(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?;

    let token = secret();
    let id: i32 = sqlx::query_scalar(
        "INSERT INTO invitations(sender,email,digest,state) VALUES($1,$2,$3,$4) RETURNING id",
    )
    .bind(actor)
    .bind(&email)
    .bind(hash(&token))
    .bind(if input.manual { "manual" } else { "sending" })
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?;

    audit(
        &mut tx,
        Some(actor),
        "Created invitation",
        &format!("#{id}"),
    )
    .await?;
    tx.commit().await.map_err(|e| db_error(&e))?;

    let url = format!("{}/join#invite={token}", ctx.origin);
    let body = format!(
        "You’re invited to join {}.\n\nOpen this one-time link within 24 hours and sign in with a provider that verifies {email}.\n\n{url}\n\nIf you weren’t expecting this invitation, ignore this message.",
        ctx.site
    );

    if let Some(mail) = mail {
        let result = nexus_mail::deliver(&mail, &email, "Invitation to Runvil Nexus", body).await;
        let status = if result.is_ok() { "sent" } else { "failed" };
        let changed = sqlx::query(
            "UPDATE invitations SET state=$2,failure=$3,
             finished=CASE WHEN $2='failed' THEN now() END
             WHERE id=$1 AND state='sending' AND created>now()-interval '2 minutes'",
        )
        .bind(id)
        .bind(status)
        .bind(result.err().as_ref().map(Error::message))
        .execute(pool)
        .await
        .map_err(|e| db_error(&e))?;
        if changed.rows_affected() == 0 {
            return Err(Error::bad(
                "Invitation changed during delivery. Refresh invitations.",
            ));
        }
        Ok(json!({ "id": id, "status": status }))
    } else {
        Ok(json!({ "id": id, "status": "manual", "url": url, "body": body }))
    }
}

/// Revokes, dismisses, or clears invitations according to the caller's role.
///
/// # Errors
/// Returns [`Error`] if unauthorized or the target invitation is unavailable.
pub async fn manage(pool: &PgPool, session_digest: &[u8], input: ManageInvite) -> Result<()> {
    let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;
    let (actor, admin) = invitation_sender(&mut tx, session_digest).await?;
    let dismiss = match input.action.as_str() {
        "clear" if admin => true,
        "dismiss" if admin && input.id.is_some() => true,
        "revoke" if input.id.is_some() => false,
        _ => return Err(Error::denied("Cannot change these invitations.")),
    };
    let all = input.action == "clear";
    let n = sqlx::query(
        "UPDATE invitations i SET
            state=CASE WHEN v.status IN ('manual','sent','sending') THEN 'revoked' ELSE i.state END,
            finished=CASE WHEN v.status IN ('manual','sent','sending') THEN now() ELSE i.finished END,
            dismissed=CASE WHEN $4 THEN now() ELSE NULL END
         FROM invitation_status v
         WHERE v.id=i.id AND i.dismissed IS NULL AND (i.sender=$1 OR $2) AND ($5 OR i.id=$3)
           AND ($4 OR v.status IN ('manual','sent','sending'))",
    )
    .bind(actor)
    .bind(admin)
    .bind(input.id)
    .bind(dismiss)
    .bind(all)
    .execute(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?
    .rows_affected();

    if n == 0 && !all {
        return Err(Error::bad("Invitation is unavailable or already closed."));
    }
    let detail = if all {
        format!("{n} entries")
    } else if let Some(id) = input.id {
        format!("#{id}")
    } else {
        return Err(Error::denied("Cannot change these invitations."));
    };
    audit(
        &mut tx,
        Some(actor),
        if dismiss {
            "Dismissed invitations"
        } else {
            "Revoked invitation"
        },
        &detail,
    )
    .await?;
    tx.commit().await.map_err(|e| db_error(&e))?;
    Ok(())
}

/// Checks whether a plaintext invitation token currently refers to an open, non-dismissed invitation.
///
/// # Errors
/// Returns [`Error::EXPIRED`] when the invitation is missing, expired, revoked, or already accepted.
pub async fn ensure_open_token(pool: &PgPool, token: &str) -> Result<()> {
    let valid: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM invitation_status
         WHERE digest=$1 AND dismissed IS NULL AND status IN ('manual','sent'))",
    )
    .bind(hash(token))
    .fetch_one(pool)
    .await
    .map_err(|e| db_error(&e))?;
    if !valid {
        return Err(Error::EXPIRED);
    }
    Ok(())
}

/// Returns the recipient email for an open invitation digest, if any (used to match secondary GitHub emails).
///
/// # Errors
/// Returns an internal [`Error`] if the lookup fails.
pub async fn open_recipient_email(pool: &PgPool, digest: &[u8]) -> Result<Option<String>> {
    sqlx::query_scalar(
        "SELECT email FROM invitation_status
         WHERE digest=$1 AND status IN ('sent','manual') AND dismissed IS NULL",
    )
    .bind(digest)
    .fetch_optional(pool)
    .await
    .map_err(|e| db_error(&e))
}

/// Records an aborted or failed OAuth sign-in attempt against an open invitation digest.
///
/// # Errors
/// Returns an internal [`Error`] if updating the failure column fails.
pub async fn record_oauth_failure(pool: &PgPool, digest: &[u8]) -> Result<()> {
    sqlx::query(
        "UPDATE invitations SET failure='Provider sign-in was canceled or failed.'
         WHERE digest=$1 AND failure IS NULL AND state IN ('sent','manual') AND expires>now()",
    )
    .bind(digest)
    .execute(pool)
    .await
    .map_err(|e| db_error(&e))?;
    Ok(())
}

/// Validates an invitation digest against `profile` inside a locked transaction, recording failure reasons.
///
/// # Errors
/// Returns [`Error::EXPIRED`], [`LoginCode::Mismatch`], or [`LoginCode::Conflict`] when validation fails.
pub async fn validate(conn: &mut PgConnection, digest: &[u8], profile: &Profile) -> Result<i32> {
    let (id, email): (i32, String) = sqlx::query_as(
        "SELECT i.id,i.email FROM invitation_status i JOIN users u ON u.id=i.sender
         WHERE digest=$1 AND i.status IN ('manual','sent') AND dismissed IS NULL
           AND u.status='active' AND (u.admin OR u.operator)",
    )
    .bind(digest)
    .fetch_optional(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or(Error::EXPIRED)?;

    let failure = if !profile.verified
        || !profile
            .email
            .as_ref()
            .is_some_and(|s| s.eq_ignore_ascii_case(&email))
    {
        Some(Error::login(
            LoginCode::Mismatch,
            "Provider did not verify the invited address.",
        ))
    } else {
        let conflict: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM users u WHERE
              (verified AND lower(email)=$1 AND status='disabled') OR
              (verified AND lower(email)=$1 AND NOT EXISTS(SELECT 1 FROM identities WHERE user_id=u.id AND issuer=$2 AND subject=$3)) OR
              (EXISTS(SELECT 1 FROM identities WHERE user_id=u.id AND issuer=$2 AND subject=$3)
               AND (status='disabled' OR lower(email) IS DISTINCT FROM $1)))",
        )
        .bind(email)
        .bind(&profile.issuer)
        .bind(&profile.subject)
        .fetch_one(&mut *conn)
        .await
        .map_err(|e| db_error(&e))?;
        conflict.then_some(Error::login(
            LoginCode::Conflict,
            "Account needs administrator review.",
        ))
    };

    if let Some(reason) = failure {
        sqlx::query("UPDATE invitations SET failure=$1 WHERE id=$2")
            .bind(reason.message())
            .bind(id)
            .execute(conn)
            .await
            .map_err(|e| db_error(&e))?;
        return Err(reason);
    }
    Ok(id)
}

/// Marks invitation `invite_id` as accepted by `user_id` and records an audit entry inside `conn`.
///
/// # Errors
/// Returns an internal [`Error`] if the update fails.
pub async fn mark_accepted(conn: &mut PgConnection, invite_id: i32, user_id: i32) -> Result<()> {
    sqlx::query(
        "UPDATE invitations SET state='accepted',accepted_by=$1,finished=now() WHERE id=$2",
    )
    .bind(user_id)
    .bind(invite_id)
    .execute(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?;
    audit(
        conn,
        Some(user_id),
        "Accepted invitation",
        &format!("#{invite_id}"),
    )
    .await
}

/// Revokes unexpired invitations sent by `member_id` (and optionally addressed to their verified email).
///
/// # Errors
/// Returns an internal [`Error`] if the update fails.
pub async fn revoke_for_member(
    conn: &mut PgConnection,
    member_id: i32,
    include_received_email: bool,
) -> Result<()> {
    sqlx::query(
        "UPDATE invitations SET state='revoked',finished=now()
         WHERE (sender=$1 OR ($2 AND email=(SELECT lower(email) FROM users WHERE id=$1 AND verified)))
           AND state IN ('manual','sent','sending') AND expires>now()",
    )
    .bind(member_id)
    .bind(include_received_email)
    .execute(conn)
    .await
    .map_err(|e| db_error(&e))?;
    Ok(())
}
