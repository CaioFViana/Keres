# OPFS spike — results and how to rerun

The one question that decides whether the Tauri shell can replace Electron: does the OS WebView
support what `expo-sqlite`'s web driver needs — OPFS sync access handles in a worker, plus
`SharedArrayBuffer` (gated by COOP/COEP response headers, and on Android by
`Document-Isolation-Policy` plus the WebView allowlist) for its synchronous worker bridge?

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
which also never calls `storage.persist()`. The webview builder also adds
`Document-Isolation-Policy: isolate-and-require-corp` to app-protocol responses; desktop WebViews
ignore it, Android needs it for the allowlist mechanism described below.

## Measured on Android (emulator API 38.0-beta2, WebView 157.0.0.0), 2027-01-02

| Check | Result |
|---|---|
| `crossOriginIsolated` (COOP/COEP + `Document-Isolation-Policy` + WebView allowlist) | `true` |
| `typeof SharedArrayBuffer` | `"function"` |
| `navigator.storage.getDirectory` | `"function"` |
| `createSyncAccessHandle` (in a dedicated worker) | `"function"` |
| 12 MiB sync-handle write, first/last bytes | `actualSize` 12582912, all `0xab` |
| Relaunch persistence | `previousRunCount` 1 -> `wroteRunCount` 2 |
| Deep-route fetch | 200 `text/html`, COOP `same-origin`, COEP `require-corp`, DIP `isolate-and-require-corp`, no CSP |
| Storage estimate | quota 10 GiB (local emulator), 6 GiB (`6442450944`, CI job) |

The `nymph-android-probe` job passed on GitHub Actions on 2027-01-02 with the same API 38.0-beta2
image and WebView 157; its uploaded `android-result.json` confirms cross-origin isolation,
`SharedArrayBuffer`, the 12 MiB sync-handle write and relaunch persistence on CI.

The client's `keres.db` lives in this OPFS storage through `expo-sqlite`'s web driver, not in
Android's native SQLite directory. The second-run pass proves it survives a normal relaunch, not
that the origin is persistent: clearing the app's WebView data or WebView eviction removes it.
Server-synced stories recover through sync; local-only stories need an export backup. v1
intentionally adds no native SQLite driver or backup mirror (see
[../README.md](../README.md#known-differences-in-v1)).

The real client debug APK (not only the probe page) also boots on the same emulator to the
Welcome screen with `crossOriginIsolated: true` and `typeof SharedArrayBuffer === "function"`.
WebView 134 (API 36.1 emulator image) and WebView 149 (API 37.2 emulator image) return
`crossOriginIsolated: false` and `typeof SharedArrayBuffer: "undefined"` even though the DIP,
COOP and COEP headers are present: the allowlist feature is only in WebView 153 and newer. On
those WebViews the client takes the startup-error screen described above.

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

1. In `src-tauri/tauri.conf.json`, temporarily set `"frontendDist": "../probe"` (or pass
   `--config probe/tauri.probe.conf.json` to `tauri android build`, which does the same without
   editing the tracked config).
2. `cargo build --features spike-probe` (from `src-tauri/`).
3. Run `target/debug/keres-desktop-nymph.exe` twice. Each run writes
   `%TEMP%/keres-opfs-probe.json` (`$TMPDIR/keres-opfs-probe.json` elsewhere) and exits.
   The second run's `worker.previousRunCount` proves relaunch persistence.
4. Restore `"frontendDist": "../../client/dist"` afterwards.

## How to run on Android

From `apps/desktop-nymph`, build the x86_64 probe APK with the probe page embedded:

```sh
bunx tauri android build --debug --apk --target x86_64 --ci --features spike-probe --config probe/tauri.probe.conf.json
```

Start an emulator (or connect a device) visible to `adb`, then run:

```sh
bun run --cwd apps/desktop-nymph probe:android
```

Android WebView does not support cross-origin isolation from COOP/COEP alone. The shell's
`MainActivity.kt` allowlists `http://tauri.localhost` through the `androidx.webkit` 1.18
`Profile#setCrossOriginIsolatedAllowlist` API when the installed WebView advertises
`WebViewFeature.CROSS_ORIGIN_ISOLATED_ALLOWLIST`, and the asset responses carry
`Document-Isolation-Policy: isolate-and-require-corp`; together they turn on
`crossOriginIsolated` and `SharedArrayBuffer` for the app's own origin. This needs WebView 153
or newer; a WebView too old for the feature (such as the WebView 134/149 in the API 36/37.2
emulator images) fails the `crossOriginIsolated` check with the user agent and page diagnostics
in the result instead of hanging.

The script installs the APK, launches it twice, reads the probe result from the app's private
data file (`keres-opfs-probe.json`, via `adb shell run-as me.keres.desktop`), writes
`probe/android-result.json` and exits non-zero unless the policy headers, isolation,
`SharedArrayBuffer`, OPFS sync access handles, the 12 MiB round-trip, the bridge globals and
relaunch persistence all pass. When the probe cannot finish, the Rust side still writes a
diagnostic result (timeout, progress steps, page errors) and the runner fails fast if the app
process exits without writing the file, attaching the last logcat lines. The
`nymph-android-probe` CI job runs the same flow on a GitHub-hosted API 38 beta2 emulator
(WebView 157) and uploads the result artifact.
