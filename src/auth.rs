use crate::{
    App, Error, Result,
    users::{self, Profile},
};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, header},
    response::{AppendHeaders, IntoResponse, Redirect, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use openidconnect::{
    core::{CoreAuthenticationFlow, CoreClient, CoreProviderMetadata},
    *,
};
use rand::{RngCore, rngs::OsRng};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{env, sync::Arc, time::Duration};

pub(crate) fn secret() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}
pub(crate) fn hash(value: &str) -> Vec<u8> {
    Sha256::digest(value.as_bytes()).to_vec()
}
fn cookie_name(app: &App, name: &str) -> String {
    if app.local {
        format!(
            "nexus_{}_{name}",
            app.origin
                .rsplit(':')
                .next()
                .expect("split always yields one segment")
        )
    } else {
        format!("__Host-nexus_{name}")
    }
}
fn cookie(app: &App, name: &str, value: &str, seconds: u32) -> String {
    let secure = if app.local { "" } else { "; Secure" };
    format!(
        "{}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={seconds}{secure}",
        cookie_name(app, name)
    )
}
fn digest(app: &App, headers: &HeaderMap, name: &str) -> Vec<u8> {
    let key = cookie_name(app, name);
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|item| item.trim().split_once('='))
        .find_map(|(k, v)| (k == key).then(|| hash(v)))
        .unwrap_or_default()
}
pub(crate) fn sid(app: &App, h: &HeaderMap) -> Vec<u8> {
    digest(app, h, "session")
}

pub(crate) async fn active(app: &App, h: &HeaderMap) -> Result<(i32, bool)> {
    sqlx::query_as("SELECT u.id,u.admin FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.digest=$1 AND expires>now() AND u.status='active'")
        .bind(sid(app,h)).fetch_optional(&app.pool).await?.ok_or(Error::denied("An approved account is required."))
}
pub(crate) async fn admin(app: &App, h: &HeaderMap) -> Result<i32> {
    let (id, admin) = active(app, h).await?;
    if !admin {
        return Err(Error::denied("Administrator access required."));
    }
    Ok(id)
}

pub(crate) async fn logout(State(app): State<App>, h: HeaderMap) -> Result<Response> {
    sqlx::query("DELETE FROM sessions WHERE digest=$1")
        .bind(sid(&app, &h))
        .execute(&app.pool)
        .await?;
    sqlx::query("DELETE FROM attempts WHERE browser_hash=$1")
        .bind(digest(&app, &h, "attempt"))
        .execute(&app.pool)
        .await?;
    Ok((
        AppendHeaders([
            (header::SET_COOKIE, cookie(&app, "session", "", 0)),
            (header::SET_COOKIE, cookie(&app, "attempt", "", 0)),
        ]),
        "",
    )
        .into_response())
}

async fn session(
    app: &App,
    h: &HeaderMap,
    mut tx: sqlx::Transaction<'_, sqlx::Postgres>,
    p: Profile,
    link: Option<Vec<u8>>,
    invitation: Option<Vec<u8>>,
) -> Result<Response> {
    let invite = if let Some(digest) = invitation {
        if link.is_some() {
            return Err(Error::denied("Cannot link an invitation."));
        }
        match crate::invitations::validate(&mut tx, &digest, &p).await {
            Ok(id) => Some(id),
            Err(e) => {
                // Persist the failed attempt without creating a login.
                if e.status == axum::http::StatusCode::FORBIDDEN {
                    tx.commit().await?;
                }
                return Err(e);
            }
        }
    } else {
        None
    };
    let user = users::admit(
        &mut tx,
        &p,
        link.as_deref(),
        invite.is_some(),
        app.demo && !matches!(p.issuer.as_str(), "operator" | "local-test"),
    )
    .await?;
    if let Some(id) = invite {
        sqlx::query(
            "UPDATE invitations SET state='accepted',accepted_by=$1,finished=now() WHERE id=$2",
        )
        .bind(user)
        .bind(id)
        .execute(&mut *tx)
        .await?;
        users::audit(
            &mut tx,
            Some(user),
            "Accepted invitation",
            &format!("#{id}"),
        )
        .await?;
    }
    let value = secret();
    sqlx::query("DELETE FROM sessions WHERE digest=$1 OR expires<=now()")
        .bind(sid(app, h))
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO sessions(digest,user_id) VALUES ($1,$2)")
        .bind(hash(&value))
        .bind(user)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok((
        AppendHeaders([
            (header::SET_COOKIE, cookie(app, "session", &value, 43200)),
            (header::SET_COOKIE, cookie(app, "attempt", "", 0)),
        ]),
        Redirect::to(if link.is_some() { "/account" } else { "/" }),
    )
        .into_response())
}

