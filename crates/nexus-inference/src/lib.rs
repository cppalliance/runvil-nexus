//! Outbound OpenAI-compatible chat completions for optional admin-enabled web inference.
//!
//! ## Invariants
//! - Tier 1 (service): depends only on `nexus-core` within the workspace.
//! - Never stores credentials or reads PostgreSQL; callers decrypt configuration and enforce daily quotas.
//! - Disables redirects, enforces a 45-second deadline, and returns redacted errors without upstream secrets.

use std::time::Duration;

use nexus_core::{Error, InferenceConfig, Result, validate_inference_config};
use serde::{Deserialize, Serialize};

/// Single chat message passed to an OpenAI-compatible completions endpoint.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ChatMessage {
    /// Message role (`system`, `user`, or `assistant`).
    pub role: String,
    /// Plaintext content for this turn.
    pub content: String,
}

#[derive(Deserialize)]
struct CompletionReply {
    choices: Vec<CompletionChoice>,
}

#[derive(Deserialize)]
struct CompletionChoice {
    message: CompletionMessage,
}

#[derive(Deserialize)]
struct CompletionMessage {
    content: Option<String>,
}

/// Submits a bounded chat-completion request to `config.base_url/chat/completions`.
///
/// # Errors
/// Returns [`Error`] if configuration is invalid, the network request fails or times out,
/// or the upstream provider returns an empty or non-success reply.
pub async fn complete(
    config: &InferenceConfig,
    messages: &[ChatMessage],
    allow_local_http: bool,
) -> Result<String> {
    validate_inference_config(config, allow_local_http)?;
    let endpoint = format!("{}/chat/completions", config.base_url.trim_end_matches('/'));
    let client = reqwest::ClientBuilder::new()
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Runvil-Nexus")
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|_| Error::bad("Unable to initialize HTTP client."))?;

    let response = client
        .post(endpoint)
        .bearer_auth(config.api_key.trim())
        .json(&serde_json::json!({
            "model": config.model.trim(),
            "messages": messages,
        }))
        .send()
        .await
        .map_err(|_| Error::bad("Could not reach the configured inference service."))?;

    if !response.status().is_success() {
        return Err(Error::bad(
            "Inference provider rejected the request. Check the API key, model, and balance.",
        ));
    }

    let parsed = response
        .json::<CompletionReply>()
        .await
        .map_err(|_| Error::bad("Unexpected response from inference provider."))?;

    let text = parsed
        .choices
        .into_iter()
        .find_map(|c| c.message.content)
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| Error::bad("Inference provider returned an empty reply."))?;

    Ok(text)
}
