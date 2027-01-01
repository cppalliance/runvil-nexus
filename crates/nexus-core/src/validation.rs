//! Pure boundary validators shared by accounts, invitations, providers, and workspace features.

use std::net::IpAddr;

use base64::{Engine, engine::general_purpose::STANDARD};

use crate::error::{Error, Result};
use crate::types::{BundleFile, InferenceConfig, Profile, ProviderCredentials};

/// Normalizes and validates a DNS domain name without wildcards.
///
/// # Examples
/// ```
/// assert_eq!(
///     nexus_core::validate_domain(" CPPAlliance.org ").as_deref(),
///     Some("cppalliance.org")
/// );
/// assert_eq!(nexus_core::validate_domain("*.cppalliance.org"), None);
/// ```
#[must_use]
pub fn validate_domain(raw: &str) -> Option<String> {
    let s = raw.trim().to_ascii_lowercase();
    (s.len() <= 253
        && s.contains('.')
        && s.split('.').all(|part| {
            !part.is_empty()
                && part.len() <= 63
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        }))
    .then_some(s)
}

/// Extracts and validates the verified email domain from `profile`.
#[must_use]
pub fn verified_domain(profile: &Profile) -> Option<String> {
    let (user, host) = profile.email.as_deref()?.split_once('@')?;
    if !profile.verified
        || user.is_empty()
        || host != host.trim()
        || user.contains(char::is_whitespace)
    {
        return None;
    }
    validate_domain(host)
}

/// Normalizes and validates a domain approval rule (`example.org` or `*.example.org`).
///
/// When `adding` is `true`, rejects IP addresses and bare public suffixes.
/// When `adding` is `false`, keeps older rules removable even if the public suffix list changes.
#[must_use]
pub fn domain_rule(value: &str, adding: bool) -> Option<String> {
    let rule = value.trim().to_ascii_lowercase();
    let base = rule.strip_prefix("*.").unwrap_or(&rule);
    if validate_domain(base).as_deref() != Some(base) || rule.len() > 253 {
        return None;
    }
    if adding && (base.parse::<IpAddr>().is_ok() || psl::domain_str(base).is_none()) {
        return None;
    }
    Some(rule)
}

/// Builds literal domain lookup keys at label boundaries, most specific first.
///
/// # Examples
/// ```
/// assert_eq!(
///     nexus_core::domain_keys("a.b.cppalliance.org"),
///     vec!["a.b.cppalliance.org", "*.b.cppalliance.org", "*.cppalliance.org"]
/// );
/// ```
#[must_use]
pub fn domain_keys(host: &str) -> Vec<String> {
    let mut keys = vec![host.to_owned()];
    let mut rest = host;
    while let Some((_, parent)) = rest.split_once('.') {
        if !parent.contains('.') {
            break;
        }
        keys.push(format!("*.{parent}"));
        rest = parent;
    }
    keys
}

/// Validates and trims a member display name (1 to 80 non-control characters).
///
/// # Errors
/// Returns [`Error`] with [`crate::ErrorKind::BadRequest`] when the name is empty,
/// exceeds 80 Unicode scalar values, or contains control characters.
pub fn validate_display_name(raw: &str) -> Result<String> {
    let name = raw.trim();
    if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
        return Err(Error::bad("Choose a name of 1 to 80 characters."));
    }
    Ok(name.to_owned())
}

/// Normalizes and validates an ASCII email address for invitations or mail senders.
///
/// # Errors
/// Returns [`Error`] with [`crate::ErrorKind::BadRequest`] when the address is malformed.
pub fn validate_email(raw: &str) -> Result<String> {
    let value = raw.trim().to_ascii_lowercase();
    let Some((local, domain)) = value.split_once('@') else {
        return Err(Error::bad("Enter a valid email address."));
    };
    if value.len() > 254
        || !value.is_ascii()
        || local.is_empty()
        || local.contains(char::is_whitespace)
        || value.contains(['\r', '\n'])
        || validate_domain(domain).is_none()
    {
        return Err(Error::bad("Enter a valid email address."));
    }
    Ok(value)
}