pub(crate) async fn issue(app: &App) -> anyhow::Result<()> {
    let token = secret();
    sqlx::query("INSERT INTO setup_links (login,digest) VALUES ('operator',$1) ON CONFLICT(login) DO UPDATE SET digest=excluded.digest,expires=excluded.expires")
        .bind(hash(&token)).execute(&app.pool).await?;
    println!("{}/#operator={}", app.origin, token);
    Ok(())
}

#[derive(Deserialize)]
pub(crate) struct Link {
    token: String,
}
pub(crate) async fn redeem(
    State(app): State<App>,
    h: HeaderMap,
    Json(link): Json<Link>,
) -> Result<Response> {
    let mut tx = app.pool.begin().await?;
    users::lock(&mut tx).await?;
    let n = sqlx::query(
        "DELETE FROM setup_links WHERE digest=$1 AND expires>now() AND login='operator'",
    )
    .bind(hash(&link.token))
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(Error::denied(
            "This link expired or was used. Generate a new administrator link.",
        ));
    }
    let profile = Profile {
        issuer: "operator".into(),
        subject: "owner".into(),
        provider: "operator".into(),
        name: "Administrator".into(),
        email: None,
        verified: false,
        picture: None,
    };
    session(&app, &h, tx, profile, None, None).await
}

#[derive(Deserialize)]
pub(crate) struct LocalRegistration {
    invite: Option<String>,
    name: String,
    email: String,
    verified: bool,
}
// A disposable test issuer. Never enabled alongside real credentials.
pub(crate) async fn local(
    State(app): State<App>,
    h: HeaderMap,
    Json(input): Json<LocalRegistration>,
) -> Result<Response> {
    if !app.demo {
        return Err(Error::denied("Local testing is disabled."));
    }
    let email = input.email.trim().to_ascii_lowercase();
    let name = input.name.trim().to_owned();
    if name.is_empty()
        || name.chars().count() > 80
        || email.len() > 254
        || !email.contains('@')
        || email.contains(char::is_whitespace)
    {
        return Err(Error::bad("Enter a name and test email address."));
    }
    let profile = Profile {
        issuer: "local-test".into(),
        subject: email.clone(),
        provider: "local".into(),
        name,
        email: Some(email),
        verified: input.verified,
        picture: None,
    };
    let mut tx = app.pool.begin().await?;
    users::lock(&mut tx).await?;
    session(
        &app,
        &h,
        tx,
        profile,
        None,
        input.invite.as_deref().map(hash),
    )
    .await
}

pub(crate) const GOOGLE_ISSUER: &str = "https://accounts.google.com";
pub(crate) const GOOGLE_PROVIDER: &str = "google-oauth2";

pub(crate) fn redirect(app: &App, provider: &str) -> String {
    if app.oidc.is_some() || provider == GOOGLE_PROVIDER {
        format!("{}/auth/callback", app.origin)
    } else {
        format!("{}/auth/callback/{provider}", app.origin)
    }
}

