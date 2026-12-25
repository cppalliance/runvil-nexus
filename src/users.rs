use crate::{App, Error, Result, auth};
use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};

pub(crate) struct Profile {
    pub(crate) issuer: String,
    pub(crate) subject: String,
    pub(crate) provider: String,
    pub(crate) name: String,
    pub(crate) email: Option<String>,
    pub(crate) verified: bool,
    pub(crate) picture: Option<String>,
}

pub(crate) async fn audit(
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
        .await?;
    Ok(())
}

fn domain(s: &str) -> Option<String> {
    let s = s.trim().to_ascii_lowercase();
    (s.len() <= 253
        && s.contains('.')
        && s.split('.').all(|part| {
            !part.is_empty()
                && part.len() <= 63
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        }))
    .then_some(s)
}

fn verified_domain(p: &Profile) -> Option<String> {
    let (user, host) = p.email.as_deref()?.split_once('@')?;
    if !p.verified || user.is_empty() || host != host.trim() || user.contains(char::is_whitespace) {
        return None;
    }
    domain(host)
}

// A wildcard is a rule prefix only. Never allow one in a provider claim.
fn domain_rule(value: &str, adding: bool) -> Option<String> {
    let rule = value.trim().to_ascii_lowercase();
    let base = rule.strip_prefix("*.").unwrap_or(&rule);
    if domain(base).as_deref() != Some(base) || rule.len() > 253 {
        return None;
    }
    // Keep older entries removable even if the public suffix list changes.
    if adding && (base.parse::<std::net::IpAddr>().is_ok() || psl::domain_str(base).is_none()) {
        return None;
    }
    Some(rule)
}

// Build literal lookup keys only at label boundaries, most specific first.
fn domain_keys(host: &str) -> Vec<String> {
    let mut keys = vec![host.to_owned()];
    let mut rest = host;
    while let Some((_, parent)) = rest.split_once('.') {
        if !parent.contains('.') {
            break;
        }
        keys.push(format!("*.{parent}"));
        rest = parent;
    }
    keys
}

// Serialize admission decisions, link operations and administrator actions.
// No network calls to external services while this lock is held.
pub(crate) async fn lock(conn: &mut PgConnection) -> Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(730881)")
        .execute(conn)
        .await?;
    Ok(())
}

pub(crate) async fn claimed(pool: &PgPool) -> Result<bool> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users WHERE admin)")
            .fetch_one(pool)
            .await?,
    )
}

