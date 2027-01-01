//! Embedded SPA shell, stylesheets, scripts, hero imagery, and static field-guide docs routes.

use axum::{
    Router,
    extract::State,
    http::{HeaderValue, StatusCode, Uri, header},
    response::{Html, IntoResponse, Redirect, Response},
    routing::get,
};
use nexus_crypto::secret;

use crate::AppState;
use crate::guard::csp;

// Generated from the design Markdown and local UI assets by `ui/build.mjs`. No runtime file access.
include!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../ui/dist/docs.rs"
));

async fn index(State(app): State<AppState>) -> Response {
    let nonce = secret();
    let mut page = Html(
        include_str!("../../../ui/dist/index.html")
            .replace("@@ORIGIN@@", &app.origin)
            .replace("@@STYLE@@", &nonce),
    )
    .into_response();
    page.headers_mut().insert(
        "content-security-policy",
        csp(&format!("style-src 'self' 'nonce-{nonce}'; ")),
    );
    page
}

async fn docs(State(app): State<AppState>, uri: Uri) -> Response {
    let path = uri.path().strip_prefix("/docs/").unwrap_or("");
    if let Some((mime, bytes)) = doc_asset(path) {
        if mime.starts_with("text/html") {
            let Ok(html) = std::str::from_utf8(bytes) else {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            };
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
        Redirect::permanent(&format!("/docs/{path}/")).into_response()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}

/// Mounts all known SPA UI routes, static assets, branding files, and field-guide pages.
pub(crate) fn routes() -> Router<AppState> {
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
        .route("/docs", get(|| async { Redirect::permanent("/docs/") }))
        .route("/docs/", get(docs))
        .route("/docs/{*path}", get(docs))
        .route("/file/{id}", get(index))
        .route("/review/{id}", get(index))
        .route("/bundle/{id}", get(index))
        .route("/inbox", get(index))
        .route("/inbox/{id}", get(index))
        .route("/join", get(index))
        .route("/people", get(index))
        .route("/account", get(index))
        .route("/admin", get(index))
        .route("/invitations", get(index))
        .route(
            "/workspace.jpg",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "image/jpeg")],
                    include_bytes!("../../../ui/dist/workspace.jpg").as_slice(),
                )
            }),
        )
        .route(
            "/hero.jpg",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "image/jpeg")],
                    include_bytes!("../../../ui/hero.jpg").as_slice(),
                )
            }),
        )
        .route(
            "/editor-v1.js",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/javascript")],
                    include_str!("../../../ui/dist/editor.js"),
                )
            }),
        )
        .route(
            "/app.css",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/css")],
                    include_str!("../../../ui/dist/app.css"),
                )
            }),
        )
        .route(
            "/app.js",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/javascript")],
                    include_str!("../../../ui/dist/app.js"),
                )
            }),
        )
}
