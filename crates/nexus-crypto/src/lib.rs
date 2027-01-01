//! Installation-owned AEAD sealing, CSPRNG tokens, and SHA-256 digests.
//!
//! ## Invariants
//! - Tier 1 (service): depends only on `nexus-core` within the workspace.
//! - The installation encryption key lives on disk outside PostgreSQL and is never overwritten if corrupted.
//! - Sealed payloads bind their ciphertext to the caller-supplied AAD label (for example a provider name or `smtp`).

use std::env;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use nexus_core::{Error, Result};
use rand::{RngCore, rngs::OsRng};
use ring::aead::{self, Aad, LessSafeKey, Nonce};
use serde::Serialize;
use serde::de::DeserializeOwned;
use sha2::{Digest, Sha256};

/// Installation-owned AES-256-GCM sealing key.
pub struct SealingKey(LessSafeKey);

impl std::fmt::Debug for SealingKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SealingKey([redacted])")
    }
}

impl SealingKey {
    /// Creates a sealing key from raw 32-byte key material (intended for tests).
    ///
    /// # Errors
    /// Returns [`Error`] if the underlying cipher rejects the key length.
    pub fn from_raw(bytes: &[u8; 32]) -> Result<Self> {
        let key = aead::UnboundKey::new(&aead::AES_256_GCM, bytes)
            .map_err(|_| Error::bad("Invalid sealing key."))?;
        Ok(Self(LessSafeKey::new(key)))
    }

    /// Loads or atomically initializes `providers.key` inside `NEXUS_STATE_DIR` (default `.local`).
    ///
    /// # Errors
    /// Returns an error if the directory cannot be created, key creation fails, or an existing key is corrupt.
    pub fn load_default() -> anyhow::Result<Self> {
        let dir = PathBuf::from(env::var("NEXUS_STATE_DIR").unwrap_or_else(|_| ".local".into()));
        Self::load_in(&dir)
    }

    /// Loads or atomically initializes `providers.key` inside `dir`.
    ///
    /// Concurrent startups converge on one complete key via atomic `persist_noclobber`.
    /// Never overwrites an existing damaged key.
    ///
    /// # Errors
    /// Returns an error if I/O fails or the existing key file does not contain 32 bytes.
    pub fn load_in(dir: &Path) -> anyhow::Result<Self> {
        fs::create_dir_all(dir)?;
        let path = dir.join("providers.key");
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
        Ok(Self(LessSafeKey::new(key)))
    }

    /// Serializes `value` as JSON and seals it with AES-256-GCM bound to `context` as AAD.
    ///
    /// # Errors
    /// Returns [`Error`] if JSON serialization or AEAD encryption fails.
    pub fn seal<T: Serialize>(&self, value: &T, context: &str) -> Result<Vec<u8>> {
        let mut bytes =
            serde_json::to_vec(value).map_err(|_| Error::bad("Invalid credentials."))?;
        let mut nonce = [0; 12];
        OsRng.fill_bytes(&mut nonce);
        self.0
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(nonce),
                Aad::from(context.as_bytes()),
                &mut bytes,
            )
            .map_err(|_| Error::bad("Could not protect credentials."))?;
        bytes.extend_from_slice(&nonce);
        Ok(bytes)
    }

    /// Decrypts and deserializes a payload previously sealed with [`Self::seal`] under `context`.
    ///
    /// # Errors
    /// Returns [`Error`] if authentication fails, the key changed, `context` mismatches, or JSON is invalid.
    pub fn open<T: DeserializeOwned>(&self, context: &str, mut bytes: Vec<u8>) -> Result<T> {
        let bad = || Error::bad("Restore the installation key or configure this provider again.");
        let nonce = bytes.split_off(bytes.len().checked_sub(12).ok_or_else(bad)?);
        let data = self
            .0
            .open_in_place(
                Nonce::try_assume_unique_for_key(&nonce).map_err(|_| bad())?,
                Aad::from(context.as_bytes()),
                &mut bytes,
            )
            .map_err(|_| bad())?;
        serde_json::from_slice(data).map_err(|_| bad())
    }
}

/// Generates a 256-bit URL-safe base64 token from OS randomness (43 characters, no padding).
#[must_use]
pub fn secret() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Computes the raw SHA-256 digest of `value` for storing session, setup, and invitation tokens.
#[must_use]
pub fn hash(value: &str) -> Vec<u8> {
    Sha256::digest(value.as_bytes()).to_vec()
}

#[cfg(test)]
mod tests {
    use super::*;
    use nexus_core::ProviderCredentials;

    #[test]
    fn key_is_stable_and_corruption_is_not_overwritten() -> anyhow::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("providers.key");
        SealingKey::load_in(dir.path())?;
        let original = fs::read(&path)?;
        SealingKey::load_in(dir.path())?;
        assert_eq!(fs::read(&path)?, original);
        fs::write(&path, b"partial")?;
        assert!(SealingKey::load_in(dir.path()).is_err());
        assert_eq!(fs::read(path)?, b"partial");
        Ok(())
    }

    #[test]
    fn credentials_are_bound_to_provider() {
        let key = SealingKey::from_raw(&[7; 32]).unwrap();
        let data = ProviderCredentials {
            client_id: "test".into(),
            client_secret: "fixture".into(),
            team_id: String::new(),
            key_id: String::new(),
        };
        let blob = key.seal(&data, "github").unwrap();
        assert!(
            key.open::<ProviderCredentials>("facebook", blob.clone())
                .is_err()
        );
        assert_eq!(
            key.open::<ProviderCredentials>("github", blob)
                .unwrap()
                .client_secret,
            "fixture"
        );
    }

    #[test]
    fn secret_is_43_url_safe_chars() {
        let token = secret();
        assert_eq!(token.len(), 43);
        assert!(
            token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        );
    }
}
