//! Only an invitation digest survives the request. A provider must still
//! authenticate the recipient, including when a pending member redeems it.
use crate::{App, Error, Result, auth, providers, users};
use axum::{Json, extract::State, http::HeaderMap};
use lettre::{
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    transport::smtp::authentication::Credentials,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgConnection;
use std::time::Duration;

#[derive(Deserialize, Serialize)]
pub(crate) struct Mail {
    host: String,
    port: u16,
    username: String,
    password: String,
    from: String,
}
fn address(value: &str) -> Result<String> {
    let value = value.trim().to_ascii_lowercase();
    if value.len() > 254
        || !value.is_ascii()
        || value.parse::<lettre::Address>().is_err()
        || !value.contains('.')
        || value.contains(['\r', '\n'])
    {
        return Err(Error::bad("Enter a valid email address."));
    }
    Ok(value)
}
impl Mail {
    fn transport(&self) -> Result<AsyncSmtpTransport<Tokio1Executor>> {
        let invalid = || Error::bad("Check the mail server name, port and credentials.");
        if self.host.parse::<std::net::IpAddr>().is_ok()
            || !self.host.contains('.')
            || !self
                .host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b".-".contains(&b))
            || self.username.is_empty()
            || self.password.is_empty()
        {
            return Err(invalid());
        }
        let builder = match self.port {
            465 => AsyncSmtpTransport::<Tokio1Executor>::relay(&self.host),
            587 => AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&self.host),
            _ => return Err(invalid()),
        }
        .map_err(|_| invalid())?;
        Ok(builder
            .port(self.port)
            .timeout(Some(Duration::from_secs(10)))
            .credentials(Credentials::new(
                self.username.clone(),
                self.password.clone(),
            ))
            .build())
    }
    async fn send_test(&self) -> Result<()> {
        self.deliver(&self.from,"Runvil Nexus sender test",
            "Your Nexus installation submitted this test using the invitation sender. Receiving this message confirms that mail reaches this inbox. Amazon SES sandbox restrictions may still apply to other recipients.".to_owned()).await
    }
    async fn deliver(&self, email: &str, subject: &str, body: String) -> Result<()> {
        let invalid = || Error::bad("The sender or recipient address is invalid.");
        let msg = Message::builder()
            .from(self.from.parse().map_err(|_| invalid())?)
            .to(email.parse().map_err(|_| invalid())?)
            .subject(subject)
            .body(body)
            .map_err(|_| invalid())?;
        let transport = self.transport()?;
        tokio::time::timeout(Duration::from_secs(30), transport.send(msg))
            .await
            .map_err(|_| Error::bad("Mail server timed out. Check the server and port."))?
            .map_err(|e| {
                // Never return raw SMTP replies, which can include account information.
                if e.status().is_some_and(|c|c.to_string()=="535") {
                    return Error::bad("Authentication failed. Check the SMTP credentials or generate a new app password.");
                }
                if self.host.ends_with(".amazonaws.com") && e.is_permanent() {
                    return Error::bad("SES rejected the message. Check sender verification, region, sandbox recipients and sending permission.");
                }
                if e.is_transient() {return Error::bad("The mail service temporarily refused this message. Check sending limits or try later.");}
                Error::bad("SMTP submission failed. Check the sender, recipient, TLS connection and mail service.")
            })?;
        Ok(())
    }
}
pub(crate) async fn test_saved(State(app): State<App>, h: HeaderMap) -> Result<()> {
    auth::admin(&app, &h).await?;
    if app.demo {
        return Err(Error::bad("Local testing cannot send mail."));
    }
    let blob: Option<Vec<u8>> = sqlx::query_scalar("SELECT mail FROM installation")
        .fetch_one(&app.pool)
        .await?;
    let mail: Mail = providers::open(
        &app.key,
        "smtp",
        blob.ok_or(Error::bad("Configure a sender first."))?,
    )?;
    mail.send_test().await
}
pub(crate) async fn configure(
    State(app): State<App>,
    h: HeaderMap,
    Json(input): Json<Option<Mail>>,
) -> Result<()> {
    let actor = auth::admin(&app, &h).await?;
    let blob = if let Some(mut mail) = input {
        if app.demo {
            return Err(Error::bad("Local testing cannot send mail."));
        }
        mail.from = address(&mail.from)?;
        mail.host = mail.host.trim().to_ascii_lowercase();
        mail.username = mail.username.trim().to_owned();
        if mail.host == "smtp.gmail.com" {
            mail.password.retain(|c| !c.is_whitespace());
            if mail.password.len() != 16 {
                return Err(Error::bad("Use a 16-character Google app password."));
            }
        }
        mail.send_test().await?;
        Some(providers::seal(&mail, &app.key, "smtp")?)
    } else {
        None
    };
    let mut tx = app.pool.begin().await?;
    sqlx::query("UPDATE installation SET mail=$1")
        .bind(&blob)
        .execute(&mut *tx)
        .await?;
    users::audit(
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
    tx.commit().await?;
    Ok(())
}

async fn sender(conn: &mut PgConnection, app: &App, h: &HeaderMap) -> Result<(i32, bool)> {
    sqlx::query_as("SELECT u.id,u.admin FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.digest=$1 AND s.expires>now() AND u.status='active' AND (u.admin OR u.operator)")
        .bind(auth::sid(app,h)).fetch_optional(conn).await?.ok_or(Error::denied("Invitation permission required."))
}
pub(crate) async fn list(State(app): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let mut conn = app.pool.acquire().await?;
    let (actor, admin) = sender(&mut conn, &app, &h).await?;
    let rows:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',i.id,'email',i.email,'sender',coalesce(u.name,'Deleted account'),'created',i.created,'expires',i.expires,'status',i.status,'finished',i.finished,'failure',CASE WHEN i.status='failed' AND i.failure IS NULL THEN 'Mail submission interrupted.' ELSE i.failure END)
        FROM invitation_status i LEFT JOIN users u ON u.id=i.sender
        WHERE dismissed IS NULL AND ($1 OR sender=$2) ORDER BY i.id DESC")
        .bind(admin).bind(actor).fetch_all(&mut *conn).await?;
    let blob: Option<Vec<u8>> = sqlx::query_scalar("SELECT mail FROM installation")
        .fetch_one(&mut *conn)
        .await?;
    let sender = if admin {
        blob.as_ref()
            .and_then(|b| providers::open::<Mail>(&app.key, "smtp", b.clone()).ok())
            .map(|m| (m.from, m.host))
    } else {
        None
    };
    Ok(Json(
        json!({"items":rows,"smtp":blob.is_some(),"from":sender.as_ref().map(|s|&s.0),"host":sender.as_ref().map(|s|&s.1)}),
    ))
}
#[derive(Deserialize)]
pub(crate) struct Create {
    email: String,
    manual: bool,
}
pub(crate) async fn create(
    State(app): State<App>,
    h: HeaderMap,
    Json(input): Json<Create>,
) -> Result<Json<Value>> {
    let mut tx = app.pool.begin().await?;
    users::lock(&mut tx).await?;
    let (actor, admin) = sender(&mut tx, &app, &h).await?;
    let email = address(&input.email)?;
    let configured: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM providers WHERE enabled AND (credentials IS NOT NULL OR $1))",
    )
    .bind(app.oidc.is_some())
    .fetch_one(&mut *tx)
    .await?;
    if !app.demo && !configured {
        return Err(Error::bad(
            "Enable a sign-in provider before inviting people.",
        ));
    }
    let blocked:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users WHERE lower(email)=$1 AND verified AND status<>'pending')")
        .bind(&email).fetch_one(&mut *tx).await?;
    if blocked {
        return Err(Error::bad(
            "This address cannot be invited. An administrator can review the directory.",
        ));
    }
    let too_many: bool = sqlx::query_scalar(
        "SELECT count(*)>=50 FROM invitations WHERE sender=$1 AND created>now()-interval '1 hour'",
    )
    .bind(actor)
    .fetch_one(&mut *tx)
    .await?;
    if too_many {
        return Err(Error::bad("Hourly invitation limit reached. Try later."));
    }
    let mail = if input.manual {
        None
    } else {
        if app.demo {
            return Err(Error::bad("Local test mode uses preview links only."));
        }
        let blob: Option<Vec<u8>> = sqlx::query_scalar("SELECT mail FROM installation")
            .fetch_one(&mut *tx)
            .await?;
        Some(providers::open::<Mail>(
            &app.key,
            "smtp",
            blob.ok_or(Error::bad("Connect a mail server first."))?,
        )?)
    };
    // Reissuing replaces this sender's outstanding link, retaining its history.
    sqlx::query("UPDATE invitations SET state='revoked',finished=now() WHERE email=$1 AND (sender=$2 OR $3) AND state IN ('manual','sent','sending') AND expires>now() AND NOT(state='sending' AND created<now()-interval '2 minutes')")
        .bind(&email).bind(actor).bind(admin).execute(&mut *tx).await?;
    let token = auth::secret();
    let id: i32 = sqlx::query_scalar(
        "INSERT INTO invitations(sender,email,digest,state) VALUES($1,$2,$3,$4) RETURNING id",
    )
    .bind(actor)
    .bind(&email)
    .bind(auth::hash(&token))
    .bind(if input.manual { "manual" } else { "sending" })
    .fetch_one(&mut *tx)
    .await?;
    users::audit(
        &mut tx,
        Some(actor),
        "Created invitation",
        &format!("#{id}"),
    )
    .await?;
    tx.commit().await?;
    let url = format!("{}/join#invite={token}", app.origin);
    let body = format!(
        "You’re invited to join {}.\n\nOpen this one-time link within 24 hours and sign in with a provider that verifies {email}.\n\n{url}\n\nIf you weren’t expecting this invitation, ignore this message.",
        app.site
    );
    if let Some(mail) = mail {
        let result = mail
            .deliver(&email, "Invitation to Runvil Nexus", body)
            .await;
        let status = if result.is_ok() { "sent" } else { "failed" };
        let changed=sqlx::query("UPDATE invitations SET state=$2,failure=$3,finished=CASE WHEN $2='failed' THEN now() END WHERE id=$1 AND state='sending' AND created>now()-interval '2 minutes'")
            .bind(id).bind(status).bind(result.err().map(|e|e.message)).execute(&app.pool).await?;
        if changed.rows_affected() == 0 {
            return Err(Error::bad(
                "Invitation changed during delivery. Refresh invitations.",
            ));
        }
        Ok(Json(json!({"id":id,"status":status})))
    } else {
        Ok(Json(
            json!({"id":id,"status":"manual","url":url,"body":body}),
        ))
    }
}

