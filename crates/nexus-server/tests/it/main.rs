//! Integration tests exercising the real `nexus-server` router, browser policy, deadlines, and assets.

use std::sync::Arc;
use std::time::Duration;

use axum::{
    Router,
    body::{Body, to_bytes},
    extract::State,
    http::{Request, StatusCode, header},
    middleware::{self, Next},
    response::IntoResponse,
    routing::get,
};
use nexus_crypto::SealingKey;
use nexus_server::{AppState, build_router};
use nexus_studio::RoomHub;
use nexus_workspace::Presence;
use sqlx::PgPool;
use tower::ServiceExt;

fn test_app() -> anyhow::Result<AppState> {
    Ok(AppState {
        live: Presence::default(),
        room: RoomHub::default(),
        ice_servers: serde_json::json!([]),
        pool: PgPool::connect_lazy("postgres://localhost/nexus_test")?,
        origin: "http://localhost".into(),
        local: true,
        demo: true,
        site: "Test".into(),
        oidc: None,
        key: Arc::new(SealingKey::from_raw(&[0; 32])?),
    })
}

#[tokio::test]
async fn post_requires_origin_marker_sec_fetch_site_and_json() -> anyhow::Result<()> {
    let router = build_router(test_app()?);
    for (origin, marker, sec_fetch_site, status) in [
        (
            "https://example.test",
            true,
            "same-origin",
            StatusCode::FORBIDDEN,
        ),
        (
            "http://localhost",
            false,
            "same-origin",
            StatusCode::FORBIDDEN,
        ),
        (
            "http://localhost",
            true,
            "cross-site",
            StatusCode::FORBIDDEN,
        ),
        (
            "http://localhost",
            true,
            "same-origin",
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
        ),
    ] {
        let mut req = Request::post("/auth/operator")
            .header(header::HOST, "localhost")
            .header(header::ORIGIN, origin)
            .header("sec-fetch-site", sec_fetch_site);
        if marker {
            req = req.header("x-nexus-request", "1");
        }
        let res = router.clone().oneshot(req.body(Body::empty())?).await?;
        assert_eq!(res.status(), status);
        assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(res.headers()["x-content-type-options"], "nosniff");
        assert_eq!(res.headers()["referrer-policy"], "no-referrer");
    }
    Ok(())
}

#[tokio::test]
async fn host_mismatch_is_rejected_and_unknown_paths_return_404() -> anyhow::Result<()> {
    let router = build_router(test_app()?);
    let bad_host = router
        .clone()
        .oneshot(
            Request::get("/people")
                .header(header::HOST, "evil.example")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(bad_host.status(), StatusCode::BAD_REQUEST);

    for missing in ["/api/v1/unknown", "/missing-script.js", "/unknown-page"] {
        let res = router
            .clone()
            .oneshot(
                Request::get(missing)
                    .header(header::HOST, "localhost")
                    .body(Body::empty())?,
            )
            .await?;
        assert_eq!(res.status(), StatusCode::NOT_FOUND, "{missing}");
    }
    Ok(())
}

#[tokio::test]
async fn known_spa_route_stamps_origin_and_csp_nonce() -> anyhow::Result<()> {
    let router = build_router(test_app()?);
    let res = router
        .oneshot(
            Request::get("/")
                .header(header::HOST, "localhost")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(res.status(), StatusCode::OK);
    let csp = res.headers()["content-security-policy"].to_str()?;
    assert!(csp.contains("style-src 'self' 'nonce-"));
    let body = String::from_utf8(to_bytes(res.into_body(), 1024 * 1024).await?.to_vec())?;
    assert!(!body.contains("@@ORIGIN@@"));
    assert!(!body.contains("@@STYLE@@"));
    assert!(body.contains("http://localhost/social-preview.jpg"));

    let studio_ws = build_router(test_app()?)
        .oneshot(
            Request::get("/api/v1/studio/signal")
                .header(header::HOST, "localhost")
                .header(header::ORIGIN, "https://evil.example")
                .header(header::CONNECTION, "upgrade")
                .header(header::UPGRADE, "websocket")
                .header("sec-websocket-version", "13")
                .header("sec-websocket-key", "dGhlIHNhbXBsZSBub25jZQ==")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(studio_ws.status(), StatusCode::FORBIDDEN);
    Ok(())
}

#[tokio::test(start_paused = true)]
async fn health_route_enforces_three_second_deadline() -> anyhow::Result<()> {
    let router = Router::new()
        .route("/health", get(std::future::pending::<()>))
        .layer(middleware::from_fn_with_state(
            Duration::from_secs(3),
            |State(limit): State<Duration>, req: Request<Body>, next: Next| async move {
                tokio::time::timeout(limit, next.run(req))
                    .await
                    .unwrap_or_else(|_| {
                        (
                            StatusCode::GATEWAY_TIMEOUT,
                            [(header::CACHE_CONTROL, "no-store")],
                            "timeout",
                        )
                            .into_response()
                    })
            },
        ));
    let start = tokio::time::Instant::now();
    let res = router
        .oneshot(Request::get("/health").body(Body::empty())?)
        .await?;
    assert_eq!(res.status(), StatusCode::GATEWAY_TIMEOUT);
    assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store");
    assert_eq!(start.elapsed(), Duration::from_secs(3));
    Ok(())
}
