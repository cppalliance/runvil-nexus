//! Runvil Nexus CLI and server binary entry point.

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    nexus_server::run_cli().await
}