/// Validates an uploaded 192×192 JPEG data URI for a member portrait.
///
/// # Errors
/// Returns [`Error`] with [`crate::ErrorKind::BadRequest`] when the payload is not a
/// valid 192×192 JPEG within 64 KiB.
pub fn validate_avatar_jpeg(data_uri: &str) -> Result<()> {
    let bytes = data_uri
        .strip_prefix("data:image/jpeg;base64,")
        .and_then(|s| STANDARD.decode(s).ok())
        .ok_or_else(|| Error::bad("Invalid picture."))?;
    if bytes.len() > 65_536 || !bytes.starts_with(&[255, 216, 255]) || !bytes.ends_with(&[255, 217])
    {
        return Err(Error::bad("Invalid picture size or format."));
    }
    let mut decoder = jpeg_decoder::Decoder::new(bytes.as_slice());
    decoder.set_max_decoding_buffer_size(192 * 192 * 4);
    decoder
        .read_info()
        .map_err(|_| Error::bad("Invalid picture."))?;
    if !decoder
        .info()
        .is_some_and(|i| i.width == 192 && i.height == 192)
    {
        return Err(Error::bad("Expected a 192 by 192 pixel photo."));
    }
    decoder
        .decode()
        .map_err(|_| Error::bad("Invalid picture."))?;
    Ok(())
}

/// Returns `true` when `value` is a safe HTTPS Google profile photo URL.
#[must_use]
pub fn validate_google_photo(value: &str) -> bool {
    value.len() < 2048
        && url::Url::parse(value).is_ok_and(|url| {
            url.scheme() == "https"
                && url.port().is_none()
                && url.username().is_empty()
                && url.password().is_none()
                && url
                    .host_str()
                    .is_some_and(|host| host.ends_with(".googleusercontent.com"))
        })
}

/// Validates a Markdown draft filename and UTF-8 body size.
///
/// # Errors
/// Returns [`Error`] with [`crate::ErrorKind::BadRequest`] if the filename has path
/// separators, control characters, wrong extension, or the body exceeds 1 MiB / has NUL bytes.
pub fn validate_markdown_document(name: &str, body: &str) -> Result<()> {
    let valid_ext = std::path::Path::new(name)
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"));
    if name.len() > 200
        || name.trim() != name
        || name.contains(['/', '\\'])
        || name.contains(char::is_control)
        || !valid_ext
    {
        return Err(Error::bad("Choose a Markdown filename up to 200 bytes."));
    }
    if body.len() > 1_048_576 || body.contains('\0') {
        return Err(Error::bad(
            "Use UTF-8 Markdown up to 1 MiB without binary data.",
        ));
    }
    Ok(())
}

/// Validates an incoming discussion or direct message payload.
///
/// # Errors
/// Returns [`Error`] with [`crate::ErrorKind::BadRequest`] if lengths are out of bounds
/// or a direct message (`key > 0`) includes a quotation.
pub fn validate_message_input(key: i32, operation: &str, body: &str, quote: &str) -> Result<()> {
    if body.trim().is_empty()
        || body.len() > 8000
        || quote.len() > 2000
        || operation.len() > 80
        || operation.is_empty()
        || (key > 0 && !quote.is_empty())
    {
        return Err(Error::bad("Check message and quote length."));
    }
    Ok(())
}

/// Validates provider credential shape for direct OAuth/OIDC configuration.
///
/// # Errors
/// Returns [`Error`] with [`crate::ErrorKind::BadRequest`] if the provider slug, client ID,
/// secret, or deployment origin constraints fail validation.
pub fn validate_provider_credentials(
    provider: &str,
    creds: &ProviderCredentials,
    local: bool,
) -> Result<()> {
    let id = &creds.client_id;
    if id.is_empty()
        || id.len() > 256
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b))
        || creds.client_secret.trim().is_empty()
        || creds.client_secret.len() > 16384
    {
        return Err(Error::bad("Enter a client ID and its secret."));
    }
    match provider {
        "google-oauth2" if !id.ends_with(".apps.googleusercontent.com") => {
            Err(Error::bad("Use a Google Web application client ID."))
        }
        "apple" if local => Err(Error::bad("Apple requires a public HTTPS return URL.")),
        "facebook" if !id.bytes().all(|b| b.is_ascii_digit()) => {
            Err(Error::bad("The Meta App ID must be numeric."))
        }
        "github" | "google-oauth2" | "apple" | "windowslive" | "facebook" => Ok(()),
        _ => Err(Error::bad("Unknown provider.")),
    }
}