pub(crate) async fn admit(
    conn: &mut PgConnection,
    p: &Profile,
    link: Option<&[u8]>,
    invited: bool,
    operator_only: bool,
) -> Result<i32> {
    let operator = p.issuer == "operator";
    if !operator
        && !sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM users WHERE admin)")
            .fetch_one(&mut *conn)
            .await?
    {
        return Err(Error::denied("The operator must finish setup first."));
    }
    let existing:Option<(i32,String,bool)>=sqlx::query_as("SELECT u.id,u.status,u.admin FROM identities i JOIN users u ON u.id=i.user_id WHERE issuer=$1 AND subject=$2")
        .bind(&p.issuer).bind(&p.subject).fetch_optional(&mut *conn).await?;
    if let Some(session) = link {
        let id:i32=sqlx::query_scalar("SELECT s.user_id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.digest=$1 AND expires>now() AND s.created>now()-interval '10 minutes' AND u.status='active' AND (NOT $2 OR u.admin)")
            .bind(session).bind(operator_only).fetch_optional(&mut *conn).await?.ok_or(Error::denied("Sign in again to connect a provider."))?;
        if existing.is_some() {
            return Err(Error::login(
                "linked",
                "That login is already registered. Accounts were left unchanged.",
            ));
        }
        add_identity(conn, id, p).await?;
        sqlx::query("UPDATE users SET revision=DEFAULT,picture=coalesce($2,picture), email=coalesce(email,$3), verified=CASE WHEN email IS NULL THEN $4 ELSE verified END WHERE id=$1")
            .bind(id).bind(&p.picture).bind(&p.email).bind(p.verified).execute(&mut *conn).await?;
        audit(conn, Some(id), "Connected login", &p.provider).await?;
        return Ok(id);
    }
    // A real provider callback in local test mode may only return to a previously linked operator.
    // Never fall through to normal registration or domain-based admission.
    if operator_only && !matches!(existing, Some((_, _, true))) {
        return Err(Error::login("unlinked", "Account not linked."));
    }
    if let Some((id, state, _)) = existing {
        if state == "disabled" {
            let declined: bool =
                sqlx::query_scalar("SELECT admission='Declined' FROM users WHERE id=$1")
                    .bind(id)
                    .fetch_one(&mut *conn)
                    .await?;
            return Err(if declined {
                Error::login("declined", "Request declined.")
            } else {
                Error::login("disabled", "This account has been decommissioned.")
            });
        }
        if invited && state == "pending" {
            sqlx::query("UPDATE users SET status='active',verified=true,admission='Invitation',decided_at=now() WHERE id=$1").bind(id).execute(&mut *conn).await?;
        }
        sqlx::query("UPDATE users SET revision=DEFAULT,last_seen=now(), picture=coalesce($2,picture) WHERE id=$1")
            .bind(id)
            .bind(&p.picture)
            .execute(&mut *conn)
            .await?;
        return Ok(id);
    }
    // A new login claiming an address already seen here needs manual review,
    // even when the original account is decommissioned.
    let registration: String = sqlx::query_scalar("SELECT registration FROM installation")
        .fetch_one(&mut *conn)
        .await?;
    if !operator && !invited && registration == "closed" {
        return Err(Error::login("closed", "Registration is invitation only."));
    }
    let keys = verified_domain(p)
        .map(|host| domain_keys(&host))
        .unwrap_or_default();
    let (matched, repeat): (Option<String>, bool) = sqlx::query_as(
        "SELECT (SELECT name FROM domains WHERE name=ANY($1::text[])
                 ORDER BY array_position($1::text[], name) LIMIT 1),
                EXISTS(SELECT 1 FROM users WHERE verified AND lower(email)=lower($2))",
    )
    .bind(keys)
    .bind(&p.email)
    .fetch_one(&mut *conn)
    .await?;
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
    let id:i32=sqlx::query_scalar("INSERT INTO users(name,email,verified,picture,admin,status,admission) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id")
        .bind(&p.name).bind(&p.email).bind(p.verified).bind(&p.picture).bind(operator).bind(status).bind(why)
        .fetch_one(&mut *conn).await?;
    add_identity(conn, id, p).await?;
    audit(conn, Some(id), "Registered", why).await?;
    Ok(id)
}

async fn add_identity(conn: &mut PgConnection, id: i32, p: &Profile) -> Result<()> {
    let n=sqlx::query("INSERT INTO identities(user_id,issuer,subject,provider) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING")
        .bind(id).bind(&p.issuer).bind(&p.subject).bind(&p.provider).execute(conn).await?.rows_affected();
    if n == 0 {
        return Err(Error::login(
            "linked",
            "That provider is already connected.",
        ));
    }
    Ok(())
}

