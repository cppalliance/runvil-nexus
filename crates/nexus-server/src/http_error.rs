//! Translates domain [`nexus_core::Error`] values into HTTP statuses and JSON error responses.

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use nexus_core::{Error, ErrorKind};
use serde_json::json;

/// HTTP-layer result alias returning [`ApiError`].
pub(crate) type ApiResult<T> = std::result::Result<T, ApiError>;

/// Thin wrapper converting [`nexus_core::Error`] into an `axum` response.
#[derive(Debug)]
pub(crate) struct ApiError(pub(crate) Error);

impl From<Error> for ApiError {
    fn from(value: Error) -> Self {
        Self(value)
    }
}

pub(crate) fn status_for(kind: ErrorKind) -> StatusCode {
    match kind {
        ErrorKind::BadRequest => StatusCode::BAD_REQUEST,
        ErrorKind::Forbidden => StatusCode::FORBIDDEN,
        ErrorKind::NotFound => StatusCode::NOT_FOUND,
        ErrorKind::Conflict => StatusCode::CONFLICT,
        ErrorKind::Timeout => StatusCode::GATEWAY_TIMEOUT,
        ErrorKind::Internal | _ => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            status_for(self.0.kind()),
            Json(json!({ "error": self.0.message() })),
        )
            .into_response()
    }
}
