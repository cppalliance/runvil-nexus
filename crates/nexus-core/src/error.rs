//! Typed operation errors shared across services, features, and the HTTP layer.

use std::fmt;

/// Convenient result alias using [`Error`].
pub type Result<T> = std::result::Result<T, Error>;

/// Public category for an operation failure, independent of transport status codes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum ErrorKind {
    /// Caller supplied malformed or disallowed input.
    BadRequest,
    /// Caller is unauthenticated or lacks permission for the operation.
    Forbidden,
    /// Target resource does not exist or is not visible to the caller.
    NotFound,
    /// Concurrent update invalidated the caller's optimistic precondition.
    Conflict,
    /// Request exceeded its server-side deadline.
    Timeout,
    /// Backing service or storage failed unexpectedly.
    Internal,
}

/// Stable SPA redirect code used when an OAuth or invitation callback fails.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum LoginCode {
    /// Generic sign-in cancellation or verification failure.
    Login,
    /// Invitation expired, revoked, or unavailable.
    Expired,
    /// Provider did not verify the invited email address.
    Mismatch,
    /// Account state conflicts with the invitation and needs admin review.
    Conflict,
    /// Login is already registered to an account.
    Linked,
    /// Real login is not linked to an administrator in local test mode.
    Unlinked,
    /// Account registration was declined.
    Declined,
    /// Account has been decommissioned.
    Disabled,
    /// Registration is currently invitation-only.
    Closed,
    /// Administrator login transfer verification failed.
    Transfer,
}

impl LoginCode {
    /// Returns the query-parameter slug expected by the client sign-in view.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Login => "login",
            Self::Expired => "expired",
            Self::Mismatch => "mismatch",
            Self::Conflict => "conflict",
            Self::Linked => "linked",
            Self::Unlinked => "unlinked",
            Self::Declined => "declined",
            Self::Disabled => "disabled",
            Self::Closed => "closed",
            Self::Transfer => "transfer",
        }
    }
}

impl fmt::Display for LoginCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Public operation error carrying a stable kind, user-safe message, and optional login redirect code.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("{message}")]
pub struct Error {
    kind: ErrorKind,
    message: &'static str,
    login_code: LoginCode,
}

impl Error {
    /// Invitation expired or unavailable sentinel shared across authentication and invitation flows.
    pub const EXPIRED: Self = Self::login(LoginCode::Expired, "Invitation expired or unavailable.");

    /// Resource missing or inaccessible sentinel used to avoid leaking existence.
    pub const MISSING: Self = Self::new(ErrorKind::NotFound, "Unavailable or no longer shared.");

    /// Optimistic concurrency mismatch sentinel for workspace drafts.
    pub const STALE_DRAFT: Self = Self::new(
        ErrorKind::Conflict,
        "A newer draft exists. Compare or save a copy.",
    );

    /// Creates an error with the given category and user-safe message.
    #[must_use]
    pub const fn new(kind: ErrorKind, message: &'static str) -> Self {
        Self {
            kind,
            message,
            login_code: LoginCode::Login,
        }
    }

    /// Creates a [`ErrorKind::BadRequest`] error with a user-safe message.
    #[must_use]
    pub const fn bad(message: &'static str) -> Self {
        Self::new(ErrorKind::BadRequest, message)
    }

    /// Creates a [`ErrorKind::Forbidden`] error with a user-safe message.
    #[must_use]
    pub const fn denied(message: &'static str) -> Self {
        Self::new(ErrorKind::Forbidden, message)
    }

    /// Creates a [`ErrorKind::Forbidden`] error tagged with a specific SPA [`LoginCode`].
    #[must_use]
    pub const fn login(login_code: LoginCode, message: &'static str) -> Self {
        Self {
            kind: ErrorKind::Forbidden,
            message,
            login_code,
        }
    }

    /// Returns the error category.
    #[must_use]
    pub const fn kind(&self) -> ErrorKind {
        self.kind
    }

    /// Returns the user-safe display message.
    #[must_use]
    pub const fn message(&self) -> &'static str {
        self.message
    }

    /// Returns the SPA redirect code for sign-in failures.
    #[must_use]
    pub const fn login_code(&self) -> LoginCode {
        self.login_code
    }
}
