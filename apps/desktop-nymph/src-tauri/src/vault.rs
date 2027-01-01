use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};

/// Keychain service name: the bundle identifier the Electron shell encrypted under, kept so the
/// two shells are recognizably the same app to the OS keychain UI.
pub(super) const SERVICE: &str = "me.keres.desktop";

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

#[cfg(desktop)]
use desktop as store;
#[cfg(mobile)]
use mobile as store;

static VAULT_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

pub(super) fn lock() -> std::sync::MutexGuard<'static, ()> {
    VAULT_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Server ids also become keychain account names; they cannot contain separators or paths.
fn assert_valid_server_id(server_id: &str) -> Result<(), String> {
    let valid = !server_id.is_empty()
        && server_id.len() <= 128
        && server_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if valid {
        Ok(())
    } else {
        Err("Invalid server identifier.".to_string())
    }
}

/// Whether the OS secure store can actually store a secret right now. Probed once and cached,
/// mirroring the Electron shell's `safeStorage.isEncryptionAvailable()` gate: when this is
/// false the vault refuses writes instead of keeping tokens in plaintext, and reads return
/// nothing (the tokens were never saved in that state either).
fn secure_storage_available() -> bool {
    store::available()
}

/// The token pair exactly as the client stores it; the pair is serialized as one JSON secret
/// per server, like the Electron vault's single encrypted blob per server.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenPair {
    pub access_token: String,
    pub refresh_token: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct AuthStatus {
    pub available: bool,
}

#[tauri::command]
pub async fn auth_status() -> AuthStatus {
    AuthStatus {
        available: tauri::async_runtime::spawn_blocking(secure_storage_available)
            .await
            .unwrap_or(false),
    }
}

#[tauri::command]
pub async fn auth_read(server_id: String) -> Result<Option<TokenPair>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock();
        assert_valid_server_id(&server_id)?;
        if !secure_storage_available() {
            return Ok(None);
        }
        match store::read(&server_id)? {
            Some(serialized) => serde_json::from_str(&serialized)
                .map(Some)
                .map_err(|e| format!("Stored token is unreadable: {e}")),
            None => Ok(None),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn auth_write(server_id: String, tokens: TokenPair) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock();
        assert_valid_server_id(&server_id)?;
        if tokens.access_token.is_empty() || tokens.refresh_token.is_empty() {
            return Err("Invalid token payload.".to_string());
        }
        if !secure_storage_available() {
            return Err(
                "Secure credential storage is unavailable on this device.".to_string(),
            );
        }
        let serialized =
            serde_json::to_string(&tokens).map_err(|e| format!("Could not encode token: {e}"))?;
        store::write(&server_id, &serialized)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn auth_remove(server_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock();
        assert_valid_server_id(&server_id)?;
        store::remove(&server_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn server_ids_must_be_plain_identifiers() {
        assert!(assert_valid_server_id("srv-1_ABC").is_ok());
        assert!(assert_valid_server_id("").is_err());
        assert!(assert_valid_server_id("../evil").is_err());
        assert!(assert_valid_server_id("a/b").is_err());
        assert!(assert_valid_server_id(&"x".repeat(129)).is_err());
    }

    #[test]
    fn token_pair_round_trips_as_camel_case_json() {
        let pair = TokenPair {
            access_token: "a".into(),
            refresh_token: "r".into(),
        };
        let json = serde_json::to_string(&pair).unwrap();
        assert_eq!(json, r#"{"accessToken":"a","refreshToken":"r"}"#);
        let back: TokenPair = serde_json::from_str(&json).unwrap();
        assert_eq!(back.access_token, "a");
    }
}
