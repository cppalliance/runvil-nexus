//! Authentication, operator claim, local-test login, OAuth/OIDC callbacks, and logout handlers.

use axum::{
    Form, Json,
    extract::{Path, Query, State},
    http::{HeaderMap, header},
    response::{AppendHeaders, IntoResponse, Redirect, Response},
};
use nexus_accounts::{LoginAttempt, NewAttempt};
use nexus_core::{Error, ErrorKind, GOOGLE_PROVIDER, PendingRef, Profile, Result};
use nexus_crypto::{hash, secret};
use nexus_db::db_error;
use serde::Deserialize;
use serde_json::json;

use crate::AppState;
use crate::cookies::{attempt_digest, session_digest, set_cookie};
use crate::http_error::ApiResult;

#[derive(Deserialize)]
pub(crate) struct OperatorLink {
    token: String,
}

#[derive(Deserialize)]
pub(crate) struct LocalRegistration {
    invite: Option<String>,
    name: String,
    email: String,
    verified: bool,
}

#[derive(Deserialize)]
pub(crate) struct StartIntent {
    transfer: Option<PendingRef>,
    invite: Option<String>,
    link: bool,
}

#[derive(Deserialize)]
pub(crate) struct CallbackQuery {
    pub(crate) code: Option<String>,
    pub(crate) state: Option<String>,
}

async fn finish_session(
    app: &AppState,
    headers: &HeaderMap,
    mut tx: sqlx::Transaction<'_, sqlx::Postgres>,
    profile: Profile,
    link: Option<Vec<u8>>,
    invitation: Option<Vec<u8>>,
) -> Result<Response> {
    let invite_id = if let Some(digest) = invitation {
        if link.is_some() {
            return Err(Error::denied("Cannot link an invitation."));
        }
        match nexus_invitations::validate(&mut tx, &digest, &profile).await {
            Ok(id) => Some(id),
            Err(err) => {
                // Persist the failed attempt without creating a login.
                if err.kind() == ErrorKind::Forbidden {
                    tx.commit().await.map_err(|e| db_error(&e))?;
                }
                return Err(err);
            }
        }
    } else {
        None
    };

    let operator_only = app.demo && !matches!(profile.issuer.as_str(), "operator" | "local-test");
    let user_id = nexus_accounts::admit(
        &mut tx,
        &profile,
        link.as_deref(),
        invite_id.is_some(),
        operator_only,
    )
    .await?;

    if let Some(id) = invite_id {
        nexus_invitations::mark_accepted(&mut tx, id, user_id).await?;
    }

    let old_sid = session_digest(app, headers);
    let token = nexus_accounts::create_session(&mut tx, &old_sid, user_id).await?;
    tx.commit().await.map_err(|e| db_error(&e))?;

    Ok((
        AppendHeaders([
            (
                header::SET_COOKIE,
                set_cookie(app, "session", &token, 43200),
            ),
            (header::SET_COOKIE, set_cookie(app, "attempt", "", 0)),
        ]),
        Redirect::to(if link.is_some() { "/account" } else { "/" }),
    )
        .into_response())
}

pub(crate) async fn logout(State(app): State<AppState>, headers: HeaderMap) -> ApiResult<Response> {
    let sid = session_digest(&app, &headers);
    let attempt = attempt_digest(&app, &headers);
    nexus_accounts::logout(&app.pool, &sid, &attempt).await?;
    Ok((
        AppendHeaders([
            (header::SET_COOKIE, set_cookie(&app, "session", "", 0)),
            (header::SET_COOKIE, set_cookie(&app, "attempt", "", 0)),
        ]),
        "",
    )
        .into_response())
}

pub(crate) async fn redeem(
    State(app): State<AppState>,
    headers: HeaderMap,
    Json(link): Json<OperatorLink>,
) -> ApiResult<Response> {
    let mut tx = app.pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;
    nexus_accounts::redeem_operator_token(&mut tx, &link.token).await?;
    let profile = Profile {
        issuer: "operator".into(),
        subject: "owner".into(),
        provider: "operator".into(),
        name: "Administrator".into(),
        email: None,
        verified: false,
        picture: None,
    };
    Ok(finish_session(&app, &headers, tx, profile, None, None).await?)
}