pub(crate) async fn me(State(app): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let providers: Vec<String> =
        sqlx::query_scalar("SELECT name FROM providers WHERE enabled ORDER BY name")
            .fetch_all(&app.pool)
            .await?;
    let current:Option<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',u.id,'name',u.name,'email',u.email,'verified',u.verified,'avatar',u.photo,'picture',u.picture,'initials_only',u.initials_only,'admin',u.admin,'operator',u.operator,'status',u.status,'providers',ARRAY(SELECT provider FROM identities WHERE user_id=u.id ORDER BY provider)) FROM profiles u JOIN sessions s ON u.id=s.user_id WHERE s.digest=$1 AND s.expires>now() AND u.status<>'disabled'")
        .bind(auth::sid(&app,&h)).fetch_optional(&app.pool).await?;
    let available:Vec<String>=sqlx::query_scalar("SELECT name FROM providers p WHERE enabled AND ($1 OR credentials IS NOT NULL)
        AND (NOT $2 OR $3 OR EXISTS (SELECT 1 FROM identities i JOIN users u ON u.id=i.user_id WHERE u.admin AND i.provider=p.name)) ORDER BY name")
        .bind(app.oidc.is_some()).bind(app.demo).bind(current.as_ref().is_some_and(|u|u["admin"]==true)).fetch_all(&app.pool).await?;
    let registration: String = sqlx::query_scalar("SELECT registration FROM installation")
        .fetch_one(&app.pool)
        .await?;
    let review = if current.as_ref().is_some_and(|u| u["admin"] == true) {
        Some(sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('revision',(SELECT max(revision) FROM users),'pending',(SELECT count(*) FROM users WHERE status='pending'))").fetch_one(&app.pool).await?)
    } else {
        None
    };
    Ok(Json(
        json!({"registration":registration,"review":review,"site":app.site,"local":app.local,"claimed":claimed(&app.pool).await?,
        "demo":app.demo,"available":available,"configured":!available.is_empty(),"providers":providers,"user":current}),
    ))
}

pub(crate) async fn directory(State(app): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let (_, admin) = auth::active(&app, &h).await?;
    let people:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',u.id,'name',u.name,'avatar',u.photo,'admin',u.admin,'operator',u.operator,'status',u.status,'joined',u.joined) ||
        CASE WHEN $1 THEN jsonb_build_object('email',u.email,'verified',u.verified,'admission',u.admission,'seen',u.last_seen,'revision',u.revision,'decided',u.decided_at,'providers',ARRAY(SELECT provider FROM identities WHERE user_id=u.id ORDER BY provider)) ELSE '{}'::jsonb END
        FROM profiles u WHERE $1 OR status='active' ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, joined DESC, id DESC")
        .bind(admin).fetch_all(&app.pool).await?;
    Ok(Json(json!(people)))
}

pub(crate) async fn avatar(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<i32>,
) -> Result<Response> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let photo: Option<String> = sqlx::query_scalar(
        "SELECT t.avatar FROM sessions s JOIN users viewer ON viewer.id=s.user_id
         JOIN users t ON t.id=$2
         WHERE s.digest=$1 AND s.expires>now() AND viewer.status<>'disabled'
           AND t.avatar IS NOT NULL AND NOT t.initials_only
           AND (viewer.admin OR viewer.id=t.id OR (viewer.status='active' AND t.status='active'))",
    )
    .bind(auth::sid(&app, &h))
    .bind(id)
    .fetch_optional(&app.pool)
    .await?;
    let bytes = photo
        .as_deref()
        .and_then(|s| s.strip_prefix("data:image/jpeg;base64,"))
        .and_then(|s| STANDARD.decode(s).ok())
        .ok_or(Error::new(StatusCode::NOT_FOUND, "Photo unavailable."))?;
    Ok((
        [
            (header::CONTENT_TYPE, "image/jpeg"),
            (
                header::HeaderName::from_static("cross-origin-resource-policy"),
                "same-origin",
            ),
        ],
        bytes,
    )
        .into_response())
}

pub(crate) async fn settings(State(app): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    auth::admin(&app, &h).await?;
    let domains: Vec<String> = sqlx::query_scalar("SELECT name FROM domains ORDER BY name")
        .fetch_all(&app.pool)
        .await?;
    let events:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('actor',coalesce(u.name,'Deleted account'),'action',a.operation,'detail',a.detail,'date',a.happened) FROM audit a LEFT JOIN users u ON u.id=a.actor ORDER BY a.id DESC LIMIT 100").fetch_all(&app.pool).await?;
    let registered: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM providers WHERE credentials IS NOT NULL ORDER BY name",
    )
    .fetch_all(&app.pool)
    .await?;
    Ok(Json(
        json!({"registered":registered,"broker":app.oidc.is_some(),"domains":domains,"events":events,"origin":app.origin,"version":env!("CARGO_PKG_VERSION")}),
    ))
}