pub(crate) fn http() -> Result<reqwest::Client> {
    reqwest::ClientBuilder::new()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Runvil-Nexus")
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| Error::bad("Unable to initialize HTTPS."))
}

pub(crate) struct Broker {
    issuer: IssuerUrl,
    client: ClientId,
    secret: ClientSecret,
    redirect: RedirectUrl,
    http: reqwest::Client,
}
impl Broker {
    pub(crate) fn load(origin: &str, demo: bool) -> anyhow::Result<Option<Self>> {
        let get = |key: &str| env::var(key).unwrap_or_default();
        let (issuer, client, key) = (
            get("OIDC_ISSUER"),
            get("OIDC_CLIENT_ID"),
            get("OIDC_CLIENT_SECRET"),
        );
        let unset = issuer.is_empty() && client.is_empty() && key.is_empty();
        anyhow::ensure!(
            !demo || unset,
            "Turn off local testing before configuring a registration broker"
        );
        if unset {
            return Ok(None);
        }
        anyhow::ensure!(
            issuer.starts_with("https://")
                && issuer.ends_with('/')
                && !client.is_empty()
                && !key.is_empty(),
            "Set the HTTPS broker issuer, client and secret together"
        );
        Ok(Some(Self {
            issuer: IssuerUrl::new(issuer)?,
            client: ClientId::new(client),
            secret: ClientSecret::new(key),
            redirect: RedirectUrl::new(format!("{origin}/auth/callback"))?,
            http: http().map_err(|_| anyhow::anyhow!("TLS initialization failed"))?,
        }))
    }
    async fn metadata(&self) -> Result<CoreProviderMetadata> {
        CoreProviderMetadata::discover_async(self.issuer.clone(), &self.http)
            .await
            .map_err(|_| Error::bad("Could not reach the configured sign-in service."))
    }
}

