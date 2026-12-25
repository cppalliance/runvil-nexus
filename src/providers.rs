//! Installation-owned credentials. The encryption key lives outside PostgreSQL.
use crate::{App, Error, Result, auth, users};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::HeaderMap,
    response::Redirect,
};
use rand::{RngCore, rngs::OsRng};
use ring::aead::{self, Aad, LessSafeKey, Nonce};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::Write,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

pub(crate) fn load_key() -> anyhow::Result<LessSafeKey> {
    let dir = PathBuf::from(env::var("NEXUS_STATE_DIR").unwrap_or_else(|_| ".local".into()));
    key_in(&dir)
}

fn key_in(dir: &std::path::Path) -> anyhow::Result<LessSafeKey> {
    fs::create_dir_all(dir)?;
    let path = dir.join("providers.key");
    // Concurrent starts must converge on one complete key. Never replace a damaged key.
    if !path.try_exists()? {
        let mut file = tempfile::NamedTempFile::new_in(dir)?;
        let mut key = [0; 32];
        OsRng.fill_bytes(&mut key);
        file.write_all(&key)?;
        file.as_file().sync_all()?;
        if let Err(error) = file.persist_noclobber(&path)
            && error.error.kind() != std::io::ErrorKind::AlreadyExists
        {
            return Err(error.error.into());
        }
    }
    let key = aead::UnboundKey::new(&aead::AES_256_GCM, &fs::read(path)?)
        .map_err(|_| anyhow::anyhow!("Invalid providers.key"))?;
    Ok(LessSafeKey::new(key))
}

#[derive(Deserialize, Serialize)]
pub(crate) struct Credentials {
    pub(crate) client_id: String,
    pub(crate) client_secret: String,
    #[serde(default)]
    pub(crate) team_id: String,
    #[serde(default)]
    pub(crate) key_id: String,
}

impl Credentials {
    pub(crate) fn secret(&self, provider: &str) -> Result<String> {
        if provider != "apple" {
            return Ok(self.client_secret.clone());
        }
        let bad = || Error::bad("Check the Apple team ID, key ID and Sign in with Apple .p8 file.");
        if [&self.team_id, &self.key_id]
            .iter()
            .any(|s| s.len() != 10 || !s.bytes().all(|b| b.is_ascii_alphanumeric()))
        {
            return Err(bad());
        }
        let mut header = jsonwebtoken::Header::new(jsonwebtoken::Algorithm::ES256);
        header.kid = Some(self.key_id.clone());
        let iat = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| bad())?
            .as_secs();
        let key = jsonwebtoken::EncodingKey::from_ec_pem(self.client_secret.as_bytes())
            .map_err(|_| bad())?;
        jsonwebtoken::encode(&header,&json!({"iss":self.team_id,"iat":iat,"exp":iat+300,"aud":"https://appleid.apple.com","sub":self.client_id}),&key).map_err(|_|bad())
    }
}
pub(crate) fn seal(value: &impl Serialize, key: &LessSafeKey, provider: &str) -> Result<Vec<u8>> {
    let mut bytes = serde_json::to_vec(value).map_err(|_| Error::bad("Invalid credentials."))?;
    let mut nonce = [0; 12];
    OsRng.fill_bytes(&mut nonce);
    key.seal_in_place_append_tag(
        Nonce::assume_unique_for_key(nonce),
        Aad::from(provider.as_bytes()),
        &mut bytes,
    )
    .map_err(|_| Error::bad("Could not protect credentials."))?;
    bytes.extend_from_slice(&nonce);
    Ok(bytes)
}
pub(crate) fn open<T: serde::de::DeserializeOwned>(
    key: &LessSafeKey,
    provider: &str,
    mut bytes: Vec<u8>,
) -> Result<T> {
    let bad = || Error::bad("Restore the installation key or configure this provider again.");
    let nonce = bytes.split_off(bytes.len().checked_sub(12).ok_or_else(bad)?);
    let data = key
        .open_in_place(
            Nonce::try_assume_unique_for_key(&nonce).map_err(|_| bad())?,
            Aad::from(provider.as_bytes()),
            &mut bytes,
        )
        .map_err(|_| bad())?;
    serde_json::from_slice(data).map_err(|_| bad())
}

pub(crate) async fn read(app: &App, provider: &str) -> Result<(Option<Credentials>, i64)> {
    let (blob, generation): (Option<Vec<u8>>, i64) =
        sqlx::query_as("SELECT credentials,generation FROM providers WHERE name=$1 AND enabled")
            .bind(provider)
            .fetch_optional(&app.pool)
            .await?
            .ok_or(Error::denied("Sign-in unavailable."))?;
    if app.oidc.is_some() {
        return Ok((None, generation));
    }
    let blob = blob.ok_or(Error::bad("Set up this provider first."))?;
    Ok((
        Some(open::<Credentials>(&app.key, provider, blob)?),
        generation,
    ))
}

