//! Outbound SMTP submission for invitation links and sender self-tests.
//!
//! ## Invariants
//! - Tier 1 (service): depends only on `nexus-core` within the workspace.
//! - Rejects raw SMTP replies from reaching callers so server details and credentials stay private.
//! - Enforces a 10-second transport timeout and a 30-second total submission deadline.

use std::time::Duration;

use lettre::{
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    transport::smtp::authentication::Credentials,
};
use nexus_core::{Error, MailConfig, Result, validate_mail_host};

/// Validates an email address with `lettre`'s parser in addition to [`nexus_core::validate_email`].
///
/// # Errors
/// Returns [`Error`] with [`nexus_core::ErrorKind::BadRequest`] when the address is invalid.
pub fn validate_smtp_address(raw: &str) -> Result<String> {
    let normalized = nexus_core::validate_email(raw)?;
    if normalized.parse::<lettre::Address>().is_err() {
        return Err(Error::bad("Enter a valid email address."));
    }
    Ok(normalized)
}

fn build_transport(config: &MailConfig) -> Result<AsyncSmtpTransport<Tokio1Executor>> {
    validate_mail_host(
        &config.host,
        config.port,
        &config.username,
        &config.password,
    )?;
    let invalid = || Error::bad("Check the mail server name, port and credentials.");
    let builder = match config.port {
        465 => AsyncSmtpTransport::<Tokio1Executor>::relay(&config.host),
        587 => AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&config.host),
        _ => return Err(invalid()),
    }
    .map_err(|_| invalid())?;
    Ok(builder
        .port(config.port)
        .timeout(Some(Duration::from_secs(10)))
        .credentials(Credentials::new(
            config.username.clone(),
            config.password.clone(),
        ))
        .build())
}

/// Sends a single self-test message to `config.from` to confirm SMTP credentials before saving.
///
/// # Errors
/// Returns [`Error`] if the configuration is invalid, times out, or is rejected by the mail relay.
pub async fn send_test(config: &MailConfig) -> Result<()> {
    deliver(
        config,
        &config.from,
        "Runvil Nexus sender test",
        "Your Nexus installation submitted this test using the invitation sender. Receiving this message confirms that mail reaches this inbox. Amazon SES sandbox restrictions may still apply to other recipients.".to_owned(),
    )
    .await
}

/// Submits a single plaintext email via TLS (`465`) or STARTTLS (`587`) within a 30-second deadline.
///
/// # Errors
/// Returns a user-safe [`Error`] describing authentication, SES, transient, or timeout failures.
pub async fn deliver(
    config: &MailConfig,
    recipient: &str,
    subject: &str,
    body: String,
) -> Result<()> {
    let invalid = || Error::bad("The sender or recipient address is invalid.");
    let message = Message::builder()
        .from(config.from.parse().map_err(|_| invalid())?)
        .to(recipient.parse().map_err(|_| invalid())?)
        .subject(subject)
        .body(body)
        .map_err(|_| invalid())?;
    let transport = build_transport(config)?;
    tokio::time::timeout(Duration::from_secs(30), transport.send(message))
        .await
        .map_err(|_| Error::bad("Mail server timed out. Check the server and port."))?
        .map_err(|e| {
            // Never return raw SMTP replies, which can include account information.
            if e.status().is_some_and(|c| c.to_string() == "535") {
                return Error::bad(
                    "Authentication failed. Check the SMTP credentials or generate a new app password.",
                );
            }
            if config.host.ends_with(".amazonaws.com") && e.is_permanent() {
                return Error::bad(
                    "SES rejected the message. Check sender verification, region, sandbox recipients and sending permission.",
                );
            }
            if e.is_transient() {
                return Error::bad(
                    "The mail service temporarily refused this message. Check sending limits or try later.",
                );
            }
            Error::bad(
                "SMTP submission failed. Check the sender, recipient, TLS connection and mail service.",
            )
        })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_ip_and_unsupported_ports() {
        let cfg = MailConfig {
            host: "192.0.2.1".into(),
            port: 465,
            username: "u".into(),
            password: "p".into(),
            from: "a@example.org".into(),
        };
        assert!(build_transport(&cfg).is_err());

        let bad_port = MailConfig {
            host: "smtp.example.org".into(),
            port: 25,
            ..cfg
        };
        assert!(build_transport(&bad_port).is_err());
    }
}
