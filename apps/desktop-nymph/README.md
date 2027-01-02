# Keres Desktop Nymph

The Tauri port of [apps/desktop](../desktop): the same client web export, served from the OS
WebView by a small Rust binary instead of a bundled Chromium. The Electron shell stays in place
while parity is established; screenshots for the showcase keep using it.

## How it maps to the Electron shell

| Electron (`apps/desktop`) | Nymph (`apps/desktop-nymph`) |
|---|---|
| `app://` protocol serving `../client/dist` (COOP/COEP, SPA fallback) | Tauri asset protocol over the same export, COOP/COEP via `app.security.headers` and `Document-Isolation-Policy` via `on_web_resource_request`; deep-route fallback verified by the spike probe |
| `media:*` IPC (paths confined to the media root) | Rust commands in `src/media.rs` + `src/paths.rs`, same confinement rules, atomic writes |
| `auth:*` IPC + `safeStorage` vault file | Rust commands in `src/vault.rs` over the OS keychain (`keyring` crate); the pair is one JSON secret per server |
| `notify:show` + click focuses window | Rust command in `src/notify.rs` (`notify-rust`); click-to-focus is best-effort per OS |
| External links via `shell.openExternal/openPath` | Navigation guard in `src/lib.rs` + `src/open.rs` (http/https only, opened by the OS) |
| `requestSingleInstanceLock` | `tauri-plugin-single-instance` (first plugin registered) |

The client needs no Tauri awareness: an initialization script (`BRIDGE_JS` in `src/lib.rs`)
defines the same `window.keresMedia` / `keresAuth` / `keresNotify` globals the Electron preload
exposes, backed by `invoke()`. Token reads are already asynchronous in the client
(`TokenVault.get`), so nothing on the client had to change.

## Running

From the repository root, `bun run desktop-nymph:start` runs the shell and
`bun run desktop-nymph:package` builds the bundles; the workspace is wired into the
root `typecheck`/`lint`/`test`/`test:report`/`version:set`/`release:check` runs like
every other package.

```sh
bun install
bun run --cwd apps/desktop-nymph start      # build the client export + the shell, then run it
bun run --cwd apps/desktop-nymph build      # release bundles under src-tauri/target/release/bundle
bun run --cwd apps/desktop-nymph test       # cargo test
bun run --cwd apps/desktop-nymph typecheck  # cargo check
```

`KERES_MEDIA_DIR` overrides the media root (same convention as the Electron shell's tests).

## Mobile targets

The same project also targets Android and iOS (Tauri 2), following the staged plan in
[docs/audits/keres-nymph-mobile.md](../../docs/audits/keres-nymph-mobile.md). Desktop-only shell
pieces (single-instance, window focus, keyring vault, `notify-rust`, host command opening) are
`cfg(desktop)` gated. The bridge contract (`window.keresMedia` / `keresAuth` / `keresNotify`) does
not change; until the mobile adapters land, mobile reports secure storage unavailable and
notifications/opening return no-op/error results.

Android is initialized: `src-tauri/gen/android` holds the generated Gradle project (minSdk 24),
committed because its native manifest, resources and plugins are part of the shell. Build a debug
or release APK with `bun run --cwd apps/desktop-nymph android:build:debug` / `android:build`; it
uses the installed Android SDK/NDK and Rust Android targets. iOS initialization needs a macOS host
and is deferred until the Android probe and adapters are settled.

Android WebView does not report cross-origin isolation from COOP/COEP alone (it runs one shared
renderer per app, so there is no process isolation to promise). The shell therefore also adds
`Document-Isolation-Policy: isolate-and-require-corp` to its responses and, in `MainActivity.kt`,
opts the app's own
`http://tauri.localhost` origin into the `androidx.webkit` 1.18
`Profile#setCrossOriginIsolatedAllowlist` API when the installed WebView supports it. The
allowlist feature landed in stable WebView 153, and that is what makes `SharedArrayBuffer`
available to the client's synchronous SQLite web driver; on an older WebView (the API 36 and
37.2 emulator images still ship WebView 134 and 149) the client stops on a retryable
startup-error screen instead of staying on "Loading application" forever.

