//! Member profile, directory, avatar, admin settings, policy, and membership-decision handlers.

use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
};
use nexus_accounts::{MeContext, PolicyUpdate, ProfileUpdate};
use nexus_db::db_error;
use serde::Deserialize;
use serde_json::Value;

use crate::AppState;
use crate::cookies::session_digest;
use crate::http_error::ApiResult;

#[derive(Deserialize)]
pub(crate) struct MemberActionBody {
    action: String,
    revision: i64,
}

pub(crate) async fn me(State(app): State<AppState>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let data = nexus_accounts::me(
        &app.pool,
        &sid,
        MeContext {
            site: &app.site,
            local: app.local,
            demo: app.demo,
            has_broker: app.oidc.is_some(),
        },
    )
    .await?;
    Ok(Json(data))
}

pub(crate) async fn profile(
    State(app): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<ProfileUpdate>,
) -> ApiResult<()> {
    let sid = session_digest(&app, &headers);
    nexus_accounts::update_profile(&app.pool, &sid, input).await?;
    Ok(())
}

pub(crate) async fn directory(
    State(app): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    Ok(Json(nexus_accounts::directory(&app.pool, &sid).await?))
}

pub(crate) async fn avatar(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i32>,
) -> ApiResult<Response> {
    let sid = session_digest(&app, &headers);
    let bytes = nexus_accounts::avatar_bytes(&app.pool, &sid, id).await?;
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

pub(crate) async fn settings(
    State(app): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let data = nexus_accounts::settings(
        &app.pool,
        &sid,
        &app.origin,
        app.oidc.is_some(),
        env!("CARGO_PKG_VERSION"),
    )
    .await?;
    Ok(Json(data))
}

pub(crate) async fn policy(
    State(app): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<PolicyUpdate>,
) -> ApiResult<()> {
    let sid = session_digest(&app, &headers);
    nexus_accounts::update_policy(&app.pool, &sid, input).await?;
    Ok(())
}

pub(crate) async fn change(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i32>,
    Json(body): Json<MemberActionBody>,
) -> ApiResult<()> {
    let sid = session_digest(&app, &headers);
    let actor = nexus_db::admin_session(&app.pool, &sid).await?;
    let mut tx = app.pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;

    let outcome =
        nexus_accounts::change_member(&mut tx, actor, id, &body.action, body.revision).await?;
    if outcome.revoke_sent_invitations {
        nexus_invitations::revoke_for_member(&mut tx, id, outcome.revoke_received_invitations)
            .await?;
    }
    if outcome.delete_pending {
        nexus_accounts::finish_pending_delete(&mut tx, outcome.actor_id, id).await?;
    }

    tx.commit().await.map_err(|e| db_error(&e))?;
    Ok(())
}
