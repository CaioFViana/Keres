use tauri::AppHandle;

#[cfg(desktop)]
use tauri::Manager as _;

/// Shows an OS notification for the digest the client center assembles, mirroring the Electron
/// shell's `notify:show`: an empty title is a quiet `false`, never an error — the center decides
/// what is worth saying before it asks. Clicking the notification focuses the running window
/// (restored if minimized), which only the host process can do; that part is best-effort per OS
/// (Windows toast activation needs the installed app's identity, so a portable/dev build may
/// show the toast without the click doing anything).
#[cfg(desktop)]
#[tauri::command]
pub async fn notify_show(app: AppHandle, title: String, body: String) -> bool {
    let title = title.trim().to_string();
    let body = body.trim().to_string();
    if title.is_empty() {
        return false;
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut notification = notify_rust::Notification::new();
        notification.summary(&title).body(&body);
        // System.AppUserModel.ID for the Windows toast identity. notify-rust exposes app_id
        // only on Windows (it sets the AUMID there; other platforms have no equivalent call),
        // so the call is gated or Linux/macOS builds do not compile.
        #[cfg(target_os = "windows")]
        notification.app_id("me.keres.desktop");
        notification.action("default", "Open Keres");
        match notification.show() {
            Ok(handle) => {
                let focus_app = app.clone();
                handle.wait_for_action(move |action| {
                    if action == "default" {
                        let value = focus_app.clone();
                        let _ = focus_app.run_on_main_thread(move || {
                            if let Some(window) = value.get_webview_window("main") {
                                window.unminimize().ok();
                                window.show().ok();
                                window.set_focus().ok();
                            }
                        });
                    }
                });
                true
            }
            Err(error) => {
                eprintln!("[keres-desktop] notification failed: {error}");
                false
            }
        }
    })
    .await
    .unwrap_or(false)
}

/// Mobile notification adapter placeholder until the official notification plugin replaces the
/// desktop-only `notify-rust` path.
#[cfg(mobile)]
#[tauri::command]
pub async fn notify_show(_app: AppHandle, _title: String, _body: String) -> bool {
    false
}
