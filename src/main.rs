mod auth;
mod invitations;
mod providers;
mod social;
mod users;
mod workspace;
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Request, State},
    http::{HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use serde_json::json;
use sqlx::{Connection, PgConnection, PgPool, postgres::PgPoolOptions};
use std::{env, sync::Arc, time::Duration};

#[derive(Clone)]
struct App {
    live: workspace::Presence,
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
struct Error {
    status: StatusCode,
    message: &'static str,
    login_code: &'static str,
}

impl Error {
    const fn new(status: StatusCode, message: &'static str) -> Self {
        Self {
            status,
            message,
            login_code: "login",
        }
    }
    fn bad(msg: &'static str) -> Self {
        Self::new(StatusCode::BAD_REQUEST, msg)
    }
    fn denied(msg: &'static str) -> Self {
        Self::new(StatusCode::FORBIDDEN, msg)
    }
    // Redirect codes are part of the SPA contract, independent of display text.
    const fn login(login_code: &'static str, message: &'static str) -> Self {
        Self {
            status: StatusCode::FORBIDDEN,
            message,
            login_code,
        }
    }
    const EXPIRED: Self = Self::login("expired", "Invitation expired or unavailable.");
}
impl From<sqlx::Error> for Error {
    fn from(err: sqlx::Error) -> Self {
        eprintln!(
            "Database operation failed: {:?}",
            std::mem::discriminant(&err)
        );
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Database operation failed. Please retry.",
        )
    }
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.status, Json(json!({"error":self.message}))).into_response()
    }
}

async fn guard(State(app): State<App>, req: Request, next: Next) -> Response {
    let host = req
        .headers()
        .get(header::HOST)
        .and_then(|x| x.to_str().ok())
        .unwrap_or("");
    let expected = app
        .origin
        .split_once("://")
        .expect("startup validated the canonical origin")
        .1;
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
    // Allow mail delivery and multi-step provider exchanges to finish.
    let seconds = match req.uri().path() {
        "/health" => 3,
        "/api/v1/invitations" | "/api/v1/admin/mail" | "/api/v1/admin/mail/test"
            if req.method() == Method::POST =>
        {
            60
        }
        path if path.starts_with("/auth/") || path == "/admin/github-return" => 60,
        _ => 15,
    };
    let mut res = tokio::time::timeout(Duration::from_secs(seconds), next.run(req))
        .await
        .unwrap_or_else(|_| {
            Error::new(
                StatusCode::GATEWAY_TIMEOUT,
                "Request timed out. Refresh before retrying.",
            )
            .into_response()
        });
    let headers = res.headers_mut();
    headers
        .entry(header::CACHE_CONTROL)
        .or_insert(HeaderValue::from_static("no-store"));
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    headers.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    headers
        .entry("content-security-policy")
        .or_insert_with(|| policy(""));
    res
}
fn policy(styles: &str) -> HeaderValue {
    HeaderValue::from_str(&format!("default-src 'self'; {styles}frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self' https://github.com; img-src 'self' data: https://avatars.githubusercontent.com https://*.googleusercontent.com https://*.fbcdn.net https://*.fbsbx.com https://*.gravatar.com https://*.auth0.com https://*.live.com")).expect("generated CSP")
}
async fn health(State(app): State<App>) -> Result<&'static str> {
    sqlx::query("SELECT 1").execute(&app.pool).await?;
    Ok("ok")
}
async fn index(State(app): State<App>) -> Response {
    let nonce = auth::secret();
    let mut page = Html(
        include_str!("../web/dist/index.html")
            .replace("@@ORIGIN@@", &app.origin)
            .replace("@@STYLE@@", &nonce),
    )
    .into_response();
    page.headers_mut().insert(
        "content-security-policy",
        policy(&format!("style-src 'self' 'nonce-{nonce}'; ")),
    );
    page
}
// Generated from the design Markdown and local assets. No runtime file access.
include!(concat!(env!("CARGO_MANIFEST_DIR"), "/web/dist/docs.rs"));

