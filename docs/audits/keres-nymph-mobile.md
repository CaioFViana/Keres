# Keres Nymph on mobile: Tauri Android/iOS feasibility

Findings from auditing `apps/desktop-nymph` (the Tauri desktop shell) against building a
lightweight Android/iOS version from the same technology. No code was changed for this
document; the recommendation is a probe-first spike, below.

## TL;DR

- **Yes, Tauri can target mobile.** Mobile (Android and iOS) has been part of stable Tauri 2
  since 2.0 (October 2024); the shell here already pins `@tauri-apps/cli` `^2` and builds its
  Rust library as `staticlib`/`cdylib`/`rlib`, which is the shape Tauri mobile links against.
- **Android is plausible as a v1.** Its WebView is Chromium-based, the same family that
  already passed the OPFS probe under WebView2 on Windows.
- **iOS is gated on one measured unknown:** embedded `WKWebView` reportedly caps a single
  OPFS file at 10 MiB. The client's SQLite file sits in OPFS, so a story database past that
  size would fail outright. This must be measured on a real device before any iOS commitment.
- **The Rust shell's desktop pieces do not carry over as-is:** the keychain vault
  (`keyring` crate, desktop backends only), `notify-rust`, the single-instance plugin and the
  window-focus code all need mobile replacements or `cfg` gating. The JavaScript bridge
  contract (`window.keresMedia`/`keresAuth`/`keresNotify`) does not change.
- **Scope decides the risk.** Porting the full client export is a real app (and the only
  shape that clearly passes store review as more than a web wrapper). A read-only companion
  around the site/showcase is far cheaper but overlaps the PWA and invites App Store
  guideline 4.2 ("minimum functionality") rejection.
- **The code port is small; the capability risk is not in the code.** The hexagonal layout
  (screens → hooks → services → platform ports) already proved itself: the desktop shell
  serves the full export with zero client changes. What remains is swapping a handful of
  adapters — plus measuring three runtime unknowns (OPFS cap, eviction, WebView perf) that
  no architecture can fix. The correct build is therefore: extend this same Tauri project
  with mobile targets, probe first, swap only the adapters, keep the frontend intact.

## Where the desktop shell stands

`apps/desktop-nymph` is a Tauri 2 shell around the same client web export the Electron shell
serves: a small Rust binary, the OS WebView, and an initialization script (`BRIDGE_JS` in
`src/lib.rs`) that defines the `window.keresMedia` / `keresAuth` / `keresNotify` globals from
`invoke()` calls, so the client needed no Tauri awareness. Rust commands implement media
files (`src/media.rs`, `src/paths.rs`), the token vault over the OS keychain
(`src/vault.rs`), notifications (`src/notify.rs`) and external-link opening
(`src/open.rs`). Measured locally for this audit: the current exe is 17.3 MB and the client
web export is 25.4 MB across 48 files — the frontend, not the shell, dominates the size.

What the shell depends on, from the probe in `apps/desktop-nymph/probe/README.md`: the
client's SQLite web driver needs OPFS sync access handles in a dedicated worker plus
`SharedArrayBuffer` for its synchronous worker bridge, gated by COOP/COEP response headers
(already configured via `app.security.headers`). On Windows WebView2 (Chrome/159) every check
passed, including a 12 MiB sync-handle write and persistence across relaunch. macOS and
Linux were explicitly left unmeasured; mobile inherits that open question on two new engines.

## Tauri mobile, as it is

- **Targets:** Android (default `minSdkVersion` 24) and iOS (default deployment target iOS 15)
  have been stable targets since Tauri 2.0; `tauri android init/build` and `tauri ios init`
  generate the Gradle and Xcode projects. Mobile plugins are written in Kotlin/Swift against
  the Tauri plugin API, so native capabilities are reachable without leaving the ecosystem.
- **The webview is the OS one** — Android WebView (Chromium) and iOS `WKWebView` (WebKit),
  through the `wry` crate; there is no bundled browser, which is the whole size argument.