#[derive(Deserialize)]
pub(crate) struct Manage {
    action: String,
    id: Option<i32>,
}
pub(crate) async fn manage(
    State(app): State<App>,
    h: HeaderMap,
    Json(input): Json<Manage>,
) -> Result<()> {
    let mut tx = app.pool.begin().await?;
    users::lock(&mut tx).await?;
    let (actor, admin) = sender(&mut tx, &app, &h).await?;
    let dismiss = match input.action.as_str() {
        "clear" if admin => true,
        "dismiss" if admin && input.id.is_some() => true,
        "revoke" if input.id.is_some() => false,
        _ => return Err(Error::denied("Cannot change these invitations.")),
    };
    let all = input.action == "clear";
    let n=sqlx::query("UPDATE invitations i SET
        state=CASE WHEN v.status IN ('manual','sent','sending') THEN 'revoked' ELSE i.state END,
        finished=CASE WHEN v.status IN ('manual','sent','sending') THEN now() ELSE i.finished END,
        dismissed=CASE WHEN $4 THEN now() ELSE NULL END
        FROM invitation_status v WHERE v.id=i.id AND i.dismissed IS NULL AND (i.sender=$1 OR $2) AND ($5 OR i.id=$3)
        AND ($4 OR v.status IN ('manual','sent','sending'))")
        .bind(actor).bind(admin).bind(input.id).bind(dismiss).bind(all).execute(&mut *tx).await?.rows_affected();
    if n == 0 && !all {
        return Err(Error::bad("Invitation is unavailable or already closed."));
    }
    users::audit(
        &mut tx,
        Some(actor),
        if dismiss {
            "Dismissed invitations"
        } else {
            "Revoked invitation"
        },
        &if all {
            format!("{n} entries")
        } else {
            format!(
                "#{}",
                input.id.expect("single invitation action requires an ID")
            )
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub(crate) async fn validate(
    conn: &mut PgConnection,
    digest: &[u8],
    p: &users::Profile,
) -> Result<i32> {
    let (id,email):(i32,String)=sqlx::query_as("SELECT i.id,i.email FROM invitation_status i JOIN users u ON u.id=i.sender
        WHERE digest=$1 AND i.status IN ('manual','sent') AND dismissed IS NULL AND u.status='active' AND (u.admin OR u.operator)")
        .bind(digest).fetch_optional(&mut *conn).await?.ok_or(Error::EXPIRED)?;
    let failure = if !p.verified
        || !p
            .email
            .as_ref()
            .is_some_and(|s| s.eq_ignore_ascii_case(&email))
    {
        Some(Error::login(
            "mismatch",
            "Provider did not verify the invited address.",
        ))
    } else {
        let conflict:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users u WHERE
          (verified AND lower(email)=$1 AND status='disabled') OR
          (verified AND lower(email)=$1 AND NOT EXISTS(SELECT 1 FROM identities WHERE user_id=u.id AND issuer=$2 AND subject=$3)) OR
          (EXISTS(SELECT 1 FROM identities WHERE user_id=u.id AND issuer=$2 AND subject=$3) AND (status='disabled' OR lower(email) IS DISTINCT FROM $1)))")
          .bind(email).bind(&p.issuer).bind(&p.subject).fetch_one(&mut *conn).await?;
        conflict.then_some(Error::login(
            "conflict",
            "Account needs administrator review.",
        ))
    };
    if let Some(reason) = failure {
        sqlx::query("UPDATE invitations SET failure=$1 WHERE id=$2")
            .bind(reason.message)
            .bind(id)
            .execute(conn)
            .await?;
        return Err(reason);
    }
    Ok(id)
}