/// Validates an SMTP hostname, port, and non-empty credentials.
///
/// # Errors
/// Returns [`Error`] with [`crate::ErrorKind::BadRequest`] when host, port, or credentials are invalid.
pub fn validate_mail_host(host: &str, port: u16, username: &str, password: &str) -> Result<()> {
    if host.parse::<IpAddr>().is_ok()
        || !host.contains('.')
        || !host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-".contains(&b))
        || !matches!(port, 465 | 587)
        || username.is_empty()
        || password.is_empty()
    {
        return Err(Error::bad(
            "Check the mail server name, port and credentials.",
        ));
    }
    Ok(())
}

/// Validates a GitHub App manifest conversion code before embedding it in a URL path.
///
/// # Errors
/// Returns [`Error`] with [`crate::ErrorKind::BadRequest`] if the code contains unexpected characters.
pub fn validate_github_code(code: &str) -> Result<()> {
    if code.is_empty()
        || code.len() > 256
        || !code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
    {
        return Err(Error::bad("GitHub setup failed."));
    }
    Ok(())
}

/// Validates and trims a shared bundle display name (1 to 120 non-control characters).
///
/// # Errors
/// Returns [`Error`] with [`crate::ErrorKind::BadRequest`] when the bundle name is empty or too long.
pub fn validate_bundle_name(raw: &str) -> Result<String> {
    let name = raw.trim();
    if name.is_empty() || name.chars().count() > 120 || name.chars().any(char::is_control) {
        return Err(Error::bad("Choose a bundle name of 1 to 120 characters."));
    }
    Ok(name.to_owned())
}

/// Validates a relative file path inside a shared bundle (no root prefix, no `..`, no control chars).
///
/// # Errors
/// Returns [`Error`] with [`crate::ErrorKind::BadRequest`] when the path is unsafe or malformed.
pub fn validate_bundle_path(raw: &str) -> Result<String> {
    let normalized = raw.trim().replace('\\', "/");
    if normalized.is_empty()
        || normalized.len() > 200
        || normalized.starts_with('/')
        || normalized.ends_with('/')
        || normalized.contains("//")
        || normalized.contains(char::is_control)
        || normalized
            .split('/')
            .any(|part| part == "." || part == "..")
    {
        return Err(Error::bad("Use clean relative filenames inside a bundle."));
    }
    Ok(normalized)
}

/// Validates a bundle file set (1 to 16 unique UTF-8 files, up to 256 KiB each, 1 MiB total).
///
/// # Errors
/// Returns [`Error`] with [`crate::ErrorKind::BadRequest`] on empty lists, duplicates, binary NULs, or size overflow.
pub fn validate_bundle_files(files: &[BundleFile]) -> Result<Vec<BundleFile>> {
    if files.is_empty() || files.len() > 16 {
        return Err(Error::bad("Include between 1 and 16 files in a bundle."));
    }
    let mut seen = std::collections::BTreeSet::new();
    let mut total = 0usize;
    let mut cleaned = Vec::with_capacity(files.len());
    for file in files {
        let path = validate_bundle_path(&file.path)?;
        if !seen.insert(path.clone()) {
            return Err(Error::bad("Duplicate filename inside bundle."));
        }
        if file.body.len() > 262_144 || file.body.contains('\0') {
            return Err(Error::bad(
                "Use UTF-8 text files up to 256 KiB without binary data.",
            ));
        }
        total = total.saturating_add(file.body.len());
        if total > 1_048_576 {
            return Err(Error::bad("Bundle total size must stay within 1 MiB."));
        }
        cleaned.push(BundleFile {
            path,
            body: file.body.replace("\r\n", "\n"),
        });
    }
    Ok(cleaned)
}

