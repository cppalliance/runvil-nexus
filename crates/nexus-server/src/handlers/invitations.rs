//! Invitation listing, issuance, revocation/dismissal, and SMTP sender setup handlers.

use axum::{Json, extract::State, http::HeaderMap};
use nexus_core::MailConfig;
use nexus_invitations::{CreateInvite, InviteContext, ManageInvite};
use serde_json::Value;

use crate::AppState;
use crate::cookies::session_digest;
use crate::http_error::ApiResult;

pub(crate) async fn list(
    State(app): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    Ok(Json(
        nexus_invitations::list(&app.pool, &app.key, &sid).await?,
    ))
}

pub(crate) async fn create(
    State(app): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateInvite>,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let data = nexus_invitations::create(
        &app.pool,
        &app.key,
        &sid,
        InviteContext {
            origin: &app.origin,
            site: &app.site,
            demo: app.demo,
            has_broker: app.oidc.is_some(),
        },
        input,
    )
    .await?;
    Ok(Json(data))
}

pub(crate) async fn manage(
    State(app): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<ManageInvite>,
) -> ApiResult<()> {
    let sid = session_digest(&app, &headers);
    nexus_invitations::manage(&app.pool, &sid, input).await?;
    Ok(())
}

pub(crate) async fn configure(
    State(app): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<Option<MailConfig>>,
) -> ApiResult<()> {
    let sid = session_digest(&app, &headers);
    nexus_invitations::configure_mail(&app.pool, &app.key, &sid, app.demo, input).await?;
    Ok(())
}

pub(crate) async fn test_saved(State(app): State<AppState>, headers: HeaderMap) -> ApiResult<()> {
    let sid = session_digest(&app, &headers);
    nexus_invitations::test_saved_mail(&app.pool, &app.key, &sid, app.demo).await?;
    Ok(())
}
