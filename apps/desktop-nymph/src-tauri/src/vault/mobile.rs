/// Mobile vault placeholder: the Android Keystore / iOS Keychain adapter is not wired yet, so
/// the bridge reports secure storage unavailable instead of keeping tokens in plaintext.
pub fn available() -> bool {
    false
}

pub fn read(_server_id: &str) -> Result<Option<String>, String> {
    Ok(None)
}

pub fn write(_server_id: &str, _serialized: &str) -> Result<(), String> {
    Err("Secure credential storage is unavailable on this device.".to_string())
}

pub fn remove(_server_id: &str) -> Result<(), String> {
    Ok(())
}
