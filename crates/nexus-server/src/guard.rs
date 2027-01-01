//! Browser boundary middleware: `Host`, `Origin`, `Sec-Fetch-Site`, CSP headers, and route deadlines.

use std::time::Duration;

use axum::{
    extract::{Request, State},
    http::{HeaderValue, Method, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use nexus_core::{Error, ErrorKind};

use crate::AppState;
use crate::http_error::ApiError;

pub(crate) fn csp(styles: &str) -> HeaderValue {
    let raw = format!(
        "default-src 'self'; {styles}frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self' https://github.com; img-src 'self' data: https://avatars.githubusercontent.com https://*.googleusercontent.com https://*.fbcdn.net https://*.fbsbx.com https://*.gravatar.com https://*.auth0.com https://*.live.com"
    );
    HeaderValue::from_str(&raw)
        .unwrap_or_else(|_| HeaderValue::from_static("default-src 'self'; frame-ancestors 'none'"))
}

pub(crate) fn apply_security_headers(res: &mut Response) {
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
        .or_insert_with(|| csp(""));
}

/// Verifies `Host`, rejects cross-site POSTs, and attaches security headers to every response.
pub(crate) async fn browser_checks(
    State(app): State<AppState>,
    req: Request,
    next: Next,
) -> Response {
    let host = req
        .headers()
        .get(header::HOST)
        .and_then(|x| x.to_str().ok())
        .unwrap_or("");
    let expected = app
        .origin
        .split_once("://")
        .map_or(app.origin.as_str(), |(_, authority)| authority);
    if !host.eq_ignore_ascii_case(expected) && req.uri().path() != "/health" {
        let mut res = ApiError(Error::bad("Unexpected host.")).into_response();
        apply_security_headers(&mut res);
        return res;
    }

    if req.headers().contains_key(header::UPGRADE)
        && req
            .headers()
            .get(header::ORIGIN)
            .and_then(|x| x.to_str().ok())
            != Some(app.origin.as_str())
    {
        let mut res = ApiError(Error::denied("Request origin rejected.")).into_response();
        apply_security_headers(&mut res);
        return res;
    }

    if req.method() == Method::POST && req.uri().path() != "/auth/callback/apple" {
        let cross_site = req
            .headers()
            .get("sec-fetch-site")
            .and_then(|x| x.to_str().ok())
            .is_some_and(|v| v.eq_ignore_ascii_case("cross-site"));
        let origin_ok = req
            .headers()
            .get(header::ORIGIN)
            .and_then(|x| x.to_str().ok())
            == Some(app.origin.as_str());
        if cross_site || !origin_ok || !req.headers().contains_key("x-nexus-request") {
            let mut res = ApiError(Error::denied("Request origin rejected.")).into_response();
            apply_security_headers(&mut res);
            return res;
        }
    }

    let mut res = next.run(req).await;
    apply_security_headers(&mut res);
    res
}

/// Enforces a route-group deadline, returning a bounded uncached `504 Gateway Timeout` on expiry.
pub(crate) async fn deadline(State(limit): State<Duration>, req: Request, next: Next) -> Response {
    tokio::time::timeout(limit, next.run(req))
        .await
        .unwrap_or_else(|_| {
            ApiError(Error::new(
                ErrorKind::Timeout,
                "Request timed out. Refresh before retrying.",
            ))
            .into_response()
        })
}
