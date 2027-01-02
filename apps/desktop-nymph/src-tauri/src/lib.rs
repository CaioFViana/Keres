mod media;
mod notify;
mod open;
mod paths;
mod vault;

use tauri::{WebviewUrl, WebviewWindowBuilder};

#[cfg(desktop)]
use tauri::{AppHandle, Manager as _};

/// The bridge the client already speaks to (`window.keresMedia`/`keresAuth`/`keresNotify`,
/// see `apps/client/src/services/platform-web/webMediaStore.ts` and `TokenVault.ts`), defined
/// before any page script runs so the client needs no Tauri awareness at all: the same globals
/// the Electron preload exposes, backed by `invoke` instead of `ipcRenderer`.
const BRIDGE_JS: &str = r#"
(() => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args ?? {});
  window.keresMedia = {
    writeBytes: (relativePath, bytes) =>
      invoke('media_write', { relativePath, bytes: Array.from(bytes) }),
    readBytes: async (relativePath) =>
      new Uint8Array(await invoke('media_read', { relativePath })),
    deleteFile: (relativePath) => invoke('media_delete_file', { relativePath }),
    deleteDirectory: (relativePath) => invoke('media_delete_directory', { relativePath }),
    listAllFiles: () => invoke('media_list_all'),
    openInOs: (relativePath) => invoke('media_open', { relativePath }),
  };
  window.keresAuth = {
    status: () => invoke('auth_status'),
    read: (serverId) => invoke('auth_read', { serverId }),
    write: (serverId, tokens) => invoke('auth_write', { serverId, tokens }),
    remove: (serverId) => invoke('auth_remove', { serverId }),
  };
  window.keresNotify = {
    show: (title, body) => invoke('notify_show', { title, body }),
  };
})();
"#;

/// Whether `url` is the app's own asset origin, ported from the Electron shell's
/// `isInAppNavigation` (`isTrustedRendererUrl` there): only that origin may navigate
/// in-window. The origin itself is the platform's own (`app://app` on Electron, the
/// `tauri:` asset scheme here) - the contract between the shells is the policy, not the
/// scheme. Behaviour is pinned by the unit tests below and mirrored in the Electron
/// shell's `security.test.ts`.
fn is_in_app_navigation(url: &tauri::Url) -> bool {
    url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost") || url.scheme() == "about"
}

/// Navigation policy: app-origin navigations proceed; http(s) addresses leave for the
/// system browser instead of stranding the person in a window with no address bar;
/// everything else is refused.
fn navigation_policy(url: &tauri::Url) -> bool {
    if is_in_app_navigation(url) {
        return true;
    }
    if open::is_external_browser_url(url.as_str()) {
        if let Err(error) = open::open_url(url.as_str()) {
            eprintln!("[keres-desktop] could not open external link: {error}");
        }
    }
    false
}

#[cfg(desktop)]
fn focus_running_instance(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        window.unminimize().ok();
        window.show().ok();
        window.set_focus().ok();
    }
}

