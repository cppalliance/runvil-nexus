//! Workspace home, document drafts, immutable editions, publications, and discussion thread handlers.

use axum::{
    Json,
    extract::{FromRequest, Path, Query, Request, State},
    http::HeaderMap,
    response::{IntoResponse, Response},
};
use nexus_workspace::{DraftInput, PublicationAction, ThreadAction};
use serde::Deserialize;
use serde_json::Value;

use crate::AppState;
use crate::cookies::session_digest;
use crate::http_error::{ApiError, ApiResult};

#[derive(Deserialize)]
pub(crate) struct HistoryQuery {
    before: Option<i32>,
}

#[derive(Deserialize)]
pub(crate) struct ThreadQuery {
    key: i32,
    before: Option<i32>,
}

fn tab_member(headers: &HeaderMap) -> Option<i32> {
    headers
        .get("x-nexus-member")
        .and_then(|s| s.to_str().ok())
        .and_then(|s| s.parse().ok())
}

/// Authorizes before buffering large JSON uploads and preserves the session digest + tab member ID.
pub(crate) struct AuthorizedJson<T> {
    sid: Vec<u8>,
    member: Option<i32>,
    data: T,
}

impl<T: serde::de::DeserializeOwned + Send> FromRequest<AppState> for AuthorizedJson<T> {
    type Rejection = Response;

    async fn from_request(
        req: Request,
        app: &AppState,
    ) -> std::result::Result<Self, Self::Rejection> {
        let sid = session_digest(app, req.headers());
        let member = tab_member(req.headers());
        nexus_db::active_session(&app.pool, &sid)
            .await
            .map_err(|e| ApiError(e).into_response())?;
        let Json(data) = Json::<T>::from_request(req, app)
            .await
            .map_err(IntoResponse::into_response)?;
        Ok(Self { sid, member, data })
    }
}

pub(crate) async fn home(
    State(app): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let data = nexus_workspace::home(&app.pool, &app.live, &sid, tab_member(&headers)).await?;
    Ok(Json(data))
}

pub(crate) async fn open(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i32>,
    Query(q): Query<HistoryQuery>,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let data = nexus_workspace::open(
        &app.pool,
        &app.live,
        &sid,
        tab_member(&headers),
        id,
        q.before,
    )
    .await?;
    Ok(Json(data))
}

pub(crate) async fn read(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i32>,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let data =
        nexus_workspace::read_edition(&app.pool, &app.live, &sid, tab_member(&headers), id).await?;
    Ok(Json(data))
}

pub(crate) async fn save(
    State(app): State<AppState>,
    body: AuthorizedJson<DraftInput>,
) -> ApiResult<Json<Value>> {
    let data =
        nexus_workspace::save(&app.pool, &app.live, &body.sid, body.member, body.data).await?;
    Ok(Json(data))
}

pub(crate) async fn publish(
    State(app): State<AppState>,
    body: AuthorizedJson<PublicationAction>,
) -> ApiResult<Json<Value>> {
    let data =
        nexus_workspace::publish(&app.pool, &app.live, &body.sid, body.member, body.data).await?;
    Ok(Json(data))
}

pub(crate) async fn load_thread(
    State(app): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<ThreadQuery>,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let data = nexus_workspace::load_thread(
        &app.pool,
        &app.live,
        &sid,
        tab_member(&headers),
        q.key,
        q.before,
    )
    .await?;
    Ok(Json(data))
}

pub(crate) async fn update_thread(
    State(app): State<AppState>,
    body: AuthorizedJson<ThreadAction>,
) -> ApiResult<Json<Value>> {
    let data =
        nexus_workspace::update_thread(&app.pool, &app.live, &body.sid, body.member, body.data)
            .await?;
    Ok(Json(data))
}
