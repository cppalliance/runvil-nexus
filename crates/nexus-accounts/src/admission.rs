//! Account admission, pending-request transfer, policy rules, and member state transitions.

use nexus_core::{
    Error, LoginCode, PendingRef, Profile, Result, domain_keys, domain_rule, verified_domain,
};
use nexus_db::{audit, db_error};
use serde::Deserialize;
use sqlx::{PgConnection, PgPool};

/// Returns `true` once an administrator account has claimed this installation.
///
/// # Errors
/// Returns an internal [`Error`] if the database query fails.
pub async fn claimed(pool: &PgPool) -> Result<bool> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users WHERE admin)")
        .fetch_one(pool)
        .await
        .map_err(|e| db_error(&e))
}

async fn link_existing_account(
    conn: &mut PgConnection,
    profile: &Profile,
    session: &[u8],
    existing: Option<(i32, String, bool)>,
    operator_only: bool,
) -> Result<i32> {
    let id: i32 = sqlx::query_scalar(
        "SELECT s.user_id FROM sessions s JOIN users u ON u.id=s.user_id
         WHERE s.digest=$1 AND expires>now() AND s.created>now()-interval '10 minutes'
           AND u.status='active' AND (NOT $2 OR u.admin)",
    )
    .bind(session)
    .bind(operator_only)
    .fetch_optional(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or_else(|| Error::denied("Sign in again to connect a provider."))?;
    if existing.is_some() {
        return Err(Error::login(
            LoginCode::Linked,
            "That login is already registered. Accounts were left unchanged.",
        ));
    }
    add_identity(conn, id, profile).await?;
    sqlx::query(
        "UPDATE users SET revision=DEFAULT,picture=coalesce($2,picture),
         email=coalesce(email,$3),
         verified=CASE WHEN email IS NULL THEN $4 ELSE verified END
         WHERE id=$1",
    )
    .bind(id)
    .bind(&profile.picture)
    .bind(&profile.email)
    .bind(profile.verified)
    .execute(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?;
    audit(conn, Some(id), "Connected login", &profile.provider).await?;
    Ok(id)
}

async fn reopen_existing_account(
    conn: &mut PgConnection,
    profile: &Profile,
    id: i32,
    state: &str,
    invited: bool,
) -> Result<i32> {
    if state == "disabled" {
        let declined: bool =
            sqlx::query_scalar("SELECT admission='Declined' FROM users WHERE id=$1")
                .bind(id)
                .fetch_one(&mut *conn)
                .await
                .map_err(|e| db_error(&e))?;
        return Err(if declined {
            Error::login(LoginCode::Declined, "Request declined.")
        } else {
            Error::login(LoginCode::Disabled, "This account has been decommissioned.")
        });
    }
    if invited && state == "pending" {
        sqlx::query(
            "UPDATE users SET status='active',verified=true,admission='Invitation',decided_at=now()
             WHERE id=$1",
        )
        .bind(id)
        .execute(&mut *conn)
        .await
        .map_err(|e| db_error(&e))?;
    }
    sqlx::query(
        "UPDATE users SET revision=DEFAULT,last_seen=now(),picture=coalesce($2,picture) WHERE id=$1",
    )
    .bind(id)
    .bind(&profile.picture)
    .execute(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?;
    Ok(id)
}

/// Admits, links, or re-authenticates `profile` inside an already locked transaction.
///
/// # Errors
/// Returns [`Error`] with [`nexus_core::ErrorKind::Forbidden`] when setup is incomplete,
/// linking is invalid, local-test restrictions fail, registration is closed, or the account is disabled.
pub async fn admit(
    conn: &mut PgConnection,
    profile: &Profile,
    link_session: Option<&[u8]>,
    invited: bool,
    operator_only: bool,
) -> Result<i32> {
    let operator = profile.issuer == "operator";
    if !operator
        && !sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM users WHERE admin)")
            .fetch_one(&mut *conn)
            .await
            .map_err(|e| db_error(&e))?
    {
        return Err(Error::denied("The operator must finish setup first."));
    }
    let existing: Option<(i32, String, bool)> = sqlx::query_as(
        "SELECT u.id,u.status,u.admin FROM identities i JOIN users u ON u.id=i.user_id
         WHERE issuer=$1 AND subject=$2",
    )
    .bind(&profile.issuer)
    .bind(&profile.subject)
    .fetch_optional(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?;

    if let Some(session) = link_session {
        return link_existing_account(conn, profile, session, existing, operator_only).await;
    }

    // A real provider callback in local test mode may only return to a previously linked operator.
    if operator_only && !matches!(existing, Some((_, _, true))) {
        return Err(Error::login(LoginCode::Unlinked, "Account not linked."));
    }

    if let Some((id, state, _)) = existing {
        return reopen_existing_account(conn, profile, id, &state, invited).await;
    }

    // A new login claiming an address already seen here needs manual review,
    // even when the original account is decommissioned.
    let registration: String = sqlx::query_scalar("SELECT registration FROM installation")
        .fetch_one(&mut *conn)
        .await
        .map_err(|e| db_error(&e))?;
    if !operator && !invited && registration == "closed" {
        return Err(Error::login(
            LoginCode::Closed,
            "Registration is invitation only.",
        ));
    }

    let keys = verified_domain(profile)
        .map(|host| domain_keys(&host))
        .unwrap_or_default();
    let (matched, repeat): (Option<String>, bool) = sqlx::query_as(
        "SELECT (SELECT name FROM domains WHERE name=ANY($1::text[])
                 ORDER BY array_position($1::text[], name) LIMIT 1),
                EXISTS(SELECT 1 FROM users WHERE verified AND lower(email)=lower($2))",
    )
    .bind(keys)
    .bind(&profile.email)
    .fetch_one(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?;

    let domain_reason = matched.map(|rule| format!("Verified domain · {rule}"));
    let (status, why) = if operator {
        ("active", "Server operator")
    } else if invited {
        ("active", "Invitation")
    } else if !repeat && registration == "automatic" {
        ("active", "Automatic approval")
    } else if !repeat && let Some(reason) = domain_reason.as_deref() {
        ("active", reason)
    } else {
        ("pending", "Awaiting approval")
    };

    let id: i32 = sqlx::query_scalar(
        "INSERT INTO users(name,email,verified,picture,admin,status,admission)
         VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",
    )
    .bind(&profile.name)
    .bind(&profile.email)
    .bind(profile.verified)
    .bind(&profile.picture)
    .bind(operator)
    .bind(status)
    .bind(why)
    .fetch_one(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?;
    add_identity(conn, id, profile).await?;
    audit(conn, Some(id), "Registered", why).await?;
    Ok(id)
}

async fn add_identity(conn: &mut PgConnection, id: i32, profile: &Profile) -> Result<()> {
    let n = sqlx::query(
        "INSERT INTO identities(user_id,issuer,subject,provider) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
    )
    .bind(id)
    .bind(&profile.issuer)
    .bind(&profile.subject)
    .bind(&profile.provider)
    .execute(conn)
    .await
    .map_err(|e| db_error(&e))?
    .rows_affected();
    if n == 0 {
        return Err(Error::login(
            LoginCode::Linked,
            "That provider is already connected.",
        ));
    }
    Ok(())
}

async fn remove_pending(conn: &mut PgConnection, id: i32) -> Result<()> {
    sqlx::query("DELETE FROM sessions WHERE user_id=$1")
        .bind(id)
        .execute(&mut *conn)
        .await
        .map_err(|e| db_error(&e))?;
    sqlx::query("DELETE FROM identities WHERE user_id=$1")
        .bind(id)
        .execute(&mut *conn)
        .await
        .map_err(|e| db_error(&e))?;
    let removed = sqlx::query("DELETE FROM users WHERE id=$1 AND NOT admin AND status='pending'")
        .bind(id)
        .execute(conn)
        .await
        .map_err(|e| db_error(&e))?;
    if removed.rows_affected() != 1 {
        return Err(Error::bad(
            "Request changed. Refresh People and review again.",
        ));
    }
    Ok(())
}

/// Transfers an exact pending provider identity to the administrator holding a recent session.
///
/// # Errors
/// Returns [`Error`] with [`LoginCode::Transfer`] if the session is stale or the pending identity changed.
pub async fn transfer(
    conn: &mut PgConnection,
    source: PendingRef,
    session_digest: &[u8],
    profile: &Profile,
) -> Result<()> {
    let denied = || Error::login(LoginCode::Transfer, "Login transfer could not be verified.");
    let admin: i32 = sqlx::query_scalar(
        "SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id
         WHERE u.admin AND u.status='active' AND s.digest=$1 AND s.expires>now()
           AND s.created>now()-interval '10 minutes' FOR UPDATE OF s",
    )
    .bind(session_digest)
    .fetch_optional(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or_else(denied)?;

    // Only the exact provider identity proven by this callback can move. Never match email.
    let name: String = sqlx::query_scalar(
        "UPDATE identities i SET user_id=$1 FROM users u
         WHERE i.user_id=u.id AND u.id=$2 AND u.revision=$3 AND u.status='pending' AND NOT u.admin
           AND i.issuer=$4 AND i.subject=$5 AND i.provider=$6
           AND NOT EXISTS (SELECT FROM identities WHERE user_id=$1 AND provider=$6)
         RETURNING u.name",
    )
    .bind(admin)
    .bind(source.id)
    .bind(source.revision)
    .bind(&profile.issuer)
    .bind(&profile.subject)
    .bind(&profile.provider)
    .fetch_optional(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or_else(denied)?;

    let remaining = sqlx::query(
        "UPDATE users SET revision=DEFAULT WHERE id=$1
         AND EXISTS (SELECT FROM identities WHERE user_id=$1)",
    )
    .bind(source.id)
    .execute(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?;
    if remaining.rows_affected() == 0 {
        remove_pending(conn, source.id).await?;
    } else {
        sqlx::query("DELETE FROM sessions WHERE user_id=$1")
            .bind(source.id)
            .execute(&mut *conn)
            .await
            .map_err(|e| db_error(&e))?;
    }
    sqlx::query("UPDATE users SET revision=DEFAULT WHERE id=$1")
        .bind(admin)
        .execute(&mut *conn)
        .await
        .map_err(|e| db_error(&e))?;
    audit(
        conn,
        Some(admin),
        "Transferred login to administrator",
        &format!("{} from {name} (#{})", profile.provider, source.id),
    )
    .await
}

/// Installation policy mutation requested by an administrator.
#[derive(Debug, Deserialize)]
pub struct PolicyUpdate {
    /// Setting family (`registration`, `domain`, or `provider`).
    pub kind: String,
    /// Target setting value (policy slug, domain pattern, or provider slug).
    pub value: String,
    /// Enable/add (`true`) or disable/remove (`false`).
    pub enabled: bool,
}

/// Applies an administrator policy update to registration mode, domain rules, or provider toggles.
///
/// # Errors
/// Returns [`Error`] if the caller is not an administrator or the rule/provider is invalid.
pub async fn update_policy(
    pool: &PgPool,
    session_digest: &[u8],
    input: PolicyUpdate,
) -> Result<()> {
    let actor = nexus_db::admin_session(pool, session_digest).await?;
    let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;
    let (label, value) = match input.kind.as_str() {
        "registration" if matches!(input.value.as_str(), "closed" | "review" | "automatic") => {
            sqlx::query("UPDATE installation SET registration=$1")
                .bind(&input.value)
                .execute(&mut *tx)
                .await
                .map_err(|e| db_error(&e))?;
            ("Registration policy", input.value)
        }
        "domain" => {
            let value = domain_rule(&input.value, input.enabled).ok_or_else(|| {
                Error::bad(
                    "Use a domain such as cppalliance.org or *.cppalliance.org. Public suffixes are too broad.",
                )
            })?;
            let q = if input.enabled {
                "INSERT INTO domains VALUES ($1) ON CONFLICT DO NOTHING"
            } else {
                "DELETE FROM domains WHERE name=$1"
            };
            if sqlx::query(q)
                .bind(&value)
                .execute(&mut *tx)
                .await
                .map_err(|e| db_error(&e))?
                .rows_affected()
                == 0
            {
                return Err(Error::bad(if input.enabled {
                    "That domain rule is already listed."
                } else {
                    "That rule was already removed. Refresh the page."
                }));
            }
            (
                if input.enabled {
                    "Allowed domain"
                } else {
                    "Removed domain"
                },
                value,
            )
        }
        "provider" => {
            if sqlx::query("UPDATE providers SET enabled=$2,generation=generation+1 WHERE name=$1")
                .bind(&input.value)
                .bind(input.enabled)
                .execute(&mut *tx)
                .await
                .map_err(|e| db_error(&e))?
                .rows_affected()
                != 1
            {
                return Err(Error::bad("Unknown provider."));
            }
            (
                if input.enabled {
                    "Enabled login"
                } else {
                    "Disabled login"
                },
                input.value,
            )
        }
        _ => return Err(Error::bad("Unknown setting.")),
    };
    audit(&mut tx, Some(actor), label, &value).await?;
    tx.commit().await.map_err(|e| db_error(&e))?;
    Ok(())
}

/// Side-effect summary returned after updating a member record inside a transaction.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MemberChangeOutcome {
    /// Whether outstanding invitations sent by the member should be revoked.
    pub revoke_sent_invitations: bool,
    /// Whether invitations targeting the member's verified email should also be revoked.
    pub revoke_received_invitations: bool,
    /// Whether the pending member row should be deleted after revoking invitations.
    pub delete_pending: bool,
    /// Verified administrator actor ID (used to bump revision after a pending delete).
    pub actor_id: i32,
}

/// Applies an administrator decision to a non-admin member inside a locked transaction.
///
/// Callers in the server layer coordinate invitation revocation inside the same transaction
/// before committing, keeping `nexus-accounts` and `nexus-invitations` decoupled.
///
/// # Errors
/// Returns [`Error`] if the action is unknown or the revision/status precondition fails.
pub async fn change_member(
    conn: &mut PgConnection,
    actor_id: i32,
    member_id: i32,
    action: &str,
    revision: i64,
) -> Result<MemberChangeOutcome> {
    let (allowed, target, reason) = match action {
        "grant" => ("active", "active", "Granted operator"),
        "revoke" => ("active", "active", "Revoked operator"),
        "approve" => ("pending", "active", "Approved"),
        "disable" => ("active", "disabled", "Decommissioned"),
        "reject" => ("pending", "disabled", "Declined"),
        "reject_delete" => ("pending", "pending", "Declined"),
        "restore" => ("disabled", "pending", "Restored for review"),
        _ => return Err(Error::bad("Unknown action.")),
    };

    let name: String = sqlx::query_scalar(
        "UPDATE users SET status=$1,
         admission=CASE WHEN $6 IN ('grant','revoke') THEN admission ELSE $2 END,
         operator=($6='grant'),revision=DEFAULT,
         decided_at=CASE WHEN $6 IN ('grant','revoke') THEN decided_at ELSE now() END
         WHERE id=$3 AND NOT admin AND status=$4 AND revision=$5
           AND ($6<>'grant' OR NOT operator) AND ($6<>'revoke' OR operator)
         RETURNING name",
    )
    .bind(target)
    .bind(reason)
    .bind(member_id)
    .bind(allowed)
    .bind(revision)
    .bind(action)
    .fetch_optional(&mut *conn)
    .await
    .map_err(|e| db_error(&e))?
    .ok_or_else(|| Error::bad("Account changed or protected. Refresh People and review again."))?;

    let delete_pending = action == "reject_delete";
    let disabled_or_deleted = target == "disabled" || delete_pending;

    if target == "disabled" {
        sqlx::query("DELETE FROM sessions WHERE user_id=$1")
            .bind(member_id)
            .execute(&mut *conn)
            .await
            .map_err(|e| db_error(&e))?;
    }

    let operation = match action {
        "reject" => "Declined (tombstoned)",
        "reject_delete" => "Declined (deleted, no tombstone)",
        _ => reason,
    };
    audit(
        conn,
        Some(actor_id),
        operation,
        &format!("{name} (#{member_id})"),
    )
    .await?;

    Ok(MemberChangeOutcome {
        revoke_sent_invitations: disabled_or_deleted || action == "revoke",
        revoke_received_invitations: disabled_or_deleted,
        delete_pending,
        actor_id,
    })
}

/// Finishes a `reject_delete` transition after invitations have been revoked in the same transaction.
///
/// # Errors
/// Returns [`Error`] if the pending row changed before removal.
pub async fn finish_pending_delete(
    conn: &mut PgConnection,
    actor_id: i32,
    member_id: i32,
) -> Result<()> {
    remove_pending(conn, member_id).await?;
    // Review polling uses max(revision), which may otherwise miss a deleted row.
    sqlx::query("UPDATE users SET revision=DEFAULT WHERE id=$1")
        .bind(actor_id)
        .execute(conn)
        .await
        .map_err(|e| db_error(&e))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use nexus_core::{GOOGLE_ISSUER, GOOGLE_PROVIDER};

    #[tokio::test]
    #[ignore = "requires a migrated disposable PostgreSQL database at NEXUS_TEST_DATABASE"]
    async fn transfer_requires_recent_admin_and_exact_pending_identity() -> Result<()> {
        let pool = PgPool::connect(
            &std::env::var("NEXUS_TEST_DATABASE").expect("set NEXUS_TEST_DATABASE"),
        )
        .await
        .map_err(|e| db_error(&e))?;
        let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
        nexus_db::lock(&mut tx).await?;
        let admin: i32 = sqlx::query_scalar("SELECT id FROM users WHERE admin")
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| db_error(&e))?;
        let (id, revision): (i32, i64) = sqlx::query_as(
            "INSERT INTO users(name,status,admission) VALUES ('Applicant','pending','Test') RETURNING id,revision",
        )
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| db_error(&e))?;
        let mut profile = Profile {
            issuer: "https://github.com".into(),
            provider: "github".into(),
            subject: "123".into(),
            name: "Applicant".into(),
            email: Some("owner@example.test".into()),
            verified: true,
            picture: None,
        };
        add_identity(&mut tx, id, &profile).await?;
        sqlx::query(
            "INSERT INTO sessions(digest,user_id,created) VALUES
            ('owner',$1,now()),('applicant',$2,now()),('old',$1,now()-interval '11 minutes')",
        )
        .bind(admin)
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_error(&e))?;

        let source = || PendingRef { id, revision };
        for invalid in [b"applicant".as_slice(), b"old", b"unknown"] {
            assert!(
                transfer(&mut tx, source(), invalid, &profile)
                    .await
                    .is_err()
            );
        }
        profile.subject = "456".into();
        assert!(
            transfer(&mut tx, source(), b"owner", &profile)
                .await
                .is_err()
        );
        profile.subject = "123".into();
        assert!(
            transfer(
                &mut tx,
                PendingRef {
                    id,
                    revision: revision + 1
                },
                b"owner",
                &profile
            )
            .await
            .is_err()
        );
        assert!(
            admit(&mut tx, &profile, Some(b"owner"), false, false)
                .await
                .is_err()
        );
        transfer(&mut tx, source(), b"owner", &profile).await?;
        assert_eq!(admit(&mut tx, &profile, None, false, false).await?, admin);
        assert!(
            transfer(&mut tx, source(), b"owner", &profile)
                .await
                .is_err()
        );
        let complete: bool = sqlx::query_scalar(
            "SELECT NOT EXISTS (SELECT FROM users WHERE id=$1)
               AND NOT EXISTS (SELECT FROM sessions WHERE user_id=$1)
               AND EXISTS (SELECT FROM audit WHERE actor=$2 AND operation='Transferred login to administrator')",
        )
        .bind(id)
        .bind(admin)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| db_error(&e))?;
        assert!(complete);
        tx.rollback().await.map_err(|e| db_error(&e))?;
        Ok(())
    }

    #[tokio::test]
    #[ignore = "requires a migrated disposable PostgreSQL database at NEXUS_TEST_DATABASE"]
    async fn link_operator_photo() {
        let pool = PgPool::connect(&std::env::var("NEXUS_TEST_DATABASE").unwrap())
            .await
            .unwrap();
        let mut tx = pool.begin().await.unwrap();
        let admin: i32 = sqlx::query_scalar("SELECT id FROM users WHERE admin")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        let member: i32 = sqlx::query_scalar(
            "INSERT INTO users(name,status,admission) VALUES ('Guest','active','Test') RETURNING id",
        )
        .fetch_one(&mut *tx)
        .await
        .unwrap();
        for id in [member, admin] {
            sqlx::query("INSERT INTO sessions(user_id,digest) VALUES ($1,$2)")
                .bind(id)
                .bind(id.to_le_bytes().to_vec())
                .execute(&mut *tx)
                .await
                .unwrap();
        }
        let profile = Profile {
            issuer: GOOGLE_ISSUER.into(),
            provider: GOOGLE_PROVIDER.into(),
            subject: "test-subject".into(),
            email: Some("test@example.test".into()),
            verified: true,
            name: "Test login".into(),
            picture: Some("https://lh3.googleusercontent.com/fixture".into()),
        };
        assert!(admit(&mut tx, &profile, None, false, true).await.is_err());
        assert!(
            admit(&mut tx, &profile, Some(&member.to_le_bytes()), false, true)
                .await
                .is_err()
        );
        assert_eq!(
            admit(&mut tx, &profile, Some(&admin.to_le_bytes()), false, true)
                .await
                .unwrap(),
            admin
        );
        assert_eq!(
            admit(&mut tx, &profile, None, false, true).await.unwrap(),
            admin
        );
        let saved: (bool, String, String) =
            sqlx::query_as("SELECT admin,picture,email FROM users WHERE id=$1")
                .bind(admin)
                .fetch_one(&mut *tx)
                .await
                .unwrap();
        assert_eq!(
            saved,
            (true, profile.picture.unwrap(), profile.email.unwrap())
        );
        tx.rollback().await.unwrap();
    }
}