#[derive(Deserialize)]
pub(crate) struct Policy {
    kind: String,
    value: String,
    enabled: bool,
}
pub(crate) async fn policy(
    State(app): State<App>,
    h: HeaderMap,
    Json(input): Json<Policy>,
) -> Result<()> {
    let actor = auth::admin(&app, &h).await?;
    let mut tx = app.pool.begin().await?;
    lock(&mut tx).await?;
    let (label, value) = match input.kind.as_str() {
        "registration" if matches!(input.value.as_str(), "closed" | "review" | "automatic") => {
            sqlx::query("UPDATE installation SET registration=$1")
                .bind(&input.value)
                .execute(&mut *tx)
                .await?;
            ("Registration policy", input.value)
        }
        "domain" => {
            let value = domain_rule(&input.value, input.enabled).ok_or(Error::bad(
                "Use a domain such as cppalliance.org or *.cppalliance.org. Public suffixes are too broad.",
            ))?;
            let q = if input.enabled {
                "INSERT INTO domains VALUES ($1) ON CONFLICT DO NOTHING"
            } else {
                "DELETE FROM domains WHERE name=$1"
            };
            if sqlx::query(q)
                .bind(&value)
                .execute(&mut *tx)
                .await?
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
                .await?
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
    tx.commit().await?;
    Ok(())
}

#[derive(Deserialize)]
pub(crate) struct Pending {
    pub(crate) id: i32,
    pub(crate) revision: i64,
}

async fn remove_pending(conn: &mut PgConnection, id: i32) -> Result<()> {
    sqlx::query("DELETE FROM sessions WHERE user_id=$1")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    sqlx::query("DELETE FROM identities WHERE user_id=$1")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    let removed = sqlx::query("DELETE FROM users WHERE id=$1 AND NOT admin AND status='pending'")
        .bind(id)
        .execute(conn)
        .await?;
    if removed.rows_affected() != 1 {
        return Err(Error::bad(
            "Request changed. Refresh People and review again.",
        ));
    }
    Ok(())
}

pub(crate) async fn transfer(
    conn: &mut PgConnection,
    source: Pending,
    session: &[u8],
    profile: &Profile,
) -> Result<()> {
    let denied = || Error::login("transfer", "Login transfer could not be verified.");
    let admin: i32 = sqlx::query_scalar(
        "SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id
         WHERE u.admin AND u.status='active' AND s.digest=$1 AND s.expires>now()
         AND s.created>now()-interval '10 minutes' FOR UPDATE OF s",
    )
    .bind(session)
    .fetch_optional(&mut *conn)
    .await?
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
    .await?
    .ok_or_else(denied)?;
    let remaining = sqlx::query(
        "UPDATE users SET revision=DEFAULT WHERE id=$1
        AND EXISTS (SELECT FROM identities WHERE user_id=$1)",
    )
    .bind(source.id)
    .execute(&mut *conn)
    .await?;
    if remaining.rows_affected() == 0 {
        remove_pending(conn, source.id).await?;
    } else {
        sqlx::query("DELETE FROM sessions WHERE user_id=$1")
            .bind(source.id)
            .execute(&mut *conn)
            .await?;
    }
    sqlx::query("UPDATE users SET revision=DEFAULT WHERE id=$1")
        .bind(admin)
        .execute(&mut *conn)
        .await?;
    audit(
        conn,
        Some(admin),
        "Transferred login to administrator",
        &format!("{} from {name} (#{})", profile.provider, source.id),
    )
    .await
}

#[derive(Deserialize)]
pub(crate) struct Action {
    action: String,
    revision: i64,
}
pub(crate) async fn change(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<i32>,
    Json(body): Json<Action>,
) -> Result<()> {
    let actor = auth::admin(&app, &h).await?;
    let (allowed, target, reason) = match body.action.as_str() {
        "grant" => ("active", "active", "Granted operator"),
        "revoke" => ("active", "active", "Revoked operator"),
        "approve" => ("pending", "active", "Approved"),
        "disable" => ("active", "disabled", "Decommissioned"),
        "reject" => ("pending", "disabled", "Declined"),
        "reject_delete" => ("pending", "pending", "Declined"),
        "restore" => ("disabled", "pending", "Restored for review"),
        _ => return Err(Error::bad("Unknown action.")),
    };
    let mut tx = app.pool.begin().await?;
    lock(&mut tx).await?;
    let name: String = sqlx::query_scalar(
        "UPDATE users SET status=$1,admission=CASE WHEN $6 IN ('grant','revoke') THEN admission ELSE $2 END,
        operator=($6='grant'),revision=DEFAULT,
        decided_at=CASE WHEN $6 IN ('grant','revoke') THEN decided_at ELSE now() END
        WHERE id=$3 AND NOT admin AND status=$4 AND revision=$5
        AND ($6<>'grant' OR NOT operator) AND ($6<>'revoke' OR operator) RETURNING name",
    )
    .bind(target)
    .bind(reason)
    .bind(id)
    .bind(allowed)
    .bind(body.revision)
    .bind(&body.action)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(Error::bad(
        "Account changed or protected. Refresh People and review again.",
    ))?;
    let delete = body.action == "reject_delete";
    if target == "disabled" || delete || body.action == "revoke" {
        sqlx::query("UPDATE invitations SET state='revoked',finished=now() WHERE (sender=$1 OR ($2 AND email=(SELECT lower(email) FROM users WHERE id=$1 AND verified))) AND state IN ('manual','sent','sending') AND expires>now()")
            .bind(id).bind(target=="disabled" || delete).execute(&mut *tx).await?;
    }
    if delete {
        remove_pending(&mut tx, id).await?;
        // Review polling uses max(revision), which may otherwise miss a deleted row.
        sqlx::query("UPDATE users SET revision=DEFAULT WHERE id=$1")
            .bind(actor)
            .execute(&mut *tx)
            .await?;
    } else if target == "disabled" {
        sqlx::query("DELETE FROM sessions WHERE user_id=$1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    let operation = match body.action.as_str() {
        "reject" => "Declined (tombstoned)",
        "reject_delete" => "Declined (deleted, no tombstone)",
        _ => reason,
    };
    audit(&mut tx, Some(actor), operation, &format!("{name} (#{id})")).await?;
    tx.commit().await?;
    Ok(())
}

#[derive(Deserialize)]
pub(crate) struct Update {
    name: String,
    avatar: Option<String>,
}
pub(crate) async fn profile(
    State(app): State<App>,
    h: HeaderMap,
    Json(input): Json<Update>,
) -> Result<()> {
    let session = auth::sid(&app, &h);
    let id:i32=sqlx::query_scalar("SELECT s.user_id FROM sessions s JOIN users u ON s.user_id=u.id WHERE s.digest=$1 AND s.expires>now() AND u.status<>'disabled'")
        .bind(&session).fetch_optional(&app.pool).await?.ok_or(Error::denied("Sign in to edit your profile."))?;
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
        return Err(Error::bad("Choose a name of 1 to 80 characters."));
    }
    let initials = input.avatar.as_deref() == Some("initials");
    let avatar = if initials {
        Some(String::new())
    } else {
        input.avatar
    };
    if let Some(data) = avatar.as_ref().filter(|s| !s.is_empty()) {
        use base64::{Engine, engine::general_purpose::STANDARD};
        let bytes = data
            .strip_prefix("data:image/jpeg;base64,")
            .and_then(|s| STANDARD.decode(s).ok())
            .ok_or(Error::bad("Invalid picture."))?;
        if bytes.len() > 65_536
            || !bytes.starts_with(&[255, 216, 255])
            || !bytes.ends_with(&[255, 217])
        {
            return Err(Error::bad("Invalid picture size or format."));
        }
        let mut decoder = jpeg_decoder::Decoder::new(bytes.as_slice());
        decoder.set_max_decoding_buffer_size(192 * 192 * 4);
        decoder
            .read_info()
            .map_err(|_| Error::bad("Invalid picture."))?;
        if !decoder
            .info()
            .is_some_and(|i| i.width == 192 && i.height == 192)
        {
            return Err(Error::bad("Expected a 192 by 192 pixel photo."));
        }
        decoder
            .decode()
            .map_err(|_| Error::bad("Invalid picture."))?;
    }
    let mut tx = app.pool.begin().await?;
    lock(&mut tx).await?;
    let result=sqlx::query("UPDATE users SET name=$1,revision=DEFAULT,
        avatar=CASE WHEN $2='' THEN NULL ELSE coalesce($2,avatar) END,
        initials_only=CASE WHEN $2 IS NULL THEN initials_only ELSE $4 END
        WHERE id=$3 AND status<>'disabled' AND EXISTS(SELECT 1 FROM sessions WHERE digest=$5 AND user_id=$3 AND expires>now())")
        .bind(name).bind(avatar).bind(id).bind(initials).bind(session).execute(&mut *tx).await?;
    if result.rows_affected() != 1 {
        return Err(Error::denied("Sign in to edit your profile."));
    }
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    #[ignore = "requires a migrated disposable PostgreSQL database at NEXUS_TEST_DATABASE"]
    async fn transfer_requires_recent_admin_and_exact_pending_identity() -> Result<()> {
        let pool = PgPool::connect(
            &std::env::var("NEXUS_TEST_DATABASE").expect("set NEXUS_TEST_DATABASE"),
        )
        .await?;
        let mut tx = pool.begin().await?;
        lock(&mut tx).await?;
        let admin: i32 = sqlx::query_scalar("SELECT id FROM users WHERE admin")
            .fetch_one(&mut *tx)
            .await?;
        let (id, revision): (i32,i64) = sqlx::query_as(
            "INSERT INTO users(name,status,admission) VALUES ('Applicant','pending','Test') RETURNING id,revision")
            .fetch_one(&mut *tx).await?;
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
        .await?;
        let source = || Pending { id, revision };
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
                Pending {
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
        let complete: bool = sqlx::query_scalar("SELECT NOT EXISTS (SELECT FROM users WHERE id=$1)
           AND NOT EXISTS (SELECT FROM sessions WHERE user_id=$1)
           AND EXISTS (SELECT FROM audit WHERE actor=$2 AND operation='Transferred login to administrator')")
           .bind(id).bind(admin).fetch_one(&mut *tx).await?;
        assert!(complete);
        tx.rollback().await?;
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
        let member:i32=sqlx::query_scalar("INSERT INTO users(name,status,admission) VALUES ('Guest','active','Test') RETURNING id").fetch_one(&mut *tx).await.unwrap();
        for id in [member, admin] {
            sqlx::query("INSERT INTO sessions(user_id,digest) VALUES ($1,$2)")
                .bind(id)
                .bind(id.to_le_bytes().to_vec())
                .execute(&mut *tx)
                .await
                .unwrap();
        }
        let profile = Profile {
            issuer: auth::GOOGLE_ISSUER.into(),
            provider: auth::GOOGLE_PROVIDER.into(),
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
    #[test]
    fn domain_matching() {
        assert_eq!(
            domain_rule(" *.CppAlliance.ORG ", true).as_deref(),
            Some("*.cppalliance.org")
        );
        assert_eq!(
            domain_keys("a.b.cppalliance.org"),
            [
                "a.b.cppalliance.org",
                "*.b.cppalliance.org",
                "*.cppalliance.org"
            ]
        );
        assert_eq!(domain_keys("cppalliance.org"), ["cppalliance.org"]);
        for invalid in [
            "*",
            "*.*.example.org",
            "*example.org",
            "*. example.org",
            "a.*.example.org",
            "*.co.uk",
            "*.github.io",
            "192.0.2.1",
            "*.org",
        ] {
            assert!(domain_rule(invalid, true).is_none(), "{invalid}");
        }
        assert_eq!(
            domain(" CPPAlliance.org ").as_deref(),
            Some("cppalliance.org")
        );
        for s in [
            "*.com",
            "a@b.org",
            "test",
            "test..com",
            "-example.org",
            "x.com.",
        ] {
            assert!(domain(s).is_none())
        }
    }
}