fn resolve(
    app: &App,
    provider: &str,
    creds: Option<crate::providers::Credentials>,
) -> Result<Arc<Broker>> {
    if let Some(broker) = &app.oidc {
        return Ok(broker.clone());
    }
    let bad = || Error::bad("Invalid provider configuration.");
    let creds = creds.ok_or_else(bad)?;
    let issuer = match provider {
        GOOGLE_PROVIDER => GOOGLE_ISSUER,
        "windowslive" => {
            "https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0"
        }
        "apple" => "https://appleid.apple.com",
        _ => return Err(bad()),
    };
    Ok(Arc::new(Broker {
        issuer: IssuerUrl::new(issuer.to_string()).map_err(|_| bad())?,
        secret: ClientSecret::new(creds.secret(provider)?),
        client: ClientId::new(creds.client_id),
        redirect: RedirectUrl::new(redirect(app, provider)).map_err(|_| bad())?,
        http: http()?,
    }))
}
#[derive(Deserialize)]
pub(crate) struct Intent {
    transfer: Option<users::Pending>,
    invite: Option<String>,
    link: bool,
}
pub(crate) async fn start(
    State(app): State<App>,
    Path(provider): Path<String>,
    h: HeaderMap,
    Json(intent): Json<Intent>,
) -> Result<Response> {
    if !users::claimed(&app.pool).await? {
        return Err(Error::denied("Sign-in unavailable."));
    }
    if let Some(value) = &intent.invite {
        let valid:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM invitation_status WHERE digest=$1 AND dismissed IS NULL AND status IN ('manual','sent'))").bind(hash(value)).fetch_one(&app.pool).await?;
        if !valid {
            return Err(Error::EXPIRED);
        }
    }
    let (creds, generation) = crate::providers::read(&app, &provider).await?;
    let direct = app.oidc.is_none();
    if intent.link && intent.invite.is_some() {
        return Err(Error::bad("Sign in separately to accept an invitation."));
    }
    if let Some(source) = &intent.transfer {
        if !intent.link || app.demo {
            return Err(Error::denied(
                "Transfer requires an administrator and a real provider.",
            ));
        }
        let admin = admin(&app, &h).await?;
        let eligible: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT FROM users u JOIN identities i ON i.user_id=u.id
             WHERE u.id=$1 AND u.revision=$2 AND u.status='pending' AND NOT u.admin
             AND i.provider=$3 AND NOT EXISTS (SELECT FROM identities WHERE user_id=$4 AND provider=$3))")
            .bind(source.id).bind(source.revision).bind(&provider).bind(admin)
            .fetch_one(&app.pool).await?;
        if !eligible {
            return Err(Error::bad(
                "Request changed or provider already connected. Refresh People.",
            ));
        }
    }
    let linked = if intent.link {
        if app.demo {
            admin(&app, &h).await?;
        } else {
            active(&app, &h).await?;
        }
        let digest = sid(&app, &h);
        let recent:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sessions WHERE digest=$1 AND created>now()-interval '10 minutes')").bind(&digest).fetch_one(&app.pool).await?;
        if !recent {
            return Err(Error::denied("Sign in again before linking a provider."));
        }
        Some(digest)
    } else {
        None
    };
    let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
    let (url, state, nonce) = if let Some(config) = creds
        .as_ref()
        .filter(|_| matches!(provider.as_str(), "github" | "facebook"))
    {
        let state = secret();
        let url = crate::social::authorize(
            &provider,
            &config.client_id,
            &redirect(&app, &provider),
            &state,
            challenge.as_str(),
        );
        (url, state, secret())
    } else {
        let broker = resolve(&app, &provider, creds)?;
        let client = CoreClient::from_provider_metadata(
            broker.metadata().await?,
            broker.client.clone(),
            Some(broker.secret.clone()),
        )
        .set_redirect_uri(broker.redirect.clone());

        let mut request = client
            .authorize_url(
                CoreAuthenticationFlow::AuthorizationCode,
                CsrfToken::new_random,
                Nonce::new_random,
            )
            .add_scope(Scope::new("email".into()));
        if direct && provider == "apple" {
            request = request.add_extra_param("response_mode", "form_post");
        } else {
            request = request
                .set_pkce_challenge(challenge)
                .add_scope(Scope::new("profile".into()));
            if direct {
                request = request.add_extra_param("prompt", "select_account");
            } else {
                request = request.add_extra_param("connection", provider.clone());
                if intent.link {
                    request = request.add_extra_param("prompt", "login");
                }
            }
        }
        let (url, state, nonce) = request.url();
        (
            url.to_string(),
            state.secret().clone(),
            nonce.secret().clone(),
        )
    };
    let browser = secret();
    sqlx::query("DELETE FROM attempts WHERE expires<=now()")
        .execute(&app.pool)
        .await?;
    sqlx::query("INSERT INTO attempts(state_hash,browser_hash,provider,nonce,verifier,link_session,generation,invitation,transfer_user,transfer_revision) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)")
        .bind(hash(&state)).bind(hash(&browser)).bind(provider).bind(nonce).bind(verifier.secret()).bind(linked).bind(generation).bind(intent.invite.as_deref().map(hash))
        .bind(intent.transfer.as_ref().map(|s| s.id))
        .bind(intent.transfer.as_ref().map(|s| s.revision)).execute(&app.pool).await?;
    Ok((
        [(header::SET_COOKIE, cookie(&app, "attempt", &browser, 600))],
        Json(json!({"url":url.to_string()})),
    )
        .into_response())
}

#[derive(Deserialize)]
pub(crate) struct Callback {
    pub(crate) code: Option<String>,
    pub(crate) state: Option<String>,
}
pub(crate) async fn callback(
    State(app): State<App>,
    h: HeaderMap,
    Query(q): Query<Callback>,
) -> Response {
    complete(app, h, q, None).await
}