pub(crate) async fn local(
    State(app): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<LocalRegistration>,
) -> ApiResult<Response> {
    if !app.demo {
        return Err(Error::denied("Local testing is disabled.").into());
    }
    let email = input.email.trim().to_ascii_lowercase();
    let name = input.name.trim().to_owned();
    if name.is_empty()
        || name.chars().count() > 80
        || email.len() > 254
        || !email.contains('@')
        || email.contains(char::is_whitespace)
    {
        return Err(Error::bad("Enter a name and test email address.").into());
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
    let mut tx = app.pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;
    Ok(finish_session(
        &app,
        &headers,
        tx,
        profile,
        None,
        input.invite.as_deref().map(hash),
    )
    .await?)
}

pub(crate) async fn start(
    State(app): State<AppState>,
    Path(provider): Path<String>,
    headers: HeaderMap,
    Json(intent): Json<StartIntent>,
) -> ApiResult<Response> {
    if !nexus_accounts::claimed(&app.pool).await? {
        return Err(Error::denied("Sign-in unavailable.").into());
    }
    if let Some(value) = &intent.invite {
        nexus_invitations::ensure_open_token(&app.pool, value).await?;
    }
    let (creds, generation) =
        nexus_accounts::read_provider(&app.pool, &app.key, app.oidc.is_some(), &provider).await?;
    if intent.link && intent.invite.is_some() {
        return Err(Error::bad("Sign in separately to accept an invitation.").into());
    }
    let sid = session_digest(&app, &headers);
    if let Some(source) = intent.transfer {
        if !intent.link || app.demo {
            return Err(
                Error::denied("Transfer requires an administrator and a real provider.").into(),
            );
        }
        let admin_id = nexus_db::admin_session(&app.pool, &sid).await?;
        nexus_accounts::verify_transfer_eligibility(&app.pool, admin_id, &provider, source).await?;
    }
    let linked = if intent.link {
        if app.demo {
            nexus_db::admin_session(&app.pool, &sid).await?;
        } else {
            nexus_db::active_session(&app.pool, &sid).await?;
        }
        nexus_accounts::require_recent_session(&app.pool, &sid).await?;
        Some(sid)
    } else {
        None
    };

    let auth_start = if let Some(config) = creds
        .as_ref()
        .filter(|_| matches!(provider.as_str(), "github" | "facebook"))
    {
        let redirect = nexus_oauth::redirect_uri(&app.origin, app.oidc.is_some(), &provider);
        nexus_oauth::authorize_social(&provider, &config.client_id, &redirect, secret(), secret())?
    } else {
        nexus_oauth::start_oidc(
            &app.origin,
            app.oidc.as_ref(),
            &provider,
            creds,
            intent.link,
        )
        .await?
    };

    let browser_token = secret();
    nexus_accounts::create_attempt(
        &app.pool,
        NewAttempt {
            state: &auth_start.state,
            browser_token: &browser_token,
            provider: &provider,
            nonce: &auth_start.nonce,
            verifier: &auth_start.verifier,
            link_session: linked,
            generation,
            invitation: intent.invite.as_deref().map(hash),
            transfer: intent.transfer,
        },
    )
    .await?;

    Ok((
        [(
            header::SET_COOKIE,
            set_cookie(&app, "attempt", &browser_token, 600),
        )],
        Json(json!({ "url": auth_start.url })),
    )
        .into_response())
}

pub(crate) async fn callback(
    State(app): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<CallbackQuery>,
) -> Response {
    complete(app, headers, q, None).await
}

pub(crate) async fn direct_callback(
    State(app): State<AppState>,
    Path(provider): Path<String>,
    headers: HeaderMap,
    Query(q): Query<CallbackQuery>,
) -> Response {
    complete(app, headers, q, Some(provider)).await
}

// Apple's cross-site form_post cannot carry our SameSite=Lax session.
// Return to a top-level GET. Only the subsequent, browser-bound exchange can sign in.
pub(crate) async fn apple_post(Form(q): Form<CallbackQuery>) -> Redirect {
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
    State(app): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<CallbackQuery>,
) -> Response {
    complete(app, headers, q, Some("apple".into())).await
}

async fn complete(
    app: AppState,
    headers: HeaderMap,
    q: CallbackQuery,
    path: Option<String>,
) -> Response {
    match exchange(&app, &headers, q, path).await {
        Ok(res) => res,
        Err(err) => Redirect::to(&format!("/?error={}", err.login_code())).into_response(),
    }
}

async fn exchange(
    app: &AppState,
    headers: &HeaderMap,
    q: CallbackQuery,
    path: Option<String>,
) -> Result<Response> {
    let fail = || Error::denied("Login failed.");
    let state = q.state.ok_or_else(fail)?;
    let attempt =
        nexus_accounts::take_attempt(&app.pool, &state, &attempt_digest(app, headers)).await?;
    let invite = attempt.invitation.clone();
    let result = finish_exchange(app, headers, q.code, path, attempt).await;
    if result.is_err()
        && let Some(digest) = invite
    {
        nexus_invitations::record_oauth_failure(&app.pool, &digest).await?;
    }
    result
}

async fn finish_exchange(
    app: &AppState,
    headers: &HeaderMap,
    code: Option<String>,
    path: Option<String>,
    attempt: LoginAttempt,
) -> Result<Response> {
    let LoginAttempt {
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
    if link
        .as_ref()
        .is_some_and(|l| *l != session_digest(app, headers))
    {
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
    let (creds, generation) =
        nexus_accounts::read_provider(&app.pool, &app.key, app.oidc.is_some(), &provider).await?;
    if generation != version {
        return Err(fail());
    }

    let profile = if let Some(config) = creds
        .as_ref()
        .filter(|_| matches!(provider.as_str(), "github" | "facebook"))
    {
        let recipient = if let Some(digest) = invite.as_deref() {
            nexus_invitations::open_recipient_email(&app.pool, digest).await?
        } else {
            None
        };
        let redirect = nexus_oauth::redirect_uri(&app.origin, app.oidc.is_some(), &provider);
        nexus_oauth::exchange_social(
            &provider,
            config,
            &redirect,
            &code,
            &verifier,
            recipient.as_deref(),
        )
        .await?
    } else {
        nexus_oauth::exchange_oidc(
            &app.origin,
            app.oidc.as_ref(),
            &provider,
            creds,
            code,
            verifier,
            nonce,
        )
        .await?
    };

    let mut tx = app.pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;
    nexus_accounts::check_provider_generation(&mut tx, &profile.provider, version).await?;

    if let Some(id) = transfer_user {
        let source = PendingRef {
            id,
            revision: transfer_revision.ok_or_else(fail)?,
        };
        nexus_accounts::transfer(&mut tx, source, link.as_deref().ok_or_else(fail)?, &profile)
            .await?;
        tx.commit().await.map_err(|e| db_error(&e))?;
        return Ok((
            AppendHeaders([(header::SET_COOKIE, set_cookie(app, "attempt", "", 0))]),
            Redirect::to("/account?transferred=1"),
        )
            .into_response());
    }

    finish_session(app, headers, tx, profile, link, invite).await
}
