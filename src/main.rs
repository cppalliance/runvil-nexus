mod auth;
mod invitations;
mod providers;
mod social;
mod users;
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Request, State},
    http::{HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use serde_json::json;
use sqlx::{PgPool, postgres::PgPoolOptions};
use std::{env, sync::Arc, time::Duration};

#[derive(Clone)]
struct App {
    pool: PgPool,
    site: String,
    origin: String,
    local: bool,
    demo: bool,
    oidc: Option<Arc<auth::Broker>>,
    key: Arc<ring::aead::LessSafeKey>,
}

type Result<T> = std::result::Result<T, Error>;
#[derive(Debug)]
struct Error(StatusCode, &'static str);
impl Error {
    fn bad(msg: &'static str) -> Self {
        Self(StatusCode::BAD_REQUEST, msg)
    }
    fn denied(msg: &'static str) -> Self {
        Self(StatusCode::FORBIDDEN, msg)
    }
}
impl From<sqlx::Error> for Error {
    fn from(err: sqlx::Error) -> Self {
        eprintln!(
            "Database operation failed: {:?}",
            std::mem::discriminant(&err)
        );
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Database operation failed. Please retry.",
        )
    }
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error":self.1}))).into_response()
    }
}

async fn guard(State(app): State<App>, req: Request, next: Next) -> Response {
    let host = req
        .headers()
        .get(header::HOST)
        .and_then(|x| x.to_str().ok())
        .unwrap_or("");
    let expected = app.origin.split_once("://").unwrap().1;
    if !host.eq_ignore_ascii_case(expected) && req.uri().path() != "/health" {
        return Error::bad("Unexpected host.").into_response();
    }
    if req.method() == Method::POST
        && req.uri().path() != "/auth/callback/apple"
        && (req
            .headers()
            .get(header::ORIGIN)
            .and_then(|x| x.to_str().ok())
            != Some(&app.origin)
            || !req.headers().contains_key("x-nexus-request"))
    {
        return Error::denied("Request origin rejected.").into_response();
    }
    let mut res = next.run(req).await;
    let headers = res.headers_mut();
    headers
        .entry(header::CACHE_CONTROL)
        .or_insert(HeaderValue::from_static("no-store"));
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    headers.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    headers.insert("content-security-policy",HeaderValue::from_static("default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self' https://github.com; img-src 'self' data: https://avatars.githubusercontent.com https://*.googleusercontent.com https://*.fbcdn.net https://*.fbsbx.com https://*.gravatar.com https://*.auth0.com https://*.live.com"));
    res
}
async fn health(State(app): State<App>) -> Result<&'static str> {
    sqlx::query("SELECT 1").execute(&app.pool).await?;
    Ok("ok")
}
async fn index() -> Html<&'static str> {
    Html(include_str!("../web/src/index.html"))
}
// Generated from the design Markdown and local assets. No runtime file access.
include!(concat!(env!("CARGO_MANIFEST_DIR"), "/web/dist/docs.rs"));

async fn docs(uri: axum::http::Uri) -> Response {
    let path = uri.path().strip_prefix("/docs/").unwrap_or("");
    if let Some((mime, bytes)) = doc_asset(path) {
        let mut response = ([(header::CONTENT_TYPE, mime)], bytes).into_response();
        if path.starts_with("static/") {
            response.headers_mut().insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=31536000, immutable"),
            );
        }
        response
    } else if doc_asset(&format!("{path}/")).is_some() {
        axum::response::Redirect::permanent(&format!("/docs/{path}/")).into_response()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}
