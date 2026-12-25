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
use std::{env, time::Duration};

fn secret() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}
fn hash(value: &str) -> Vec<u8> {
    Sha256::digest(value.as_bytes()).to_vec()
}
fn cookie_name(app: &App, name: &str) -> String {
    if app.local {
        format!("nexus_{}_{name}", app.origin.rsplit(':').next().unwrap())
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
pub fn sid(app: &App, h: &HeaderMap) -> Vec<u8> {
    digest(app, h, "session")
}

pub async fn active(app: &App, h: &HeaderMap) -> Result<(i32, bool)> {
    sqlx::query_as("SELECT u.id,u.admin FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.digest=$1 AND expires>now() AND u.status='active'")
        .bind(sid(app,h)).fetch_optional(&app.pool).await?.ok_or(Error::denied("An approved account is required."))
}
pub async fn admin(app: &App, h: &HeaderMap) -> Result<i32> {
    let (id, admin) = active(app, h).await?;
    if !admin {
        return Err(Error::denied("Administrator access required."));
    }
    Ok(id)
}

pub async fn logout(State(app): State<App>, h: HeaderMap) -> Result<Response> {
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
) -> Result<Response> {
    let user = users::admit(&mut tx, &p, link.as_deref()).await?;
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
        Redirect::to("/"),
    )
        .into_response())
}

pub async fn issue(app: &App) -> anyhow::Result<()> {
    let token = secret();
    sqlx::query("INSERT INTO setup_links (login,digest) VALUES ('operator',$1) ON CONFLICT(login) DO UPDATE SET digest=excluded.digest,expires=excluded.expires")
        .bind(hash(&token)).execute(&app.pool).await?;
    println!("{}/#operator={}", app.origin, token);
    Ok(())
}

#[derive(Deserialize)]
pub struct Link {
    token: String,
}
pub async fn redeem(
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
    session(&app, &h, tx, profile, None).await
}

#[derive(Deserialize)]
pub struct LocalRegistration {
    name: String,
    email: String,
    verified: bool,
}
// A disposable test issuer. Never enabled alongside real credentials.
pub async fn local(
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
    session(&app, &h, tx, profile, None).await
}

pub struct Broker {
    issuer: IssuerUrl,
    client: ClientId,
    secret: ClientSecret,
    redirect: RedirectUrl,
    http: reqwest::Client,
}
impl Broker {
    pub fn load(origin: &str) -> anyhow::Result<Option<Self>> {
        let get = |key: &str| env::var(key).unwrap_or_default();
        let (issuer, client, key) = (
            get("OIDC_ISSUER"),
            get("OIDC_CLIENT_ID"),
            get("OIDC_CLIENT_SECRET"),
        );
        if issuer.is_empty() && client.is_empty() && key.is_empty() {
            return Ok(None);
        }
        anyhow::ensure!(
            issuer.starts_with("https://")
                && issuer.ends_with('/')
                && !client.is_empty()
                && !key.is_empty(),
            "Set the HTTPS issuer (including trailing slash), client ID and secret together"
        );
        Ok(Some(Self {
            issuer: IssuerUrl::new(issuer)?,
            client: ClientId::new(client),
            secret: ClientSecret::new(key),
            redirect: RedirectUrl::new(format!("{origin}/auth/callback"))?,
            http: reqwest::ClientBuilder::new()
                .https_only(true)
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(12))
                .build()?,
        }))
    }
    async fn metadata(&self) -> Result<CoreProviderMetadata> {
        CoreProviderMetadata::discover_async(self.issuer.clone(), &self.http)
            .await
            .map_err(|_| Error::bad("Could not reach the configured sign-in service."))
    }
}

async fn enabled(app: &App, provider: &str) -> Result<bool> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM providers WHERE name=$1 AND enabled)")
            .bind(provider)
            .fetch_one(&app.pool)
            .await?,
    )
}

