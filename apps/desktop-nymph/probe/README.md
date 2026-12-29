# OPFS spike — results and how to rerun

The one question that decides whether the Tauri shell can replace Electron: does the OS WebView
support what `expo-sqlite`'s web driver needs — OPFS sync access handles in a worker, plus
`SharedArrayBuffer` (gated by COOP/COEP response headers) for its synchronous worker bridge?

## Measured on Windows (WebView2, Chrome/159), 2026-12-29

| Check | Result |
|---|---|
| `crossOriginIsolated` (with `app.security.headers` COOP/COEP) | `true` |
| `typeof SharedArrayBuffer` | `"function"` |
| `navigator.storage.getDirectory` | `"function"` |
| `createSyncAccessHandle` (in a dedicated worker) | `"function"` |
| 12 MiB file written/read through a sync access handle | exact size and bytes |
| State file survives quit + relaunch | yes (`previousRunCount` increments) |
| Deep client route (`/characters/<id>`) asset fetch | 200, `index.html`, COOP/COEP present |
| Bridges in the real client export | `keresMedia`/`keresAuth`/`keresNotify` present; `auth_status` → `{available: true}`; `media_list_all` → `[]` |
| OS keychain round-trip (`keyring` crate) | ok (`cargo test live_keyring -- --ignored`) |
| Client boot styles | A custom `security.csp` breaks the app twice: `script-src 'self'` refuses CanvasKit's WebAssembly compilation (blank window), and Tauri appends a nonce to `style-src`, which nullifies `'unsafe-inline'` and blocks every dynamically created `<style>` element (React Native Web's sheet stays empty — unstyled layout). Shipped config serves no CSP header (Electron parity); verified styled boot (`react-native-stylesheet` with 495 rules, Ionicons loaded) |

`persisted`/`persist()` report `false` on this origin — the same posture as the Electron shell,
which also never calls `storage.persist()`.

## Not yet measured (needs those machines)

- **macOS (WKWebView)**: sync access handle in a worker measured working by the Epicenter
  project in a real Tauri window; `persist()` denied there. The open question is a reported
  10 MiB per-file OPFS limit in embedded WKWebView (iOS context in the source) — rerun this
  probe on macOS and check `bigFile.actualSize` for the 12 MiB write.
- **Linux (WebKitGTK)**: another project measured `getDirectory` absent in WebKitGTK 605.1.15,
  the engine Tauri uses there. Rerun this probe in both the AppImage (system WebKitGTK) and
  the Flatpak (GNOME runtime pins the WebKitGTK version) before shipping Linux.

## How to rerun the probe

The probe is driven from Rust (`--features spike-probe` in `src/lib.rs` + `src/probe_start.js`)
because driving it through frontend `invoke` from a `<head>` script proved unreliable in this
harness. It needs the probe page as the frontend, so point `frontendDist` at this folder first:

1. In `src-tauri/tauri.conf.json`, temporarily set `"frontendDist": "../probe"`.
2. `cargo build --features spike-probe` (from `src-tauri/`).
3. Run `target/debug/keres-desktop-nymph.exe` twice. Each run writes
   `%TEMP%/keres-opfs-probe.json` (`$TMPDIR/keres-opfs-probe.json` elsewhere) and exits.
   The second run's `worker.previousRunCount` proves relaunch persistence.
4. Restore `"frontendDist": "../../client/dist"` afterwards.
