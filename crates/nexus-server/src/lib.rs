//! HTTP server, route policy composition, browser checks, asset serving, and CLI entrypoint for Runvil Nexus.
//!
//! ## Invariants
//! - Tier 3 (server): depends on vocabulary, service, and feature crates; coordinates cross-feature transactions.
//! - Translates all domain [`nexus_core::Error`] values into stable HTTP statuses and user-safe JSON error payloads.
//! - Applies route deadlines before merging and enforces `Host`, `Origin`, `Sec-Fetch-Site`, and CSP browser guards across all routes.

mod assets;
mod cookies;
mod guard;
mod handlers;
mod http_error;
mod routes;

use std::env;
use std::sync::Arc;
use std::time::Duration;

use nexus_crypto::SealingKey;
use nexus_oauth::Broker;
use nexus_studio::RoomHub;
use nexus_workspace::Presence;
use sqlx::PgPool;

pub use crate::routes::build_router;

/// Shared immutable server state passed to axum handlers and middleware.
#[derive(Clone, Debug)]
pub struct AppState {
    /// Coalesced live presence invalidation hub for legacy workspace pages.
    pub live: Presence,
    /// Real-time 8-slot studio presence and WebRTC mesh signaling hub.
    pub room: RoomHub,
    /// ICE/STUN/TURN server list handed to browsers for WebRTC peer connections.
    pub ice_servers: serde_json::Value,
    /// PostgreSQL connection pool.
    pub pool: PgPool,
    /// Display name of this Nexus installation.
    pub site: String,
    /// Canonical scheme + authority origin (no trailing slash).
    pub origin: String,
    /// True when serving over loopback HTTP for local development.
    pub local: bool,
    /// True when disposable local-test identities are enabled.
    pub demo: bool,
    /// Optional external OIDC broker client.
    pub oidc: Option<Arc<Broker>>,
    /// Installation-owned AEAD sealing key stored outside PostgreSQL.
    pub key: Arc<SealingKey>,
}

fn load_ice_servers() -> serde_json::Value {
    env::var("NEXUS_ICE_SERVERS")
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .filter(serde_json::Value::is_array)
        .unwrap_or_else(|| {
            serde_json::json!([
                { "urls": "stun:stun.l.google.com:19302" }
            ])
        })
}

/// Parses environment configuration, runs database migrations, and dispatches `serve` or `admin-link`.
///
/// # Errors
/// Returns an error if configuration is invalid, database connection/migration fails, or binding the listener fails.
pub async fn run_cli() -> anyhow::Result<()> {
    let origin = env::var("NEXUS_ORIGIN").unwrap_or_else(|_| "http://localhost:8080".into());
    let parsed = url::Url::parse(&origin)?;
    let local = matches!(parsed.host_str(), Some("localhost" | "127.0.0.1"));
    anyhow::ensure!(
        parsed.origin().ascii_serialization() == origin
            && (parsed.scheme() == "https" || (local && parsed.scheme() == "http")),
        "Use a canonical HTTPS origin without path or trailing slash, or http://localhost:PORT"
    );
    let demo = env::var("NEXUS_LOCAL_TEST").as_deref() == Ok("true");
    anyhow::ensure!(!demo || local, "Local testing requires a loopback origin");

    let oidc = Broker::load_from_env(&origin, demo)?.map(Arc::new);
    let database = env::var("DATABASE_URL")?;
    let pool = nexus_db::connect_and_migrate(&database, demo).await?;
    let app = AppState {
        live: Presence::default(),
        room: RoomHub::default(),
        ice_servers: load_ice_servers(),
        key: Arc::new(SealingKey::load_default()?),
        pool,
        site: env::var("NEXUS_SITE").unwrap_or_else(|_| "Runvil Nexus".into()),
        origin,
        local,
        demo,
        oidc,
    };

    match env::args().nth(1).as_deref() {
        Some("admin-link") => {
            let link = nexus_accounts::issue_operator_link(&app.pool, &app.origin).await?;
            println!("{link}");
            return Ok(());
        }
        None | Some("serve") => {}
        _ => anyhow::bail!("Use nexus serve or nexus admin-link"),
    }

    let address = env::var("NEXUS_LISTEN").unwrap_or_else(|_| "127.0.0.1:8080".into());
    let listener = tokio::net::TcpListener::bind(&address).await?;
    println!("Nexus ready at {} (listening on {address})", app.origin);
    axum::serve(listener, build_router(app))
        .with_graceful_shutdown(shutdown_signal())
        .await?;
    Ok(())
}

async fn shutdown_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        if let Ok(mut term) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = term.recv() => (),
                _ = tokio::signal::ctrl_c() => (),
            }
        } else {
            let _ = tokio::signal::ctrl_c().await;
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
