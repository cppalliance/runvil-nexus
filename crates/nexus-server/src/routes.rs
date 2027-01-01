//! Policy-grouped router composition: separate route deadlines merged beneath shared browser checks.

use std::time::Duration;

use axum::{
    Router,
    extract::{DefaultBodyLimit, State},
    middleware,
    routing::{get, post},
};

use crate::AppState;
use crate::assets;
use crate::guard;
use crate::handlers;
use crate::http_error::ApiResult;

async fn health(State(app): State<AppState>) -> ApiResult<&'static str> {
    nexus_db::ping(&app.pool).await?;
    Ok("ok")
}

fn studio_routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/studio/room", get(handlers::studio::room))
        .route(
            "/api/v1/studio/bundles",
            get(handlers::studio::list_bundles)
                .post(handlers::studio::create_bundle)
                .layer(DefaultBodyLimit::max(2 * 1024 * 1024)),
        )
        .route(
            "/api/v1/studio/bundles/{id}",
            get(handlers::studio::get_bundle),
        )
        .route(
            "/api/v1/studio/bundles/{id}/patches",
            post(handlers::studio::submit_patch).layer(DefaultBodyLimit::max(2 * 1024 * 1024)),
        )
        .route(
            "/api/v1/studio/bundles/{id}/patches/{patch_id}/apply",
            post(handlers::studio::apply_patch),
        )
        .route(
            "/api/v1/studio/bundles/{id}/revisions/{rev_id}/rollback",
            post(handlers::studio::rollback_revision),
        )
        .route(
            "/api/v1/studio/bundles/{id}/export/{node_id}",
            get(handlers::studio::export_patch),
        )
        .route(
            "/api/v1/studio/bundles/{id}/messages",
            post(handlers::studio::post_message),
        )
}

/// Builds the complete Nexus `axum::Router` with policy-grouped deadlines, body limits, and browser checks.
pub fn build_router(app: AppState) -> Router {
    // 3-second deadline for local liveness/readiness probes.
    let health_routes =
        Router::new()
            .route("/health", get(health))
            .layer(middleware::from_fn_with_state(
                Duration::from_secs(3),
                guard::deadline,
            ));

    // 60-second deadline for outbound SMTP submission and multi-step OAuth/OIDC exchanges.
    let slow_routes = Router::new()
        .route("/api/v1/invitations", post(handlers::invitations::create))
        .route("/api/v1/admin/mail", post(handlers::invitations::configure))
        .route(
            "/api/v1/admin/mail/test",
            post(handlers::invitations::test_saved),
        )
        .route(
            "/api/v1/studio/bundles/{id}/ask",
            post(handlers::studio::ask_assistant),
        )
        .route(
            "/admin/github-return",
            get(handlers::providers::finish_manifest),
        )
        .route("/auth/operator", post(handlers::auth::redeem))
        .route("/auth/local", post(handlers::auth::local))
        .route("/auth/login/{provider}", post(handlers::auth::start))
        .route("/auth/callback", get(handlers::auth::callback))
        .route(
            "/auth/callback/{provider}",
            get(handlers::auth::direct_callback),
        )
        .route(
            "/auth/callback/apple",
            get(handlers::auth::apple_callback).post(handlers::auth::apple_post),
        )
        .route("/auth/logout", post(handlers::auth::logout))
        .layer(middleware::from_fn_with_state(
            Duration::from_secs(60),
            guard::deadline,
        ));

    // 15-second deadline for ordinary API operations, workspace drafts, and static assets.
    let ordinary_routes = Router::new()
        .route(
            "/api/v1/me",
            get(handlers::users::me).post(handlers::users::profile),
        )
        .route("/api/v1/people", get(handlers::users::directory))
        .route("/api/v1/avatars/{id}", get(handlers::users::avatar))
        .route("/api/v1/invitations", get(handlers::invitations::list))
        .route(
            "/api/v1/invitations/manage",
            post(handlers::invitations::manage),
        )
        .route(
            "/api/v1/admin",
            get(handlers::users::settings).post(handlers::users::policy),
        )
        .route(
            "/api/v1/admin/inference",
            get(handlers::studio::get_inference).post(handlers::studio::save_inference),
        )
        .route(
            "/api/v1/admin/providers/{provider}",
            post(handlers::providers::save),
        )
        .route(
            "/api/v1/admin/github-manifest",
            post(handlers::providers::manifest),
        )
        .route("/api/v1/admin/users/{id}", post(handlers::users::change))
        .route("/api/v1/home", get(handlers::workspace::home))
        .route(
            "/api/v1/documents",
            post(handlers::workspace::save).layer(DefaultBodyLimit::max(6 * 1024 * 1024 + 4096)),
        )
        .route("/api/v1/documents/{id}", get(handlers::workspace::open))
        .route("/api/v1/editions/{id}", get(handlers::workspace::read))
        .route("/api/v1/publish", post(handlers::workspace::publish))
        .route(
            "/api/v1/thread",
            get(handlers::workspace::load_thread).post(handlers::workspace::update_thread),
        )
        .merge(studio_routes())
        .merge(assets::routes())
        .layer(middleware::from_fn_with_state(
            Duration::from_secs(15),
            guard::deadline,
        ));

    // Live WebSocket upgrades use their own handshake & heartbeat deadlines.
    let live_routes = Router::new()
        .route("/api/v1/live", get(handlers::live::connect))
        .route("/api/v1/studio/signal", get(handlers::studio::signal));

    Router::new()
        .merge(health_routes)
        .merge(slow_routes)
        .merge(ordinary_routes)
        .merge(live_routes)
        .layer(DefaultBodyLimit::max(100_000))
        .layer(middleware::from_fn_with_state(
            app.clone(),
            guard::browser_checks,
        ))
        .with_state(app)
}
