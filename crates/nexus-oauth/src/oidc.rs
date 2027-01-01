//! OIDC broker discovery, authorization URL generation, and ID-token verification.

use std::env;
use std::sync::Arc;

use nexus_core::{
    Error, GOOGLE_ISSUER, GOOGLE_PROVIDER, Profile, ProviderCredentials, Result,
    validate_google_photo,
};
use openidconnect::{
    AuthType, AuthorizationCode, ClientId, ClientSecret, CsrfToken, IssuerUrl, Nonce,
    OAuth2TokenResponse, PkceCodeChallenge, PkceCodeVerifier, RedirectUrl, Scope, TokenResponse,
    core::{CoreAuthenticationFlow, CoreClient, CoreProviderMetadata, CoreUserInfoClaims},
};

use crate::{http_client, redirect_uri, runtime_secret};

/// Configured OIDC client metadata for either an external broker or a direct provider.
#[derive(Clone)]
pub struct Broker {
    issuer: IssuerUrl,
    client: ClientId,
    secret: ClientSecret,
    redirect: RedirectUrl,
    http: reqwest::Client,
}

impl std::fmt::Debug for Broker {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Broker")
            .field("issuer", &self.issuer.as_str())
            .field("client", &self.client.as_str())
            .field("redirect", &self.redirect.as_str())
            .finish_non_exhaustive()
    }
}

/// Output of starting an authorization flow before persisting the attempt in PostgreSQL.
#[derive(Debug, Clone)]
pub struct AuthorizationStart {
    /// Destination authorization URL for the browser redirect.
    pub url: String,
    /// OAuth CSRF state parameter whose SHA-256 digest is stored server-side.
    pub state: String,
    /// OIDC nonce verified against the returned ID token.
    pub nonce: String,
    /// PKCE code verifier sent during code exchange.
    pub verifier: String,
}

impl Broker {
    /// Loads optional external OIDC broker settings from `OIDC_ISSUER`, `OIDC_CLIENT_ID`, and `OIDC_CLIENT_SECRET`.
    ///
    /// # Errors
    /// Returns an error if broker settings are partially set or enabled alongside `demo` local test mode.
    pub fn load_from_env(origin: &str, demo: bool) -> anyhow::Result<Option<Self>> {
        let get = |key: &str| env::var(key).unwrap_or_default();
        let (issuer, client, key) = (
            get("OIDC_ISSUER"),
            get("OIDC_CLIENT_ID"),
            get("OIDC_CLIENT_SECRET"),
        );
        let unset = issuer.is_empty() && client.is_empty() && key.is_empty();
        anyhow::ensure!(
            !demo || unset,
            "Turn off local testing before configuring a registration broker"
        );
        if unset {
            return Ok(None);
        }
        anyhow::ensure!(
            issuer.starts_with("https://")
                && issuer.ends_with('/')
                && !client.is_empty()
                && !key.is_empty(),
            "Set the HTTPS broker issuer, client and secret together"
        );
        Ok(Some(Self {
            issuer: IssuerUrl::new(issuer)?,
            client: ClientId::new(client),
            secret: ClientSecret::new(key),
            redirect: RedirectUrl::new(format!("{origin}/auth/callback"))?,
            http: http_client().map_err(|_| anyhow::anyhow!("TLS initialization failed"))?,
        }))
    }

    async fn metadata(&self) -> Result<CoreProviderMetadata> {
        CoreProviderMetadata::discover_async(self.issuer.clone(), &self.http)
            .await
            .map_err(|_| Error::bad("Could not reach the configured sign-in service."))
    }
}

fn resolve(
    origin: &str,
    configured: Option<&Arc<Broker>>,
    provider: &str,
    creds: Option<ProviderCredentials>,
) -> Result<Arc<Broker>> {
    if let Some(broker) = configured {
        return Ok(Arc::clone(broker));
    }
    let bad = || Error::bad("Invalid provider configuration.");
    let creds = creds.ok_or_else(bad)?;
    let issuer = match provider {
        GOOGLE_PROVIDER => GOOGLE_ISSUER,
        "windowslive" => {
            "https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0"
        }
        "apple" => "https://appleid.apple.com",
        _ => return Err(bad()),
    };
    Ok(Arc::new(Broker {
        issuer: IssuerUrl::new(issuer.to_owned()).map_err(|_| bad())?,
        secret: ClientSecret::new(runtime_secret(&creds, provider)?),
        client: ClientId::new(creds.client_id),
        redirect: RedirectUrl::new(redirect_uri(origin, false, provider)).map_err(|_| bad())?,
        http: http_client()?,
    }))
}