/// Validates a patch or commit title and optional description.
///
/// # Errors
/// Returns [`Error`] with [`crate::ErrorKind::BadRequest`] when title or description violates bounds.
pub fn validate_patch_meta(title: &str, description: &str) -> Result<(String, String)> {
    let t = title.trim();
    let d = description.trim();
    if t.is_empty() || t.chars().count() > 140 || t.chars().any(char::is_control) {
        return Err(Error::bad("Enter a patch title of 1 to 140 characters."));
    }
    if d.chars().count() > 1000 {
        return Err(Error::bad(
            "Shorten the patch description to 1000 characters.",
        ));
    }
    Ok((t.to_owned(), d.to_owned()))
}

/// Validates an admin-configured OpenAI-compatible inference endpoint before saving.
///
/// # Errors
/// Returns [`Error`] with [`crate::ErrorKind::BadRequest`] when URL scheme, model, or limits are invalid.
pub fn validate_inference_config(cfg: &InferenceConfig, allow_local_http: bool) -> Result<()> {
    let parsed = url::Url::parse(cfg.base_url.trim())
        .map_err(|_| Error::bad("Enter a valid HTTPS inference base URL."))?;
    let is_loopback = matches!(parsed.host_str(), Some("localhost" | "127.0.0.1"));
    let scheme_ok = parsed.scheme() == "https"
        || (allow_local_http && is_loopback && parsed.scheme() == "http");
    if !scheme_ok || parsed.username() != "" || parsed.password().is_some() {
        return Err(Error::bad("Use an HTTPS inference base URL."));
    }
    let model = cfg.model.trim();
    if model.is_empty() || model.len() > 120 || model.chars().any(char::is_control) {
        return Err(Error::bad("Enter a model name."));
    }
    if cfg.api_key.trim().is_empty() || cfg.api_key.len() > 512 {
        return Err(Error::bad("Enter an API key."));
    }
    if cfg.daily_limit == 0 || cfg.daily_limit > 5000 {
        return Err(Error::bad("Set a daily limit between 1 and 5000."));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn domain_matching() {
        assert_eq!(
            domain_rule(" *.CppAlliance.ORG ", true).as_deref(),
            Some("*.cppalliance.org")
        );
        assert_eq!(
            domain_keys("a.b.cppalliance.org"),
            [
                "a.b.cppalliance.org",
                "*.b.cppalliance.org",
                "*.cppalliance.org"
            ]
        );
        assert_eq!(domain_keys("cppalliance.org"), ["cppalliance.org"]);
        for invalid in [
            "*",
            "*.*.example.org",
            "*example.org",
            "*. example.org",
            "a.*.example.org",
            "*.co.uk",
            "*.github.io",
            "192.0.2.1",
            "*.org",
        ] {
            assert!(domain_rule(invalid, true).is_none(), "{invalid}");
        }
        assert_eq!(
            validate_domain(" CPPAlliance.org ").as_deref(),
            Some("cppalliance.org")
        );
        for s in [
            "*.com",
            "a@b.org",
            "test",
            "test..com",
            "-example.org",
            "x.com.",
        ] {
            assert!(validate_domain(s).is_none());
        }
    }

    #[test]
    fn markdown_import_limits() {
        assert!(validate_markdown_document("Draft.MD", "λ").is_ok());
        for name in ["../draft.md", "a\\b.md", "draft.pdf", "a.md\n"] {
            assert!(validate_markdown_document(name, "").is_err());
        }
        assert!(validate_markdown_document("a.md", "\0").is_err());
        assert!(validate_markdown_document("a.md", &"x".repeat(1_048_577)).is_err());
    }

    #[test]
    fn google_photo_url_policy() {
        assert!(validate_google_photo(
            "https://lh3.googleusercontent.com/a/photo"
        ));
        assert!(!validate_google_photo("http://lh3.googleusercontent.com/a"));
        assert!(!validate_google_photo("https://example.com/a"));
    }
}
