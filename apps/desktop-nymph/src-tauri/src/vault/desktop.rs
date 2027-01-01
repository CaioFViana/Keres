use std::sync::OnceLock;

/// Keychain service name: the bundle identifier the Electron shell encrypted under, kept so the
/// two shells are recognizably the same app to the OS keychain UI.
const SERVICE: &str = "me.keres.desktop";

static SECURE_STORAGE_AVAILABLE: OnceLock<bool> = OnceLock::new();

fn entry(server_id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, server_id).map_err(|e| format!("Keychain unavailable: {e}"))
}

fn probe_secure_storage() -> bool {
    let Ok(entry) = keyring::Entry::new(SERVICE, "__keres_availability_probe__") else {
        return false;
    };
    if entry.set_password("probe").is_err() {
        return false;
    }
    let available = entry.get_password().is_ok();
    entry.delete_credential().ok();
    available
}

pub fn available() -> bool {
    *SECURE_STORAGE_AVAILABLE.get_or_init(probe_secure_storage)
}

pub fn read(server_id: &str) -> Result<Option<String>, String> {
    match entry(server_id)?.get_password() {
        Ok(serialized) => Ok(Some(serialized)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("Could not read the stored token: {e}")),
    }
}

pub fn write(server_id: &str, serialized: &str) -> Result<(), String> {
    entry(server_id)?
        .set_password(serialized)
        .map_err(|e| format!("Could not store the token in the system keychain: {e}"))
}

pub fn remove(server_id: &str) -> Result<(), String> {
    match entry(server_id)?.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Could not delete the stored token: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Touches the real OS keychain. Ignored by default; run with
    /// `cargo test live_keyring -- --ignored` on a machine with a logged-in desktop session.
    #[test]
    #[ignore]
    fn live_keyring_round_trip() {
        assert!(available());
        let entry = keyring::Entry::new(SERVICE, "__keres_test__").unwrap();
        entry.set_password("secret").unwrap();
        assert_eq!(entry.get_password().unwrap(), "secret");
        entry.delete_credential().unwrap();
        assert!(matches!(
            entry.get_password().unwrap_err(),
            keyring::Error::NoEntry
        ));
    }
}