/// Discovers OIDC metadata and builds an authorization URL with PKCE, CSRF state, and nonce.
///
/// # Errors
/// Returns [`Error`] if provider configuration is invalid or discovery fails.
pub async fn start_oidc(
    origin: &str,
    configured: Option<&Arc<Broker>>,
    provider: &str,
    creds: Option<ProviderCredentials>,
    link: bool,
) -> Result<AuthorizationStart> {
    let direct = configured.is_none();
    let broker = resolve(origin, configured, provider, creds)?;
    let client = CoreClient::from_provider_metadata(
        broker.metadata().await?,
        broker.client.clone(),
        Some(broker.secret.clone()),
    )
    .set_redirect_uri(broker.redirect.clone());

    let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
    let mut request = client
        .authorize_url(
            CoreAuthenticationFlow::AuthorizationCode,
            CsrfToken::new_random,
            Nonce::new_random,
        )
        .add_scope(Scope::new("email".into()));

    if direct && provider == "apple" {
        request = request.add_extra_param("response_mode", "form_post");
    } else {
        request = request
            .set_pkce_challenge(challenge)
            .add_scope(Scope::new("profile".into()));
        if direct {
            request = request.add_extra_param("prompt", "select_account");
        } else {
            request = request.add_extra_param("connection", provider.to_owned());
            if link {
                request = request.add_extra_param("prompt", "login");
            }
        }
    }

    let (url, state, nonce) = request.url();
    Ok(AuthorizationStart {
        url: url.to_string(),
        state: state.secret().clone(),
        nonce: nonce.secret().clone(),
        verifier: verifier.secret().clone(),
    })
}

/// Exchanges an OIDC authorization code, verifies the ID token and nonce, and builds a [`Profile`].
///
/// # Errors
/// Returns [`Error`] with [`nexus_core::ErrorKind::Forbidden`] when token exchange or verification fails.
pub async fn exchange_oidc(
    origin: &str,
    configured: Option<&Arc<Broker>>,
    provider: &str,
    creds: Option<ProviderCredentials>,
    code: String,
    verifier: String,
    nonce: String,
) -> Result<Profile> {
    let fail = || Error::denied("Login failed.");
    let direct = configured.is_none();
    let broker = resolve(origin, configured, provider, creds)?;
    let client = CoreClient::from_provider_metadata(
        broker.metadata().await?,
        broker.client.clone(),
        Some(broker.secret.clone()),
    )
    .set_redirect_uri(broker.redirect.clone())
    .set_auth_type(AuthType::RequestBody);

    let exchange = client
        .exchange_code(AuthorizationCode::new(code))
        .map_err(|_| fail())?;
    let exchange = if direct && provider == "apple" {
        exchange
    } else {
        exchange.set_pkce_verifier(PkceCodeVerifier::new(verifier))
    };
    let token = exchange
        .request_async(&broker.http)
        .await
        .map_err(|_| fail())?;
    let jwt = token.id_token().ok_or_else(fail)?;
    let claims = jwt
        .claims(&client.id_token_verifier(), &Nonce::new(nonce))
        .map_err(|_| fail())?;
    let subject = claims.subject().as_str().to_owned();
    if subject.is_empty() || (!direct && !subject.starts_with(&format!("{provider}|"))) {
        return Err(fail());
    }
    let email = claims.email().map(|e| e.as_str().to_owned());
    let name = claims
        .name()
        .and_then(|n| n.get(None))
        .map(|n| n.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Nexus member")
        .chars()
        .take(80)
        .collect();
    let mut picture = claims
        .picture()
        .and_then(|v| v.get(None))
        .map(|v| v.as_str().to_owned())
        .filter(|v| v.starts_with("https://") && v.len() < 2048);

    if direct && provider == GOOGLE_PROVIDER {
        if picture.is_none() {
            let info: std::result::Result<CoreUserInfoClaims, _> = client
                .user_info(token.access_token().clone(), Some(claims.subject().clone()))
                .map_err(|_| fail())?
                .request_async(&broker.http)
                .await;
            picture = info
                .ok()
                .and_then(|profile| profile.picture()?.get(None).map(|p| p.as_str().to_owned()));
        }
        picture = picture.filter(|s| validate_google_photo(s));
    }

    Ok(Profile {
        issuer: broker.issuer.as_str().to_owned(),
        subject,
        provider: provider.to_owned(),
        name,
        email: email.clone(),
        verified: email.is_some() && claims.email_verified() == Some(true),
        picture,
    })
}
