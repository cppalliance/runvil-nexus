//! Provider credential configuration and GitHub App manifest registration handlers.

use axum::{
    Json,
    extract::{Path, Query, State},
    http::HeaderMap,
    response::Redirect,
};
use nexus_accounts::{ProviderConfig, ProviderSaveInput};
use serde_json::Value;

use crate::AppState;
use crate::cookies::session_digest;
use crate::handlers::auth::CallbackQuery;
use crate::http_error::ApiResult;

fn config(app: &AppState) -> ProviderConfig<'_> {
    ProviderConfig {
        origin: &app.origin,
        site: &app.site,
        local: app.local,
        has_broker: app.oidc.is_some(),
    }
}

pub(crate) async fn save(
    State(app): State<AppState>,
    Path(provider): Path<String>,
    headers: HeaderMap,
    Json(input): Json<ProviderSaveInput>,
) -> ApiResult<()> {
    let sid = session_digest(&app, &headers);
    nexus_accounts::save_provider(
        &app.pool,
        &app.key,
        &sid,
        config(&app),
        &provider,
        input.credentials,
        input.replace,
    )
    .await?;
    Ok(())
}

pub(crate) async fn manifest(
    State(app): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let data = nexus_accounts::create_github_manifest(&app.pool, &sid, config(&app)).await?;
    Ok(Json(data))
}

pub(crate) async fn finish_manifest(
    State(app): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<CallbackQuery>,
) -> Redirect {
    let sid = session_digest(&app, &headers);
    let result = nexus_accounts::consume_github_manifest(
        &app.pool,
        &app.key,
        &sid,
        config(&app),
        q.code.as_deref(),
        q.state.as_deref(),
    )
    .await;
    Redirect::to(if result.is_ok() {
        "/admin?created=github"
    } else {
        "/admin?error=manifest"
    })
}