- **Official plugins with mobile support** include `notification` (local notifications,
  Android channels and runtime permission, iOS notification centre) and `store`; the
  encrypted-store plugin `stronghold` is listed with mobile support uncertain. Secure
  key storage on mobile is covered by community plugins backed by Android Keystore / iOS
  Keychain (several exist; maturity varies and would need vetting), or a small hand-written
  Kotlin/Swift plugin behind the existing bridge contract.

## The decisive layer: webview capabilities

| Need | Windows WebView2 | Android WebView | iOS WKWebView |
|---|---|---|---|
| OPFS (`getDirectory`) | measured yes | Chromium: yes | WebKit: yes (iOS 15.2+) |
| Sync access handle in a worker | measured yes | expected yes, unmeasured under Tauri's scheme | yes in workers; per-file cap reported at 10 MiB in embedded views |
| `SharedArrayBuffer` (COOP/COEP) | measured yes | expected yes with isolation headers, unmeasured | yes under isolation since iOS 15.2 (Safari); embedded custom-scheme behaviour unmeasured |
| Persistence across relaunch / eviction | measured yes | app-private data survives; WebView storage can be cleared by the OS under pressure | `persist()` reported denied on macOS; website data can be purged under storage pressure |

Three consequences specific to Keres:

1. **The 10 MiB question is existential for iOS.** If one OPFS file is capped at 10 MiB in
   `WKWebView`, any story database past that cannot be stored — the probe's 12 MiB write is
   exactly the test that decides it, and it has not been run in an Apple webview yet. Fallbacks
   (sharding the database, a non-OPFS driver mode) each cost offline guarantees the desktop
   shell currently relies on.
2. **Eviction is a data-loss story, not a crash.** On both mobile engines the OS may purge
   webview storage. The desktop posture already accepts `persist()` reporting false; on mobile
   that needs an explicit answer (sync-first design means server-held stories survive, local-only
   stories may not).
3. **No JIT on iOS** makes WebAssembly (SQLite driver, CanvasKit/Skia for the graphs)
   measurably slower than desktop. Acceptable for lists and reading; the character-relation
   graph and presence canvas are the perf-sensitive surfaces to spot-check.

## The Rust shell: what ports, what does not

| Piece | Mobile verdict |
|---|---|
| `staticlib`/`cdylib` crate types, `serde` commands | Already mobile-shaped; no change |
| `BRIDGE_JS` + `invoke_handler` command surface | Unchanged contract — the client cannot tell |
| `tauri-plugin-single-instance` | Desktop-only; gate out |
| Focus/unminimize window code (`src/lib.rs`) | Desktop-only; gate with `cfg` |
| `keyring` vault (`windows`/`apple`/`linux` features only) | **No mobile backend.** Replace with a Keystore/Keychain implementation (vetted community plugin or a small Kotlin/Swift plugin) behind the same `vault` commands |
| `notify-rust` | Desktop-only. Replace with official `tauri-plugin-notification` for local notifications; remote push (APNs/FCM) needs certificates and a server sender — out of scope for a lightweight v1 |
| `media.rs` path-confined file commands | Concept ports to app-private storage on both platforms; "open externally" becomes share-sheet/intent handling, and gallery picking follows scoped-storage rules instead of a media root path |
| Navigation guard + `open.rs` | Ports as-is |

## Why the hexagonal architecture keeps the code port small

The desktop shell is the proof, not a promise: it serves the **full** client export with
**zero client changes**, because every platform touch sits behind a port the screens never
see. The web build is already a first-class citizen — measured in this audit, 121
`isWebPlatform` / `isNativePlatform` branches across 53 client files, plus dedicated
platform-web services (the OPFS media store, the CJK font pack). Mobile inherits that
surface; it does not create it.

The ports a mobile target actually swaps are few and already isolated:

- the SQLite driver (`expo-sqlite` web implementation over OPFS — the probe's subject);
- `TokenVault` (backend behind the existing `window.keresAuth` contract — token reads were
  already asynchronous before Tauri existed);
- the media store and its Rust commands (same confinement contract, app-private roots);
- `notificationPort` (`window.keresNotify`; local notifications only in a v1);
- file delivery/picking (`deliverFile`, the document-picker pattern the import flows use).

What this architecture pointedly does **not** fix, because none of it is code structure:

1. **WebView capabilities.** A 10 MiB OPFS file cap or storage eviction under pressure is a
   property of the engine, not of any interface. The port can be swapped; the capability
   cannot be conjured.
2. **Performance.** No JIT on iOS, entry-level CPUs, and a synchronous SQLite driver on the
   JS thread (the same cost profile that made unbatched list queries freeze screens) —
   mitigated by the batching already done, never by layering.
3. **OS services the web cannot offer:** background sync and remote push. A webview shell
   syncs in the foreground, on mobile exactly as on desktop today.
4. **Distribution operations:** signing, provisioning, review — untouched by architecture.

So the honest estimate is: hairy if the iOS OPFS cap is real (the pain returns to the data
layer — sharding or a driver fallback — the one scenario that breaks the "small port"
property), otherwise a handful of adapters plus mobile CI. The probe decides which of those
two worlds this is.

## Build and distribution

- **Android:** `tauri android build` after `init` generates the Gradle project; CI needs the
  Android SDK/NDK and the Rust Android targets. Signing is a custody decision (upload key),
  and Play distribution wants an `.aab`. Sideloaded APKs avoid review but also avoid discovery.
- **iOS:** `tauri ios init` generates an Xcode project; builds require a Mac (in CI, a macOS
  runner), an Apple Developer Program membership, provisioning profiles and signing assets as
  CI secrets, plus TestFlight/App Store review on every release train. The existing React
  Native app already pays most of this cost — a second iOS binary doubles the review surface
  unless the scopes are deliberately disjoint.
- **Store review shape:** a full offline client export is a genuine app; a thin wrapper around
  hosted pages risks guideline 4.2 rejection. This is the strongest argument that "lightweight"
  should mean *the same app with fewer native dependencies*, not *fewer features*.

### Guideline 4.2, in Apple's words

Section 4.2 ("Minimum Functionality") of the App Store Review Guidelines opens:

> "Your app should include features, content, and UI that elevate it beyond a repackaged
> website. If your app is not particularly useful, unique, or 'app-like,' it doesn't belong
> on the App Store. If your App doesn't provide some sort of lasting entertainment value or
> adequate utility, it may not be accepted."

The standard rejection attached to it says the experience "is not sufficiently different from
a mobile browsing experience", is "similar to the general experience of using Safari", and
that adding iOS features such as push notifications, Core Location or sharing does not rescue
it. Item 4.2.2 extends the same idea to content apps: other than catalogs, apps should not
primarily be marketing materials, advertisements, web clippings, content aggregators or
collections of links.

For Keres the line is therefore practical, not legalistic: a mobile shell that only renders
the hosted site/showcase in a webview is the canonical 4.2 target, while the full client
export — local SQLite, offline editing, sync, canvas graphs, media — is a genuine app that
merely happens to render in a webview. Google Play has no exact equivalent gate, which is
another reason an Android-first v1 carries less distribution risk than an iOS-first one.

## Product shape: what would "lightweight" mean?

| Option | What it reuses | Main cost/risk |
|---|---|---|
| Full client export in Tauri mobile | Everything (dist + bridge) | iOS OPFS cap; Skia/graph perf on low-end devices; second mobile QA surface next to the React Native app (`me.keres.client`) |
| Read-only companion (site/showcase/news/packs from `apps/web`) | The web builds only; no OPFS database, no sync engine | Overlaps the PWA; App Store 4.2 risk; still needs signing/CI per platform |
| Capacitor over the same export | Same dist; mature mobile plugin ecosystem (secure storage, notifications, filesystem) | Another shell to maintain; no Rust story; plugin quality varies |
| PWA only | Nothing to build | iOS PWA limits (storage eviction, no real background sync, install friction) |
| Stay with the React Native app | Already shipping on both stores | Heavier runtime and build than a webview shell; the thing Nymph-on-mobile would be compared against |

Background execution deserves one explicit line: no webview shell syncs while the app is
closed. iOS background modes and Android WorkManager can wake native code, but the sync
engine lives in JavaScript — a Tauri mobile build syncs in the foreground only, which matches
how the desktop shell already behaves and must be said plainly in any scope decision.

## The correct way to build it

The lightweight goal is an experience as similar as possible without a heavy application —
the same app on a lighter runtime, not a smaller app. Given the architecture above, the
correct method is to extend this shell rather than create a new one. Swapping frameworks
does not help: Capacitor would hit the identical `WKWebView` OPFS limits while discarding a
Rust bridge that already works, and a read-only companion fails both the experience goal and
guideline 4.2. Forking screens per platform would destroy the property that makes the port
small. In phases:

1. **Probe first, product code after.** Run the existing OPFS probe on mobile: build the
   shell for Android (emulator, then a low-end physical device) and iOS (simulator, then a
   physical iPhone), and record `crossOriginIsolated`, sync-access-handle presence, the
   12 MiB write result (the iOS cap question) and relaunch persistence. Exit criterion:
   Android full pass; iOS pass, or a decided Android-only v1.
2. **Same Tauri project, new targets.** `tauri android init` / `tauri ios init` inside the
   desktop-nymph workspace — no new app, no new frontend. The crate already builds as
   `staticlib`/`cdylib`/`rlib`; the single-instance plugin and window-focus code are gated
   out with desktop `cfg`s and simply do not exist on mobile.
3. **Swap adapters behind the same commands.** Vault to Android Keystore / iOS Keychain
   (vetted community plugin or a small Kotlin/Swift plugin, same `vault` contract);
   notifications to the official notification plugin, local only in v1 (remote push needs
   APNs/FCM certificates and a server sender — deliberately out); media to app-private
   storage with share-sheet opening. The `BRIDGE_JS` surface the client speaks does not
   change, so screens, hooks and sync are untouched.
4. **Frontend intact.** The same client export ships; only measured mobile-viewport issues
   are fixed (keyboard handling, safe areas), through the platform branches that already
   exist. No feature forks, no reduced mobile feature set — reduced scope would both break
   the "similar experience" goal and walk into guideline 4.2.
5. **Android first, iOS conditional.** Android carries the lower distribution and webview
   risk. If the iOS OPFS cap is confirmed, iOS stays on the React Native app and the mobile
   Nymph ships Android-only — explicitly without database sharding or a driver fallback in
   v1, which are the only items that would touch the data layer.
6. **Position it honestly.** Same app, lightweight runtime, foreground-only sync — stated
   plainly, because no webview shell syncs in the background. The store identity (a new
   mobile id beside the React Native `me.keres.client`, or one replacing it) is decided
   before any submission, not after.

The vault, media and real-export boot checks fold into the same spike:
vault round-trip surviving relaunch behind the current commands; one gallery image picked,
written, read back and shared through app-private storage; cold start and one graph screen
on the low-end Android device, with per-platform bundle sizes measured. Only with those
numbers in hand does the port begin — as its own change, against the bridge contract.

## Verdict

Building Keres for Android/iOS with Tauri is technically open — the framework, the crate
shape and the bridge design all point the right way, and Android's Chromium webview is the
same family that already passed the desktop probe. The work is not the framework; it is
three measured unknowns (iOS OPFS file cap, mobile keychain route, low-end WebView
performance) and one product decision (full app vs companion, and how it coexists with the
React Native app that already ships on both stores). The probe that answers the first two
already exists in `apps/desktop-nymph/probe/` — running it on a phone and an iPhone is the
cheapest next step and should precede any porting code.