#[cfg(feature = "spike-probe")]
fn run_opfs_probe(app: &tauri::AppHandle) {
    crate::probe::run(app.clone());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Must be the first plugin: a second launch focuses this instance instead of
    // starting another one (the Electron shell's requestSingleInstanceLock).
    // Single-instance is a desktop concept; mobile platforms own app lifecycle.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        focus_running_instance(app);
    }));
    builder
        .setup(|app| {
            let builder = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::App("index.html".into()),
            )
            .title("Keres")
            .inner_size(1280.0, 800.0)
            .min_inner_size(360.0, 560.0)
            .on_navigation(navigation_policy)
            // Android WebView opts an origin into cross-origin isolation with
            // androidx.webkit's allowlist, but still requires the document to send
            // Document-Isolation-Policy. Tauri's configured headers only cover COOP/COEP,
            // so add it here for every app-protocol response (desktop WebViews ignore it).
            .on_web_resource_request(|_request, response| {
                response.headers_mut().insert(
                    "document-isolation-policy",
                    tauri::http::HeaderValue::from_static("isolate-and-require-corp"),
                );
            })
            // The client's DocumentTitleSync keeps document.title in sync with the focused
            // screen ("Keres: Story Settings", badge-prefixed while unseen notifications pile
            // up). Electron mirrors that into the window title by default; Tauri does not, so
            // mirror it here or the window stays at the configured "Keres" forever.
            .on_document_title_changed(|window, title| {
                let _ = window.set_title(&title);
            })
            .initialization_script(BRIDGE_JS);
            #[cfg(feature = "spike-probe")]
            let builder = builder.initialization_script(
                "window.__probeErrors = []; window.addEventListener('error', (e) => window.__probeErrors.push(String(e.message || e.error || 'error'))); window.addEventListener('unhandledrejection', (e) => window.__probeErrors.push('rejection: ' + String(e.reason && e.reason.message ? e.reason.message : e.reason))); const __origError = console.error.bind(console); console.error = (...args) => { window.__probeErrors.push(args.map((a) => String(a && a.stack ? a.stack : a)).join(' ').slice(0, 500)); __origError(...args); };",
            );
            builder.build()?;
            #[cfg(feature = "spike-probe")]
            run_opfs_probe(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            media::media_write,
            media::media_read,
            media::media_delete_file,
            media::media_delete_directory,
            media::media_list_all,
            media::media_open,
            vault::auth_status,
            vault::auth_read,
            vault::auth_write,
            vault::auth_remove,
            notify::notify_show,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(feature = "spike-probe")]
mod probe {
    use super::eval_string;
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager as _};

    /// The spike probe, driven from Rust: registers the worker test in the page, then polls
    /// its result. See `probe/README.md` for the Windows measurements this produced.
    const PROBE_START_JS: &str = include_str!("probe_start.js");

    pub fn run(handle: AppHandle) {
        std::thread::spawn(move || {
            let result_path = probe_result_path(&handle);
            // Leave margin below the runner's 180s deadline for the app to start, write the
            // result and exit, even when eval callbacks are slow or never fire.
            let deadline = Instant::now() + Duration::from_secs(145);
            std::thread::sleep(Duration::from_secs(4));
            let mut window = None;
            while Instant::now() < deadline {
                if let Some(found) = handle.get_webview_window("main") {
                    window = Some(found);
                    break;
                }
                std::thread::sleep(Duration::from_secs(2));
            }
            let Some(window) = window else {
                eprintln!("[keres-probe] window 'main' was not found");
                let _ = std::fs::write(
                    &result_path,
                    r#"{"probeError":"window 'main' was not found"}"#,
                );
                handle.exit(0);
                return;
            };
            if let Err(error) = window.eval(PROBE_START_JS) {
                eprintln!("[keres-probe] eval failed: {error}");
            }
            let mut written = false;
            while Instant::now() < deadline {
                std::thread::sleep(Duration::from_secs(2));
                if eval_string(&window, "String(window.__probeDone)").contains("true") {
                    let result = eval_string(&window, "JSON.stringify(window.__probeResult)");
                    eprintln!(
                        "[keres-probe] done after polling: {}",
                        result.chars().take(200).collect::<String>()
                    );
                    if std::fs::write(&result_path, result).is_ok() {
                        written = true;
                    }
                    break;
                }
                // A reload between the initial eval and its commit replaces the window globals;
                // put the probe back into the new document instead of waiting out the timeout.
                if !eval_string(&window, "String(window.__probeStarted)").contains("true") {
                    if let Err(error) = window.eval(PROBE_START_JS) {
                        eprintln!("[keres-probe] re-inject failed: {error}");
                    }
                }
            }
            if !written {
                let diagnostic = eval_string(
                    &window,
                    "JSON.stringify({probeTimeout:true,probeDone:Boolean(window.__probeDone),probeStarted:Boolean(window.__probeStarted),probeProgress:window.__probeProgress??null,probeErrors:window.__probeErrors??null,probeResult:window.__probeResult??null,href:location.href,origin:location.origin,readyState:document.readyState})",
                );
                eprintln!(
                    "[keres-probe] timed out waiting for __probeDone: {}",
                    diagnostic.chars().take(500).collect::<String>()
                );
                let body = if serde_json::from_str::<serde_json::Value>(&diagnostic)
                    .map(|value| value.is_object())
                    .unwrap_or(false)
                {
                    diagnostic
                } else {
                    serde_json::json!({
                        "probeTimeout": true,
                        "probeDone": false,
                        "probeDiagnostic": diagnostic,
                    })
                    .to_string()
                };
                let _ = std::fs::write(&result_path, body);
            }
            handle.exit(0);
        });
    }

    /// Desktop builds keep writing to the temp directory. Mobile app sandboxes cannot rely on
    /// `std::env::temp_dir()`, so the probe lands in the app's private data directory where `adb`
    /// can read it through `run-as` on debug builds.
    #[cfg(desktop)]
    fn probe_result_path(_handle: &AppHandle) -> std::path::PathBuf {
        std::env::temp_dir().join("keres-opfs-probe.json")
    }

    #[cfg(mobile)]
    fn probe_result_path(handle: &AppHandle) -> std::path::PathBuf {
        match handle.path().app_data_dir() {
            Ok(dir) => {
                let _ = std::fs::create_dir_all(&dir);
                dir.join("keres-opfs-probe.json")
            }
            Err(_) => std::env::temp_dir().join("keres-opfs-probe.json"),
        }
    }
}

/// Runs one JS expression and waits briefly for its callback value (spike probe only).
#[cfg(feature = "spike-probe")]
fn eval_string(window: &tauri::WebviewWindow, expr: &str) -> String {
    use std::time::Duration;
    let (tx, rx) = std::sync::mpsc::channel();
    let _ = window.eval_with_callback(format!("String({expr})"), move |result| {
        let _ = tx.send(result);
    });
    let raw = rx
        .recv_timeout(Duration::from_secs(5))
        .unwrap_or_else(|_| "TIMEOUT".into());
    // WebView callbacks deliver the JSON serialization of the JS value. `JSON.stringify(...)`
    // returns a string, so unwrap that JSON string back to its text; otherwise the probe would
    // write a JSON string containing JSON instead of the object itself.
    match serde_json::from_str::<serde_json::Value>(&raw) {
        Ok(serde_json::Value::String(text)) => text,
        _ => raw,
    }
}

#[cfg(test)]
mod navigation_tests {
    use super::is_in_app_navigation;

    fn stays_in_app(raw: &str) -> bool {
        is_in_app_navigation(&raw.parse().expect("a URL"))
    }

    /// The Electron shell's `security.test.ts`, adapted to this platform's asset origin:
    /// only the app's own origin navigates in-window, everything else leaves or is refused.
    #[test]
    fn only_the_app_origin_stays_in_window() {
        assert!(stays_in_app("tauri://localhost/index.html"));
        assert!(stays_in_app("https://tauri.localhost/index.html"));
        assert!(stays_in_app("about:blank"));
        assert!(!stays_in_app("https://example.com/story"));
        assert!(!stays_in_app("http://localhost:3000/"));
        assert!(!stays_in_app("file:///etc/passwd"));
        assert!(!stays_in_app("data:text/html,hi"));
    }
}