fn routes(app: App) -> Router {
    Router::new()
        .route("/", get(index))
        .route(
            "/docs",
            get(|| async { axum::response::Redirect::permanent("/docs/") }),
        )
        .route("/docs/", get(docs))
        .route("/docs/{*path}", get(docs))
        .route("/join", get(index))
        .route("/people", get(index))
        .route("/account", get(index))
        .route("/admin", get(index))
        .route("/invitations", get(index))
        .route(
            "/hero.jpg",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "image/jpeg")],
                    include_bytes!("../web/hero.jpg").as_slice(),
                )
            }),
        )
        .route(
            "/app.css",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/css")],
                    include_str!("../web/dist/app.css"),
                )
            }),
        )
        .route(
            "/app.js",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/javascript")],
                    include_str!("../web/dist/app.js"),
                )
            }),
        )
        .route("/health", get(health))
        .route("/api/v1/me", get(users::me).post(users::profile))
        .route("/api/v1/people", get(users::directory))
        .route("/api/v1/avatars/{id}", get(users::avatar))
        .route(
            "/api/v1/invitations",
            get(invitations::list).post(invitations::create),
        )
        .route("/api/v1/invitations/manage", post(invitations::manage))
        .route("/api/v1/admin/mail", post(invitations::configure))
        .route("/api/v1/admin/mail/test", post(invitations::test_saved))
        .route("/api/v1/admin", get(users::settings).post(users::policy))
        .route("/api/v1/admin/providers/{provider}", post(providers::save))
        .route("/api/v1/admin/github-manifest", post(providers::manifest))
        .route("/admin/github-return", get(providers::finish_manifest))
        .route("/api/v1/admin/users/{id}", post(users::change))
        .route("/auth/operator", post(auth::redeem))
        .route("/auth/local", post(auth::local))
        .route("/auth/login/{provider}", post(auth::start))
        .route("/auth/callback", get(auth::callback))
        .route("/auth/callback/{provider}", get(auth::direct_callback))
        .route(
            "/auth/callback/apple",
            get(auth::apple_callback).post(auth::apple_post),
        )
        .route("/auth/logout", post(auth::logout))
        .layer(DefaultBodyLimit::max(100_000))
        .layer(middleware::from_fn_with_state(app.clone(), guard))
        .with_state(app)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let origin = env::var("NEXUS_ORIGIN").unwrap_or_else(|_| "http://localhost:8080".into());
    let url = url::Url::parse(&origin)?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1"));
    anyhow::ensure!(
        url.origin().ascii_serialization() == origin
            && (url.scheme() == "https" || (local && url.scheme() == "http")),
        "Use a canonical HTTPS origin without path or trailing slash, or http://localhost:PORT"
    );
    let demo = env::var("NEXUS_LOCAL_TEST").as_deref() == Ok("true");
    anyhow::ensure!(!demo || local, "Local testing requires a loopback origin");
    let oidc = auth::Broker::load(&origin, demo)?.map(Arc::new);
    let pool = PgPoolOptions::new()
        .max_connections(12)
        .acquire_timeout(Duration::from_secs(8))
        .connect(&env::var("DATABASE_URL")?)
        .await?;
    sqlx::migrate!().run(&pool).await?;
    // Never carry simulated accounts or their sessions into a network deployment.
    let matching: bool = sqlx::query_scalar(
        "INSERT INTO installation(singleton,local_test) VALUES (true,$1)
        ON CONFLICT(singleton) DO UPDATE SET singleton=true RETURNING local_test=$1",
    )
    .bind(demo)
    .fetch_one(&pool)
    .await?;
    anyhow::ensure!(
        matching,
        "Test and real accounts require separate databases. Start a fresh Compose project when changing modes."
    );
    let app = App {
        key: Arc::new(providers::load_key()?),
        pool,
        site: env::var("NEXUS_SITE").unwrap_or_else(|_| "Runvil Nexus".into()),
        origin,
        local,
        demo,
        oidc,
    };
    match env::args().nth(1).as_deref() {
        Some("admin-link") => return auth::issue(&app).await,
        None | Some("serve") => (),
        _ => anyhow::bail!("Use nexus serve or nexus admin-link"),
    }
    let address = env::var("NEXUS_LISTEN").unwrap_or_else(|_| "127.0.0.1:8080".into());
    let listener = tokio::net::TcpListener::bind(&address).await?;
    println!("Nexus ready at {} (listening on {address})", app.origin);
    axum::serve(listener, routes(app)).await?;
    Ok(())
}