CI exercises Android on every change: `nymph-android` in `.github/workflows/ci.yml` builds the
debug APK with the real client export, and `nymph-android-probe` builds the x86_64 probe APK and
runs it twice on a GitHub-hosted emulator, uploading the probe result JSON (see
[probe/README.md](probe/README.md)). The probe job runs the API 38 beta image
(`system-image-api-level: 38.0-beta2`, `google_apis_ps16k`) because it carries WebView 157; it
can move back to a stable image once that ships WebView 153 or newer. Both jobs use the shared
`.github/actions/setup-android` composite, which pins Java 17, the Android SDK packages
(`platforms;android-37.0`, `build-tools;36.1.0`, `ndk;27.1.12297006`) and the Rust Android
targets instead of relying on what the runner image happens to carry.

The tag workflows (`dev-build.yml` and `release.yml`) build signed release APK + AAB artifacts in
`desktop-nymph-android`, reusing the Android keystore secrets already configured for the React
Native mobile job (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_PASSWORD`). The workflow writes the gitignored
`src-tauri/gen/android/keystore.properties` for Gradle; without that file a local release build
stays unsigned and debug builds are unaffected.

## Known differences in v1

- **No custom CSP.** A hand-written `security.csp` breaks the client boot in this WebView:
  Tauri appends a nonce to `style-src` (nullifying `'unsafe-inline'`, which blocks React Native
  Web's dynamically created stylesheet), and a strict `script-src` refuses CanvasKit's
  WebAssembly. The shipped config sets only COOP/COEP (plus the builder's
  `Document-Isolation-Policy`) and no CSP — the same posture as the Electron shell, whose renderer
  is equally local-only with locked navigation.
- **No data migration.** The Electron profile (OPFS state, `safeStorage` vault file) and the
  Tauri profile are separate worlds. Switching shells means logging in again; stories that only
  exist locally on one shell do not cross over. By design for now.
- **SQLite stays in WebView OPFS.** The client still opens `keres.db`, but Nymph runs the web
  export, so `expo-sqlite` uses its web driver (`wa-sqlite` + OPFS), not the native SQLite file
  the React Native app opens. The probe measured that it survives relaunch (6 GiB quota on CI),
  but the storage belongs to the WebView: clearing the app's WebView data or WebView eviction can
  remove it, and `navigator.storage.persist()` is refused. Server-synced stories recover through
  sync; local-only stories need an export backup. v1 has no native SQLite driver or backup mirror
  because the client data layer is synchronous (`drizzle-orm/expo-sqlite`) while Tauri's `invoke`
  is asynchronous; swapping it would need a synchronous native bridge.
- **Dev flow embeds the export.** There is no `devUrl` and no dev server: `scripts/start.ts`
  builds the client export and the cargo binary (which embeds it), then runs the binary — the
  same shape as the Electron shell's `start`. (`tauri dev` without a devUrl loads a dead
  `http://localhost:1420`: a black window. Don't.) COOP/COEP headers only exist on the built
  app's asset responses, never on a dev server.
- **Bundle targets differ.** Windows ships NSIS + a copied portable exe (CI stages it); Linux
  ships AppImage + deb + Flatpak (the Flatpak unpacks the deb CI builds first — see
  `flatpak/me.keres.desktop.yaml`). Everything is unsigned until certificates exist, same as
  the Electron builds.
- **Linux/macOS WebView support is spike-gated.** Windows (WebView2) is measured working —
  see [probe/README.md](probe/README.md). macOS and especially Linux (WebKitGTK) still need
  that probe run on real machines before those builds can be called done.

## OPFS spike

`probe/` + the `spike-probe` Cargo feature hold the harness that measured the WebView
capabilities the SQLite driver needs. Rerun instructions and results: [probe/README.md](probe/README.md).