pub(crate) async fn direct_callback(
    State(app): State<App>,
    Path(provider): Path<String>,
    h: HeaderMap,
    Query(q): Query<Callback>,
) -> Response {
    complete(app, h, q, Some(provider)).await
}

// Apple's cross-site form_post cannot carry our SameSite=Lax session.
// Return to a top-level GET. Only the subsequent, browser-bound exchange can sign in.
pub(crate) async fn apple_post(axum::Form(q): axum::Form<Callback>) -> Redirect {
    let mut query = url::form_urlencoded::Serializer::new(String::new());
    if let Some(state) = q.state {
        query.append_pair("state", &state);
    }
    if let Some(code) = q.code {
        query.append_pair("code", &code);
    }
    Redirect::to(&format!("/auth/callback/apple?{}", query.finish()))
}
pub(crate) async fn apple_callback(
    State(app): State<App>,
    h: HeaderMap,
    Query(q): Query<Callback>,
) -> Response {
    complete(app, h, q, Some("apple".into())).await
}

async fn complete(app: App, h: HeaderMap, q: Callback, path: Option<String>) -> Response {
    match exchange(&app, &h, q, path).await {
        Ok(r) => r,
        Err(e) => {
            let msg = e.login_code;
            Redirect::to(&format!("/?error={msg}")).into_response()
        }
    }
}

async fn exchange(app: &App, h: &HeaderMap, q: Callback, path: Option<String>) -> Result<Response> {
    let fail = || Error::denied("Login failed.");

    let attempt: Attempt = sqlx::query_as(
        "DELETE FROM attempts WHERE state_hash=$1 AND browser_hash=$2 AND expires>now()
         RETURNING provider,nonce,verifier,link_session,generation,invitation,transfer_user,transfer_revision",
    )
    .bind(hash(&q.state.ok_or_else(fail)?))
    .bind(digest(app, h, "attempt"))
    .fetch_optional(&app.pool)
    .await?
    .ok_or_else(fail)?;
    let invite = attempt.invitation.clone();
    let result = finish_exchange(app, h, q.code, path, attempt).await;
    if result.is_err()
        && let Some(digest) = invite
    {
        sqlx::query("UPDATE invitations SET failure='Provider sign-in was canceled or failed.' WHERE digest=$1 AND failure IS NULL AND state IN ('sent','manual') AND expires>now()")
            .bind(digest).execute(&app.pool).await?;
    }
    result
}

