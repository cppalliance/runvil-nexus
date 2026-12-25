mod documents;
mod live;
mod threads;

use crate::{App, Error, Result, auth, users};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequest, FromRequestParts, Request},
    http::{Method, StatusCode, request::Parts},
    routing::{get, post},
};
pub(crate) use live::Presence;
use serde_json::{Value, json};
use sqlx::{Postgres, Transaction};

pub(crate) fn routes() -> Router<App> {
    Router::new()
        .route("/home", get(home))
        .route("/live", get(live::connect))
        .route(
            "/documents",
            post(documents::save).layer(DefaultBodyLimit::max(6 * 1024 * 1024 + 4096)),
        )
        .route("/documents/{id}", get(documents::open))
        .route("/editions/{id}", get(documents::read))
        .route("/publish", post(documents::publish))
        .route("/thread", get(threads::load).post(threads::update))
}

// Bind each request to the account displayed in this tab, even after a cookie change.
struct Workspace {
    me: i32,
    tx: Transaction<'static, Postgres>,
    live: Presence,
}
impl FromRequestParts<App> for Workspace {
    type Rejection = Error;
    async fn from_request_parts(parts: &mut Parts, app: &App) -> Result<Self> {
        let mut tx = app.pool.begin().await?;
        if parts.method == Method::POST {
            // Keep admission changes and message sequence allocation in commit order.
            users::lock(&mut tx).await?;
        }
        let me:i32=sqlx::query_scalar("SELECT user_id FROM sessions JOIN users ON users.id=user_id WHERE digest=$1 AND expires>now() AND status='active'")
        .bind(auth::sid(app,&parts.headers)).fetch_optional(&mut *tx).await?.ok_or(Error::denied("Sign in again."))?;
        if parts
            .headers
            .get("x-nexus-member")
            .and_then(|s| s.to_str().ok())
            .and_then(|s| s.parse().ok())
            != Some(me)
        {
            return Err(Error::denied("Account changed. Reload the page."));
        }
        Ok(Self {
            me,
            tx,
            live: app.live.clone(),
        })
    }
}
// Authorize before buffering large uploads and recheck under the lock after upload.
struct Write<T>(Workspace, T);
impl<T: serde::de::DeserializeOwned + Send> FromRequest<App> for Write<T> {
    type Rejection = axum::response::Response;
    async fn from_request(req: Request, app: &App) -> std::result::Result<Self, Self::Rejection> {
        use axum::response::IntoResponse;
        auth::active(app, req.headers())
            .await
            .map_err(IntoResponse::into_response)?;
        let (mut parts, body) = req.into_parts();
        let Json(data) = Json::<T>::from_request(Request::from_parts(parts.clone(), body), app)
            .await
            .map_err(IntoResponse::into_response)?;
        let workspace = Workspace::from_request_parts(&mut parts, app)
            .await
            .map_err(IntoResponse::into_response)?;
        Ok(Self(workspace, data))
    }
}
const MISSING: Error = Error::new(StatusCode::NOT_FOUND, "Unavailable or no longer shared.");
type Reply = Result<Json<Value>>;
async fn home(mut w: Workspace) -> Reply {
    let data = sqlx::query_scalar::<_, Value>(include_str!("home.sql"))
        .bind(w.me)
        .bind(w.live.online(None))
        .fetch_one(&mut *w.tx)
        .await?;
    Ok(Json(data))
}
impl Workspace {
    async fn finish(self, members: &[i32], value: Value) -> Reply {
        self.tx.commit().await?;
        self.live.refresh(members);
        Ok(Json(value))
    }
    async fn audience(&mut self, id: i32) -> Result<Vec<i32>> {
        let ids = sqlx::query_scalar("SELECT member FROM edition_access WHERE edition=$1")
            .bind(id)
            .fetch_all(&mut *self.tx)
            .await?;
        if !ids.contains(&self.me) {
            return Err(MISSING);
        }
        Ok(ids)
    }
}