#[derive(Deserialize)]
pub struct Intent {
    link: bool,
}
pub async fn start(
    State(app): State<App>,
    Path(provider): Path<String>,
    h: HeaderMap,
    Json(intent): Json<Intent>,
) -> Result<Response> {
    let broker = app
        .oidc
        .as_ref()
        .ok_or(Error::bad("External sign-in is not configured."))?;
    if !users::claimed(&app.pool).await? || !enabled(&app, &provider).await? {
        return Err(Error::denied("Sign-in unavailable."));
    }
    let linked = if intent.link {
        active(&app, &h).await?;
        let digest = sid(&app, &h);
        let recent:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sessions WHERE digest=$1 AND created>now()-interval '10 minutes')").bind(&digest).fetch_one(&app.pool).await?;
        if !recent {
            return Err(Error::denied("Sign in again before linking a provider."));
        }
        Some(digest)
    } else {
        None
    };
    let client = CoreClient::from_provider_metadata(
        broker.metadata().await?,
        broker.client.clone(),
        Some(broker.secret.clone()),
    )
    .set_redirect_uri(broker.redirect.clone());
    let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
    let mut request = client
        .authorize_url(
            CoreAuthenticationFlow::AuthorizationCode,
            CsrfToken::new_random,
            Nonce::new_random,
        )
        .set_pkce_challenge(challenge)
        .add_scope(Scope::new("profile".into()))
        .add_scope(Scope::new("email".into()))
        .add_extra_param("connection", provider.clone());
    if intent.link {
        request = request.add_extra_param("prompt", "login");
    }
    let (url, state, nonce) = request.url();
    let browser = secret();
    sqlx::query("DELETE FROM attempts WHERE expires<=now()")
        .execute(&app.pool)
        .await?;
    sqlx::query("INSERT INTO attempts(state_hash,browser_hash,provider,nonce,verifier,link_session) VALUES ($1,$2,$3,$4,$5,$6)")
        .bind(hash(state.secret())).bind(hash(&browser)).bind(provider).bind(nonce.secret()).bind(verifier.secret()).bind(linked).execute(&app.pool).await?;
    Ok((
        [(header::SET_COOKIE, cookie(&app, "attempt", &browser, 600))],
        Json(json!({"url":url.to_string()})),
    )
        .into_response())
}

#[derive(Deserialize)]
pub struct Callback {
    code: Option<String>,
    state: Option<String>,
}
pub async fn callback(State(app): State<App>, h: HeaderMap, Query(q): Query<Callback>) -> Response {
    match exchange(&app, &h, q).await {
        Ok(r) => r,
        Err(e) => {
            let msg = if e.1 == "This account has been decommissioned." {
                "disabled"
            } else if e.1.starts_with("That ") {
                "linked"
            } else {
                "login"
            };
            Redirect::to(&format!("/?error={msg}")).into_response()
        }
    }
}

async fn exchange(app: &App, h: &HeaderMap, q: Callback) -> Result<Response> {
    let fail = || Error::denied("Login failed.");
    let broker = app.oidc.as_ref().ok_or_else(fail)?;
    let (provider,nonce,verifier,link):(String,String,String,Option<Vec<u8>>)=sqlx::query_as(
        "DELETE FROM attempts WHERE state_hash=$1 AND browser_hash=$2 AND expires>now() RETURNING provider,nonce,verifier,link_session")
        .bind(hash(&q.state.ok_or_else(fail)?)).bind(digest(app,h,"attempt")).fetch_optional(&app.pool).await?.ok_or_else(fail)?;
    let code = q.code.ok_or_else(fail)?;
    if link.as_ref().is_some_and(|l| *l != sid(app, h)) {
        return Err(fail());
    }
    let client = CoreClient::from_provider_metadata(
        broker.metadata().await?,
        broker.client.clone(),
        Some(broker.secret.clone()),
    )
    .set_redirect_uri(broker.redirect.clone())
    .set_auth_type(AuthType::RequestBody);
    let token = client
        .exchange_code(AuthorizationCode::new(code))
        .map_err(|_| fail())?
        .set_pkce_verifier(PkceCodeVerifier::new(verifier))
        .request_async(&broker.http)
        .await
        .map_err(|_| fail())?;
    let jwt = token.id_token().ok_or_else(fail)?;
    let claims = jwt
        .claims(&client.id_token_verifier(), &Nonce::new(nonce))
        .map_err(|_| fail())?;
    let subject = claims.subject().as_str().to_owned();
    // Auth0 subjects carry the actual strategy. Never trust a button's name alone.
    if !subject.starts_with(&format!("{provider}|")) {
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
    let picture = claims
        .picture()
        .and_then(|v| v.get(None))
        .map(|v| v.as_str().to_owned())
        .filter(|v| v.starts_with("https://") && v.len() < 2048);
    let p = Profile {
        issuer: broker.issuer.as_str().to_owned(),
        subject,
        provider,
        name,
        email,
        verified: claims.email_verified() == Some(true),
        picture,
    };
    let mut tx = app.pool.begin().await?;
    users::lock(&mut tx).await?;
    let allowed: bool = sqlx::query_scalar("SELECT enabled FROM providers WHERE name=$1")
        .bind(&p.provider)
        .fetch_one(&mut *tx)
        .await?;
    if !allowed {
        return Err(fail());
    }
    session(app, h, tx, p, link).await
}