#[derive(sqlx::FromRow)]
struct Attempt {
    provider: String,
    nonce: String,
    verifier: String,
    link_session: Option<Vec<u8>>,
    generation: i64,
    invitation: Option<Vec<u8>>,
    transfer_user: Option<i32>,
    transfer_revision: Option<i64>,
}
async fn finish_exchange(
    app: &App,
    h: &HeaderMap,
    code: Option<String>,
    path: Option<String>,
    attempt: Attempt,
) -> Result<Response> {
    let Attempt {
        provider,
        nonce,
        verifier,
        link_session: link,
        generation: version,
        invitation: invite,
        transfer_user,
        transfer_revision,
    } = attempt;
    let fail = || Error::denied("Login failed.");
    let code = code.ok_or_else(fail)?;
    if link.as_ref().is_some_and(|l| *l != sid(app, h)) {
        return Err(fail());
    }

    let expected = if app.oidc.is_some() || provider == GOOGLE_PROVIDER {
        None
    } else {
        Some(provider.as_str())
    };
    if path.as_deref() != expected {
        return Err(fail());
    }
    let (creds, generation) = crate::providers::read(app, &provider).await?;
    if generation != version {
        return Err(fail());
    }
    let direct = app.oidc.is_none();
    let p = if let Some(config) = creds
        .as_ref()
        .filter(|_| matches!(provider.as_str(), "github" | "facebook"))
    {
        let recipient = if let Some(digest) = invite.as_deref() {
            sqlx::query_scalar::<_,String>("SELECT email FROM invitation_status WHERE digest=$1 AND status IN ('sent','manual') AND dismissed IS NULL").bind(digest).fetch_optional(&app.pool).await?
        } else {
            None
        };
        crate::social::exchange(
            &provider,
            config,
            &redirect(app, &provider),
            &code,
            &verifier,
            recipient.as_deref(),
        )
        .await?
    } else {
        let broker = resolve(app, &provider, creds)?;
        let client = CoreClient::from_provider_metadata(
            broker.metadata().await?,
            broker.client.clone(),
            Some(broker.secret.clone()),
        )
        .set_redirect_uri(broker.redirect.clone())
        .set_auth_type(AuthType::RequestBody);
        let exchange = client
            .exchange_code(AuthorizationCode::new(code))
            .map_err(|_| fail())?;
        let exchange = if direct && provider == "apple" {
            exchange
        } else {
            exchange.set_pkce_verifier(PkceCodeVerifier::new(verifier))
        };
        let token = exchange
            .request_async(&broker.http)
            .await
            .map_err(|_| fail())?;
        let jwt = token.id_token().ok_or_else(fail)?;
        let claims = jwt
            .claims(&client.id_token_verifier(), &Nonce::new(nonce))
            .map_err(|_| fail())?;
        let subject = claims.subject().as_str().to_owned();
        if subject.is_empty() || (!direct && !subject.starts_with(&format!("{provider}|"))) {
            return Err(fail());
        }
        let email = claims.email().map(|e| e.as_str().to_owned());
        let name = claims
            .name()
            .and_then(|n| n.get(None))
            .map(|n| n.as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Nexus member")
            .chars()
            .take(80)
            .collect();
        let mut picture = claims
            .picture()
            .and_then(|v| v.get(None))
            .map(|v| v.as_str().to_owned())
            .filter(|v| v.starts_with("https://") && v.len() < 2048);
        if direct && provider == GOOGLE_PROVIDER {
            if picture.is_none() {
                let info: std::result::Result<core::CoreUserInfoClaims, _> = client
                    .user_info(token.access_token().clone(), Some(claims.subject().clone()))
                    .map_err(|_| fail())?
                    .request_async(&broker.http)
                    .await;
                picture = info.ok().and_then(|profile| {
                    profile.picture()?.get(None).map(|p| p.as_str().to_owned())
                });
            }
            picture = picture.filter(|s| google_photo(s));
        }
        Profile {
            issuer: broker.issuer.as_str().to_owned(),
            subject,
            provider,
            name,
            email: email.clone(),
            verified: email.is_some() && claims.email_verified() == Some(true),
            picture,
        }
    };
    let mut tx = app.pool.begin().await?;
    users::lock(&mut tx).await?;
    let allowed: bool =
        sqlx::query_scalar("SELECT enabled AND generation=$2 FROM providers WHERE name=$1")
            .bind(&p.provider)
            .bind(version)
            .fetch_one(&mut *tx)
            .await?;
    if !allowed {
        return Err(fail());
    }
    if let Some(id) = transfer_user {
        let source = users::Pending {
            id,
            revision: transfer_revision.ok_or_else(fail)?,
        };
        users::transfer(&mut tx, source, link.as_deref().ok_or_else(fail)?, &p).await?;
        tx.commit().await?;
        return Ok((
            AppendHeaders([(header::SET_COOKIE, cookie(app, "attempt", "", 0))]),
            Redirect::to("/account?transferred=1"),
        )
            .into_response());
    }
    session(app, h, tx, p, link, invite).await
}

fn google_photo(value: &str) -> bool {
    value.len() < 2048
        && url::Url::parse(value).is_ok_and(|url| {
            url.scheme() == "https"
                && url.port().is_none()
                && url.username().is_empty()
                && url.password().is_none()
                && url
                    .host_str()
                    .is_some_and(|host| host.ends_with(".googleusercontent.com"))
        })
}
