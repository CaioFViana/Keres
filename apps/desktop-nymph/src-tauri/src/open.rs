use std::path::Path;

#[cfg(desktop)]
use std::process::Command;

/// Whether `raw` is an http(s) address that may leave the app for the system browser.
///
/// Keres desktop is an app's window, not a browser: only `http`/`https` leave - any other
/// scheme (`file:`, `tauri:`, and especially things like `javascript:`) is refused, so a link
/// cannot become a way to make the operating system run something. Ported from the Electron
/// shell's `isExternalBrowserUrl`.
pub fn is_external_browser_url(raw: &str) -> bool {
    // No URL parser dependency: scheme up to the first ':' must be http/https and the
    // remainder must start with "//" followed by a non-empty host.
    let Some((scheme, rest)) = raw.split_once(':') else {
        return false;
    };
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return false;
    }
    let Some(after_slashes) = rest.strip_prefix("//") else {
        return false;
    };
    !after_slashes.is_empty()
        && !after_slashes.starts_with('/')
        && !after_slashes.chars().next().is_some_and(|c| c.is_whitespace())
}

/// Opens an http(s) URL in the system browser. Refuses everything else before spawning.
pub fn open_url(raw: &str) -> Result<(), String> {
    if !is_external_browser_url(raw) {
        return Err(format!("Refusing to open non-http(s) URL: {raw}"));
    }
    spawn_opener(raw)
}

/// Opens a local file with the OS default application for it.
pub fn open_path(path: &Path) -> Result<(), String> {
    spawn_opener(&path.to_string_lossy())
}

#[cfg(desktop)]
fn spawn_opener(target: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        // rundll32's FileProtocolHandler takes the verbatim string; no shell is involved,
        // so spaces or quotes in a path cannot become extra arguments.
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", target])
            .spawn()
            .map_err(|e| format!("Could not open {target}: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Could not open {target}: {e}"))?;
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Could not open {target}: {e}"))?;
    }
    Ok(())
}

/// Mobile has no desktop opener; external links and files move to the system share/intent
/// handling in the mobile adapter stage instead of spawning a host command.
#[cfg(mobile)]
fn spawn_opener(target: &str) -> Result<(), String> {
    Err(format!(
        "Opening {target} outside the app is not available on mobile yet."
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_http_and_https_leave_the_app() {
        assert!(is_external_browser_url("https://example.com/story"));
        assert!(is_external_browser_url("http://localhost:3000/x"));
        assert!(!is_external_browser_url("file:///etc/passwd"));
        assert!(!is_external_browser_url("javascript:alert(1)"));
        assert!(!is_external_browser_url("tauri://localhost/index.html"));
        assert!(!is_external_browser_url("https:example.com"));
        assert!(!is_external_browser_url(""));
        assert!(!is_external_browser_url("not a url"));
        // Scheme casing is not a loophole in either direction, and a host that is only
        // slashes or spaces is no host at all.
        assert!(is_external_browser_url("HTTPS://example.com/story"));
        assert!(!is_external_browser_url("https://"));
        assert!(!is_external_browser_url("https:// example.com"));
    }

    #[test]
    fn open_url_refuses_other_schemes() {
        assert!(open_url("file:///etc/passwd").is_err());
        assert!(open_url("javascript:alert(1)").is_err());
    }
}
