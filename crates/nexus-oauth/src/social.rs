//! OAuth 2.0 providers (GitHub and Facebook) that return an API access token rather than an ID token.

use nexus_core::{Error, Profile, ProviderCredentials, Result};
use openidconnect::PkceCodeChallenge;
use reqwest::RequestBuilder;
use serde_json::Value;

use crate::{AuthorizationStart, http_client};

/// Builds a GitHub or Facebook OAuth 2.0 authorization URL with PKCE (for GitHub) and CSRF state.
///
/// # Errors
/// Returns [`Error`] if the built-in endpoint URL cannot be constructed.
pub fn authorize_social(
    provider: &str,
    client_id: &str,
    redirect: &str,
    state: String,
    nonce: String,
) -> Result<AuthorizationStart> {
    let github = provider == "github";
    let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
    let mut url = url::Url::parse(if github {
        "https://github.com/login/oauth/authorize"
    } else {
        "https://www.facebook.com/v27.0/dialog/oauth"
    })
    .map_err(|_| Error::bad("Invalid OAuth endpoint."))?;
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("client_id", client_id)
            .append_pair("redirect_uri", redirect)
            .append_pair("state", &state)
            .append_pair("response_type", "code");
        if github {
            q.append_pair("code_challenge", challenge.as_str())
                .append_pair("code_challenge_method", "S256")
                .append_pair("prompt", "select_account");
            // GitHub Apps use permissions from their manifest. OAuth Apps request a scope.
            if !client_id.starts_with("Iv") {
                q.append_pair("scope", "user:email");
            }
        } else {
            q.append_pair("scope", "email");
        }
    }
    Ok(AuthorizationStart {
        url: url.to_string(),
        state,
        nonce,
        verifier: verifier.secret().clone(),
    })
}

fn failed() -> Error {
    Error::denied("Provider authentication failed.")
}

async fn get_json(req: RequestBuilder) -> Result<Value> {
    let data = req
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|_| failed())?
        .error_for_status()
        .map_err(|_| failed())?
        .json::<Value>()
        .await
        .map_err(|_| failed())?;
    if data.get("error").is_some() {
        return Err(failed());
    }
    Ok(data)
}

/// Exchanges a GitHub or Facebook authorization code for an access token and fetches the user profile.
///
/// # Errors
/// Returns [`Error`] with [`nexus_core::ErrorKind::Forbidden`] when token exchange or profile lookup fails.
pub async fn exchange_social(
    provider: &str,
    config: &ProviderCredentials,
    redirect: &str,
    code: &str,
    verifier: &str,
    recipient: Option<&str>,
) -> Result<Profile> {
    let client = http_client()?;
    let github = provider == "github";
    let mut params = vec![
        ("client_id", config.client_id.as_str()),
        ("client_secret", config.client_secret.as_str()),
        ("redirect_uri", redirect),
        ("code", code),
    ];
    let req = if github {
        params.push(("code_verifier", verifier));
        client
            .post("https://github.com/login/oauth/access_token")
            .form(&params)
    } else {
        client
            .post("https://graph.facebook.com/v27.0/oauth/access_token")
            .form(&params)
    };
    let response = get_json(req).await?;
    let token = response["access_token"].as_str().ok_or_else(failed)?;
    let api = |url: &str| client.get(url).bearer_auth(token);
    let profile = get_json(api(if github {
        "https://api.github.com/user"
    } else {
        "https://graph.facebook.com/v27.0/me?fields=id,name,email,picture.type(large)"
    }))
    .await?;
    let subject = if github {
        profile["id"].as_u64().map(|id| id.to_string())
    } else {
        profile["id"].as_str().map(str::to_owned)
    }
    .filter(|s| !s.is_empty())
    .ok_or_else(failed)?;
    let mut email = profile["email"].as_str().map(str::to_owned);
    let mut email_verified = false;
    if github
        && let Ok(emails) = get_json(api("https://api.github.com/user/emails")).await
        && let Some(primary) = emails.as_array().and_then(|list| {
            list.iter().find(|v| {
                v["verified"] == true
                    && match recipient {
                        Some(expected) => v["email"]
                            .as_str()
                            .is_some_and(|addr| addr.eq_ignore_ascii_case(expected)),
                        None => v["primary"] == true,
                    }
            })
        })
        && let Some(address) = primary["email"].as_str()
    {
        email = Some(address.to_owned());
        email_verified = true;
    }
    let picture = if github {
        &profile["avatar_url"]
    } else {
        &profile["picture"]["data"]["url"]
    };
    Ok(Profile {
        issuer: if github {
            "https://github.com".into()
        } else {
            format!("https://www.facebook.com/{}", config.client_id)
        },
        subject,
        provider: provider.into(),
        name: profile["name"]
            .as_str()
            .or(profile["login"].as_str())
            .unwrap_or("Nexus member")
            .chars()
            .take(80)
            .collect(),
        email,
        verified: email_verified,
        picture: picture
            .as_str()
            .filter(|s| s.starts_with("https://") && s.len() < 2048)
            .map(str::to_owned),
    })
}
