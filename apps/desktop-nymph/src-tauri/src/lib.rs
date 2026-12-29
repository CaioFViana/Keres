mod media;
mod notify;
mod open;
mod paths;
mod vault;

use tauri::{AppHandle, Manager as _, WebviewUrl, WebviewWindowBuilder};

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

/// Navigation policy, ported from the Electron shell's `isInAppNavigation`: only the app's own
/// asset origin may navigate in-window. Anything else is refused, and http(s) addresses leave
/// for the system browser instead of stranding the person in a window with no address bar.
fn navigation_policy(url: &tauri::Url) -> bool {
    let is_app_origin = url.scheme() == "tauri"
        || url.host_str() == Some("tauri.localhost")
        || url.scheme() == "about";
    if is_app_origin {
        return true;
    }
    if open::is_external_browser_url(url.as_str()) {
        if let Err(error) = open::open_url(url.as_str()) {
            eprintln!("[keres-desktop] could not open external link: {error}");
        }
    }
    false
}

fn focus_running_instance(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        window.unminimize().ok();
        window.show().ok();
        window.set_focus().ok();
    }
}

#[cfg(feature = "spike-probe")]
fn run_opfs_probe(app: &AppHandle) {
    crate::probe::run(app.clone());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be the first plugin: a second launch focuses this instance instead of
        // starting another one (the Electron shell's requestSingleInstanceLock).
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_running_instance(app);
        }))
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
    use std::time::Duration;
    use tauri::{AppHandle, Manager as _};

    /// The spike probe, driven from Rust: registers the worker test in the page, then polls
    /// its result. See `probe/README.md` for the Windows measurements this produced.
    const PROBE_START_JS: &str = include_str!("probe_start.js");

    pub fn run(handle: AppHandle) {
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(4));
            let Some(window) = handle.get_webview_window("main") else {
                return;
            };
            window.eval(PROBE_START_JS).ok();
            let result_path = std::env::temp_dir().join("keres-opfs-probe.json");
            for _ in 0..30 {
                std::thread::sleep(Duration::from_secs(2));
                if eval_string(&window, "String(window.__probeDone)").contains("true") {
                    let result =
                        eval_string(&window, "JSON.stringify(window.__probeResult)");
                    std::fs::write(&result_path, result).ok();
                    break;
                }
            }
            handle.exit(0);
        });
    }
}

/// Runs one JS expression and waits briefly for its callback value (spike probe only).
#[cfg(feature = "spike-probe")]
fn eval_string(window: &tauri::WebviewWindow, expr: &str) -> String {
    use std::time::Duration;
    let (tx, rx) = std::sync::mpsc::channel();
    let _ = window.eval_with_callback(format!("String({expr})"), move |result| {
        let _ = tx.send(format!("{result:?}"));
    });
    rx.recv_timeout(Duration::from_secs(5))
        .unwrap_or_else(|_| "TIMEOUT".into())
}