async fn store(
    app: &App,
    h: &HeaderMap,
    provider: &str,
    creds: Credentials,
    replace: bool,
) -> Result<()> {
    let actor = auth::admin(app, h).await?;
    if app.oidc.is_some() {
        return Err(Error::bad("This installation uses an external broker."));
    }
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
            return Err(Error::bad("Use a Google Web application client ID."));
        }
        "apple" if app.local => {
            return Err(Error::bad("Apple requires a public HTTPS return URL."));
        }
        "facebook" if !id.bytes().all(|b| b.is_ascii_digit()) => {
            return Err(Error::bad("The Meta App ID must be numeric."));
        }
        "github" | "google-oauth2" | "apple" | "windowslive" | "facebook" => (),
        _ => return Err(Error::bad("Unknown provider.")),
    }
    creds.secret(provider)?;
    let sealed = seal(&creds, &app.key, provider)?;
    let mut tx = app.pool.begin().await?;
    users::lock(&mut tx).await?;
    let n=sqlx::query("UPDATE providers SET credentials=$1,enabled=true,generation=generation+1 WHERE name=$2 AND ($3 OR credentials IS NULL)")
        .bind(sealed).bind(provider).bind(replace).execute(&mut *tx).await?.rows_affected();
    if n != 1 {
        return Err(Error::bad(
            "Already configured. Refresh to replace the credentials.",
        ));
    }
    users::audit(&mut tx, Some(actor), "Configured sign-in", provider).await?;
    tx.commit().await?;
    Ok(())
}

#[derive(Deserialize)]
pub(crate) struct Setup {
    #[serde(flatten)]
    credentials: Credentials,
    #[serde(default)]
    replace: bool,
}

pub(crate) async fn save(
    State(app): State<App>,
    Path(provider): Path<String>,
    h: HeaderMap,
    Json(input): Json<Setup>,
) -> Result<()> {
    store(&app, &h, &provider, input.credentials, input.replace).await
}

pub(crate) async fn manifest(State(app): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    auth::admin(&app, &h).await?;
    if app.oidc.is_some() {
        return Err(Error::bad("This installation uses an external broker."));
    }
    let state = auth::secret();
    sqlx::query("INSERT INTO github_setup(session_hash,state_hash) VALUES($1,$2) ON CONFLICT(session_hash) DO UPDATE SET state_hash=excluded.state_hash,expires=excluded.expires")
        .bind(auth::sid(&app,&h)).bind(auth::hash(&state)).execute(&app.pool).await?;
    // GitHub requires a webhook URL whenever hook_attributes is present,
    // even for an inactive hook. Sign-in needs no webhook.
    Ok(Json(json!({"state":state,"manifest":{
        "url":app.origin,"name":app.site.chars().take(34).collect::<String>(),
        "redirect_url":format!("{}/admin/github-return",app.origin),
        "callback_urls":[auth::redirect(&app,"github")],
        "public":true,"default_permissions":{"emails":"read"},"default_events":[]
    }})))
}

pub(crate) async fn finish_manifest(
    State(app): State<App>,
    h: HeaderMap,
    Query(q): Query<auth::Callback>,
) -> Redirect {
    let result = convert_manifest(&app, &h, q).await;
    Redirect::to(if result.is_ok() {
        "/admin?created=github"
    } else {
        "/admin?error=manifest"
    })
}
async fn convert_manifest(app: &App, h: &HeaderMap, q: auth::Callback) -> Result<()> {
    auth::admin(app, h).await?;
    let fail = || Error::bad("GitHub setup failed.");
    let code = q.code.ok_or_else(fail)?;
    if code.is_empty()
        || code.len() > 256
        || !code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
    {
        return Err(fail());
    }
    let n = sqlx::query(
        "DELETE FROM github_setup WHERE session_hash=$1 AND state_hash=$2 AND expires>now()",
    )
    .bind(auth::sid(app, h))
    .bind(auth::hash(&q.state.ok_or_else(fail)?))
    .execute(&app.pool)
    .await?
    .rows_affected();
    if n != 1 {
        return Err(fail());
    }
    let creds = auth::http()?
        .post(format!(
            "https://api.github.com/app-manifests/{code}/conversions"
        ))
        .send()
        .await
        .map_err(|_| fail())?
        .error_for_status()
        .map_err(|_| fail())?
        .json::<Credentials>()
        .await
        .map_err(|_| fail())?;
    store(app, h, "github", creds, false).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn key_is_stable_and_corruption_is_not_overwritten() -> anyhow::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("providers.key");
        key_in(dir.path())?;
        let original = fs::read(&path)?;
        key_in(dir.path())?;
        assert_eq!(fs::read(&path)?, original);
        fs::write(&path, b"partial")?;
        assert!(key_in(dir.path()).is_err());
        assert_eq!(fs::read(path)?, b"partial");
        Ok(())
    }

    #[test]
    fn credentials_are_bound_to_provider() {
        let key = LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM, &[7; 32]).unwrap());
        let data = Credentials {
            client_id: "test".into(),
            client_secret: "fixture".into(),
            team_id: String::new(),
            key_id: String::new(),
        };
        let blob = seal(&data, &key, "github").unwrap();
        assert!(open::<Credentials>(&key, "facebook", blob.clone()).is_err());
        assert_eq!(
            open::<Credentials>(&key, "github", blob)
                .unwrap()
                .client_secret,
            "fixture"
        );
    }
}
