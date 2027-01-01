//! Browser cookie naming, `Set-Cookie` formatting, and SHA-256 cookie digest extraction.

use axum::http::{HeaderMap, header};
use nexus_crypto::hash;

use crate::AppState;

fn cookie_name(app: &AppState, name: &str) -> String {
    if app.local {
        let port = app.origin.rsplit(':').next().unwrap_or("8080");
        format!("nexus_{port}_{name}")
    } else {
        format!("__Host-nexus_{name}")
    }
}

pub(crate) fn set_cookie(app: &AppState, name: &str, value: &str, seconds: u32) -> String {
    let secure = if app.local { "" } else { "; Secure" };
    format!(
        "{}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={seconds}{secure}",
        cookie_name(app, name)
    )
}

pub(crate) fn cookie_digest(app: &AppState, headers: &HeaderMap, name: &str) -> Vec<u8> {
    let key = cookie_name(app, name);
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|item| item.trim().split_once('='))
        .find_map(|(k, v)| (k == key).then(|| hash(v)))
        .unwrap_or_default()
}

pub(crate) fn session_digest(app: &AppState, headers: &HeaderMap) -> Vec<u8> {
    cookie_digest(app, headers, "session")
}

pub(crate) fn attempt_digest(app: &AppState, headers: &HeaderMap) -> Vec<u8> {
    cookie_digest(app, headers, "attempt")
}