async fn docs(State(app): State<App>, uri: axum::http::Uri) -> Response {
    let path = uri.path().strip_prefix("/docs/").unwrap_or("");
    if let Some((mime, bytes)) = doc_asset(path) {
        if mime.starts_with("text/html") {
            let html = std::str::from_utf8(bytes).expect("guide pages are generated as UTF-8");
            return Html(html.replace("@@ORIGIN@@", &app.origin)).into_response();
        }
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
    let mut router = Router::new();
    for &(path, mime, bytes) in BRANDING {
        router = router.route(
            path,
            get(move || async move {
                (
                    [
                        (header::CONTENT_TYPE, mime),
                        (header::CACHE_CONTROL, "public, max-age=3600"),
                    ],
                    bytes,
                )
            }),
        );
    }
    router
        .route("/", get(index))
        .route(
            "/docs",
            get(|| async { axum::response::Redirect::permanent("/docs/") }),
        )
        .route("/docs/", get(docs))
        .route("/docs/{*path}", get(docs))
        .route("/file/{id}", get(index))
        .route("/review/{id}", get(index))
        .route("/inbox", get(index))
        .route("/inbox/{id}", get(index))
        .route(
            "/workspace.jpg",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "image/jpeg")],
                    include_bytes!("../web/dist/workspace.jpg").as_slice(),
                )
            }),
        )
        .route(
            "/editor-v1.js",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/javascript")],
                    include_str!("../web/dist/editor.js"),
                )
            }),
        )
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
        .nest("/api/v1", workspace::routes())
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
    let database = env::var("DATABASE_URL")?;
    // Schema changes may take longer than interactive queries.
    let mut migration =
        tokio::time::timeout(Duration::from_secs(8), PgConnection::connect(&database)).await??;
    sqlx::migrate!().run(&mut migration).await?;
    drop(migration);
    let pool = PgPoolOptions::new()
        .max_connections(12)
        .acquire_timeout(Duration::from_secs(8))
        .after_connect(|conn, _| {
            Box::pin(async move {
                sqlx::query("SET statement_timeout = '12s'")
                    .execute(conn)
                    .await?;
                Ok(())
            })
        })
        .connect(&database)
        .await?;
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
        live: Default::default(),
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
    axum::serve(listener, routes(app))
        .with_graceful_shutdown(shutdown())
        .await?;
    Ok(())
}

async fn shutdown() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut term = signal(SignalKind::terminate()).expect("cannot register SIGTERM handler");
        tokio::select! {
            _ = term.recv() => (),
            _ = tokio::signal::ctrl_c() => (),
        }
    }
    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;

    tokio::spawn(async {
        tokio::time::sleep(Duration::from_secs(65)).await;
        eprintln!("Shutdown deadline exceeded");
        std::process::exit(1);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use tower::ServiceExt;

    fn app() -> App {
        use ring::aead::{AES_256_GCM, LessSafeKey, UnboundKey};
        App {
            live: Default::default(),
            pool: PgPool::connect_lazy("postgres://localhost/nexus_test").unwrap(),
            origin: "http://localhost".into(),
            local: true,
            demo: true,
            site: "Test".into(),
            oidc: None,
            key: Arc::new(LessSafeKey::new(
                UnboundKey::new(&AES_256_GCM, &[0; 32]).unwrap(),
            )),
        }
    }

    #[tokio::test]
    async fn post_requires_origin_marker_and_json() {
        let router = routes(app());
        for (origin, marker, status) in [
            ("https://example.test", true, StatusCode::FORBIDDEN),
            ("http://localhost", false, StatusCode::FORBIDDEN),
            ("http://localhost", true, StatusCode::UNSUPPORTED_MEDIA_TYPE),
        ] {
            let mut req = Request::post("/auth/operator")
                .header(header::HOST, "localhost")
                .header(header::ORIGIN, origin);
            if marker {
                req = req.header("x-nexus-request", "1");
            }
            let res = router
                .clone()
                .oneshot(req.body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(res.status(), status);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn slow_requests_return_a_bounded_uncached_error() {
        let router = Router::new()
            .route("/health", get(std::future::pending::<()>))
            .layer(middleware::from_fn_with_state(app(), guard));
        let start = tokio::time::Instant::now();
        let res = router
            .oneshot(Request::get("/health").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::GATEWAY_TIMEOUT);
        assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(start.elapsed(), Duration::from_secs(3));
    }
}
