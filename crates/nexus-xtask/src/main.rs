//! Repository structural verification CLI (`cargo xtask tidy`).
//!
//! ## Invariants
//! - Build-tooling crate outside the runtime server tiers; depends on zero product crates.
//! - Enforces crate tier boundaries, lint inheritance, invariant doc markers, `AGENTS.md` charters, and SPA CSS/TS rules.

mod manifest;
mod tidy;

use std::env;
use std::path::PathBuf;
use std::process::ExitCode;

fn workspace_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|p| p.parent())
        .map_or_else(|| PathBuf::from("."), PathBuf::from)
}

fn main() -> ExitCode {
    let command = env::args().nth(1);
    match command.as_deref() {
        Some("tidy") | None => {
            let root = workspace_root();
            let violations = tidy::all_violations(&root);
            if violations.is_empty() {
                println!("nexus-xtask tidy: all structural checks passed.");
                ExitCode::SUCCESS
            } else {
                for v in &violations {
                    eprintln!("VIOLATION: {v}");
                }
                eprintln!("{} violation(s) found.", violations.len());
                ExitCode::FAILURE
            }
        }
        Some(other) => {
            eprintln!("Unknown xtask command: {other}. Supported: tidy");
            ExitCode::from(2)
        }
    }
}
