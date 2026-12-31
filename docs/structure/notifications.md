# Notifications — unified plan across platforms

Status: **the plan of record** for notifications on every platform. It
supersedes the external-agent draft that motivated it and the implementation
log preserved in [docs/legacy/NOTIFICATIONS_PLAN.md](../legacy/NOTIFICATIONS_PLAN.md)
(history, not specification). Everything described as *today* below was
checked against the code; everything else is a phase still to build.

Notifications shipped in 1.11 as **Phase 0 (core + web)** and **Phase 1
(desktop)**. Mobile was deliberately ports-only. This document adapts the
hybrid sketch (foreground WebSocket, background delegation) to what Keres
actually does, and plans the remaining phases: **web push for the hosted
client** and **Android background delivery**, both with zero contracted
third parties (no Firebase project, no EAS, no Google account for the server
operator).

**Implementation status (2026-12-31):** Phases 2 and 3 are implemented —
summary route + push subscriptions/VAPID/wake gate on the server, hosted web
push, Android channels + periodic background summary check with the 1.11
previews fallback, persisted dedup checkpoints and the AppState lifecycle
swap. Phase 4's server half (UnifiedPush sender) shipped with Phase 2; the
native UnifiedPush connector plugin remains a device spike (§7, Phase 4).

## 1. What exists today (verified in code)

### The decision core — one, shared, platform-free

- `apps/client/src/services/notifications/notificationCenter.ts` —
  `NotificationCenter` accumulates per-category lines while the app is
  occluded and hands out a digest at flush. It knows no platform, transport
  or rendering. Rules: flush while focused **discards** instead of showing
  later; a revocation **cancels** the pending digest and is the only
  notification allowed to jump the window; category switches are re-checked
  at accumulation *and* at flush.
- `apps/client/src/services/notifications/notificationPort.ts` — the
  `NotificationAdapter` port (`notify`, `requestPermission`, `isOccluded`,
  and a future `registerPushEndpoint(serverId): Promise<string | null>`).
- `apps/client/src/hooks/notifications/useNotifications.ts` — the
  composition hook (mounted once in `SyncInitializer`): feeds the center from
  typed entity events, runs the digest timer (a setting: 5/10/15/20/30/60
  minutes, default 10), maintains the `(N)` title badge, and recomputes
  unfocused-story pendings at flush against the current pull cursor.
- `apps/client/src/hooks/notifications/probeKindCounts.ts` — News/Timeline
  counts are *probed* at flush (`limit=50` list reads per readable source),
  compared against device-only checkpoints. No server-side queue exists, by
  design (see §3).
- `apps/client/src/utils/ui/notificationSettings.ts` — one device-local JSON
  preference (`client_settings.notification_settings`): four category
  switches for all servers at once, `unfocusedStories` opt-in (default off),
  and the digest interval. It is **not synced** and the server never learns
  what was read — the same contract as the unseen stores.
- Settings UI: one global section in App Settings
  (`NotificationSettingsSection`); turning a category on is the user gesture
  the web adapter uses to ask permission.

### Categories and where their truth lives

| Category | Authoritative source today | Client checkpoint |
| --- | --- | --- |
| Stories | Server operation log + `GET /sync/pullpreviews` (`lastOperationVersion` per story) | Pull cursor `stories.lastServerSyncedLog` (persisted on the story row); pending = server version − cursor |
| News | `news_posts` (`kind=official`) on the server | `unseenNewsStore` (`seenAt`/`latestAt`/`baselined`, AsyncStorage) |
| Timeline | `news_posts` (`kind=user`) | `unseenTimelineStore` (same shape); probe narrowed to favourited authors/stories |
| Social | Friendships + story invitations read back by their sync services, which diff | Known-id sets in the hook; new ids accumulate |
| Messages | Server inbox (the only copy) | `unseenMessagesStore` + `MessageService.handleServerNudge` — **immediate and individual, deliberately outside the digest** |

Gating: Stories/Timeline only announce **favourited** stories or favourited
authors (`isNotifyWorthyWork`, re-asked at flush). News always announces
(official posts are the exception). The story-list pending badge and the open
story's sync toast are sync state, not notifications, and stay ungated.

### Transport today — one socket per server, nudges only

- Client: `ServerRealtimeService` (one WebSocket per configured server,
  started by `SyncInitializer` for the signed-in client's lifetime) — ticket
  via `POST /auth/ws-ticket`, heartbeat watchdog (server ticks every 30 s;
  75 s of silence ⇒ reconnect), fixed 5 s retry after a `/kerescheck` probe.
  Events are **nudges with no content authority**: `story.changed` (carries
  `maxOperationVersion` when the server knows it), `friendships.changed`,
  `story-invitations.changed`, `messages.changed`, `news.changed`,
  `story.access-revoked` (the one event that carries a reason), etc.
- Server: `RealtimeSessionService` over the in-memory `EventManager` bus.
  The bus **loses everything on restart and redelivers nothing** —
  deliberately. On every (re)connect the client therefore re-reads:
  friendships, invitations, messages, publications, story previews (emitted
  as `story_remote_changed` per preview), and requests a sync of the open
  story. This reconnect re-read *is* the gap sync; there is no separate
  "unread" endpoint and none is needed (see §4, ADR-02 adaptation).
- Sync cadence (Charon scheduler, host-bound in
  `apps/client/src/services/sync/`): 30 s normally, relaxed to 5 min while a
  socket is *proven* alive (`LIVE_SYNC_INTERVAL_MS`), 5 s retry offline.
  The digest window (default 10 min) sits comfortably above the live cadence,
  so by flush time the local database already holds what the digest
  summarizes.
- Server emit sites call `emitUserEvent` / `emitNewsChanged` from the
  `web-socket` module — the single seam §6 hooks into.

### Adapters today

| Flavor | Adapter | Lives while | Notes |
| --- | --- | --- | --- |
| Web (browser) | `WebNotificationAdapter` — `Notification` API + title badge | Tab open | Permission asked from the settings toggle only, never at startup |
| Desktop (Electron) | `DesktopNotificationAdapter` → preload `keresNotify` → `notify:show` IPC → main-process `Notification` (`apps/desktop/src/notifyIpc.ts`) | App open (focused-away or minimized) | Click focuses the running window. **No tray, no hide-on-close** — an explicit product decision; closing the window quits (macOS keeps the process, windowless) |
| Native (mobile) | `MobileNotificationAdapter` — **stub**: `notify`/`requestPermission` return `false`, `registerPushEndpoint` returns `null`; `isOccluded` reads `AppState` | — | In-app toasts and drawer dots only, exactly as before the port existed |
| Serverless web (GitHub Pages) | Title badge only | Tab open | No server features at all in this build; notifications stay in-page |

Flavor selection is by runtime detection in `notificationAdapters.ts`
(Electron bridge ⇒ desktop; web platform ⇒ browser; else native), the same
precedence the media store uses for its backends.

### Android today

- No push/background packages installed (no `expo-notifications`, no
  `expo-background-task` — the SDK 53+ successor of the deprecated
  `expo-background-fetch` — in `apps/client/package.json`),
  no `eas.json`, no committed `android/` project. The release workflow runs
  `expo prebuild --platform android` and builds with Gradle
  (`assembleRelease`/`bundleRelease`) — direct APK/AAB distribution, no
  store or cloud build service. Any native capability must therefore arrive
  as an **Expo config plugin** (`apps/client/plugins/`, precedent:
  `withCleartextTraffic.js`), never as committed native code.
- `app.json` declares the package `me.keres.client`; there is no
  notification channel/icon configuration yet.

### Web today — the service-worker constraint

- A service worker already exists: `apps/client/public/coi-sw.js`
  (cross-origin isolation for hosts that cannot send COOP/COEP), registered
  **only in the serverless build** (`crossOriginIsolation.ts`). The hosted
  client (`/client`, served by the API in `hostedClient.ts`) gets isolation
  headers from the server and registers no worker.
- `isHostedByApi()` marks the build that talks to exactly one server — the
  origin that served it, over an HttpOnly cookie session. This matters for
  push: a browser holds **one push subscription per service-worker
  registration**, bound to one VAPID key. Multi-server web (a local
  `expo start --web` build) cannot hold one subscription per server.

## 2. Architecture — Keres's hexagonal shape, applied

Keres is not textbook clean architecture all the way down; it is a layered
client (`db → services → hooks/state → screens/components`, enforced by
`test/architecture/layering.test.ts`) with ports at the seams that vary by
platform, and a generic sync engine (`packages/charon`) that receives policy
through ports and knows no Keres vocabulary. Notifications fit exactly
there — most of the pattern already exists. The complete target shape:

### Shared contract — `packages/shared` (wire shapes only, no behaviour)

- Push subscription registration/unregistration payloads and the wake
  payload schema (`{ v: 1, serverId }`-style, content-free), next to the
  other social/account schemas. Shared is consumed as source by both apps;
  relative imports inside it, per the repo rule.
- **Nothing else.** No notification *engine* moves to shared: the client
  center needs the local database, AsyncStorage checkpoints and the entity
  event bus, which are client/host concerns. Charon stays untouched — no
  story/tier/favourite concepts, and no notification concepts either; the
  realtime nudge bus is already host policy outside Charon and stays there.

### Client core — `apps/client` (one center, three presenters)

- **Domain/application core (exists):** `NotificationCenter` +
  `notificationPort.ts` + `notificationSettings.ts` + the unseen stores.
  Pure of platform and transport; fed by events and probe results; applies
  category toggles, the favourites gate and the discard-on-focus /
  revoke-cancels-digest rules. Screens never import adapters (settings ask
  permission through the factory, as today).
- **Composition (exists, grows):** `useNotifications` wires events → center
  → adapter. New wiring joins it (lifecycle, registration) rather than
  growing a second root: `SyncInitializer` stays the one bootstrap that may
  fetch and own sockets (the single entry in
  `COMPONENTS_THAT_STILL_FETCH`).
- **Presenter port (exists, one change):** `registerPushEndpoint` currently
  returns `Promise<string | null>` — enough for "a UnifiedPush endpoint",
  not for a Web Push subscription (`{ endpoint, keys: { p256dh, auth },
  vapidPublicKey }`). The port returns a discriminated registration record
  instead (see §5); `notify`/`requestPermission`/`isOccluded` keep their
  shapes. The mobile stub keeps returning "not registrable" until its phase.
- **Lifecycle coordinator (new, client service):** observes
  `AppState`/visibility and orchestrates transport + background delivery (§5).
  It depends on ports (realtime start/stop, background-task registration,
  push registration, adapter), never on screens; the hook that mounts it is
  the composition root. This is what keeps "stop the sockets in background"
  out of `SyncInitializer`'s effects and out of every adapter.

### Server — `apps/api` (one new port, zero new emit sites)

- **New push module** under `src/modules/` (`*.route.ts`, the repo's module shape):
  `GET /push/public-key`, `POST /push/subscriptions`,
  `DELETE /push/subscriptions` (authenticated; the endpoint string is the
  identity). Owns no business logic beyond registration bookkeeping.
- **New service folder `src/services/notifications/`** (host logic lives in
  `services/`, routes stay thin):
  - `PushSenderPort` — `sendToUser(userId, wake)` / `sendBroadcast(wake)`.
    The core decides *whether* (live sockets? coalescing window?); adapters
    decide *how*.
  - `WebPushSender` — standard Web Push (RFC 8291/8292): VAPID-signed,
    payload-encrypted HTTPS POST to each subscription endpoint, implemented
    on Bun's built-in crypto behind the port. No new dependency unless the
    platform spike (§7, Phase 2) proves the hand-rolled encryption wrong
    against a real push service — the port is what makes that swap cheap.
  - `PushSubscriptionService` — register/unregister/list per user over the
    new table; a `410 Gone` from a push service prunes the subscription.
  - `WakeGate` (in the sender service, not a class per se) — the coalescing
    policy of §6.
- **Integration seam (one line):** `RealtimeSessionService` gains (a) a
  per-user live-socket registry (userId → socket count, maintained in
  `openEvents`/`closeEvents` — the data structure does not exist today) and
  (b) an optional injected `onWake?: (userId | broadcast, event) => void`
  dependency, called next to the existing bus emit, only when the target has
  **no live socket**. Every existing emit site (`emitUserEvent`,
  `emitNewsChanged`) is untouched; services that emit keep knowing nothing
  about push. `webSocket.route.ts` wires the dependency, reading
  `StoryPermissionService` late exactly as it already does for
  `canReadStory`.
- **Persistence:** one table `push_subscriptions` (userId, endpoint unique,
  kind `web-vapid | unifiedpush`, keys, created/last-seen timestamps) in
  `src/db/schema/tables/`, migrated for **both** drivers (Postgres and
  SQLite) with the package's own generation scripts — never hand-edited
  snapshots. Account erasure must delete a user's subscriptions with the
  account (compliance retention paths already enumerate user-owned tables).
- **Configuration:** `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` /
  `VAPID_SUBJECT` in `src/config/env.ts`, following the connector-secret
  precedent (Zod, min-length where secret). Absent ⇒ push disabled, every
  other path unchanged. Whether the launcher wizard generates and persists a
  keypair on first run (stored server-side, never silently rotated) is an
  open point (§8) — v1 is env-only, matching how the server treats every
  other secret.

### Desktop — `apps/desktop` (unchanged shell)

The Electron shell keeps its shape: preload bridge → trusted-renderer IPC →
main-process `Notification`, click focuses the window. No tray, no
hide-on-close, no background process: the unified behaviour is "same center,
same digest, same settings — while the app is open". Closing the app stops
notifications, by the product decision already taken; on macOS the
resident-but-windowless process behaves the same as today (sockets live in
the renderer, which is gone with the window). If a future decision ever
wants tray residency, that is a shell change (window lifecycle in
`window.ts`/`lifecycle.ts`) and is explicitly out of this plan (§8).

## 3. Decisions (ADRs, adapted from the external draft)

### ADR-01 — Hybrid by lifecycle, per platform reality (adapted)

Transport follows whether the client process is alive and focused, not a
single switch:

| State | Web (hosted) | Web (multi-server / serverless) | Desktop | Android |
| --- | --- | --- | --- | --- |
| Focused | Socket nudges + in-page traces | Same | Same | Same |
| Occluded, process alive | Socket nudges accumulate; digest flush (setting, default 10 min) via in-page `Notification` | Same | Same via IPC | Socket nudges accumulate while JS lives; digest via local notifications (new) |
| Background, process suspended/killed | **Web Push wake** → service worker shows one generic alert; opening the client gap-syncs (§4) | No push (one-subscription limit, §1) — resumes on next visit | App closed ⇒ nothing (by design); minimized-but-open ⇒ row above | **Periodic background task** (~15 min OS floor) gap-syncs over HTTP and posts local notifications; **UnifiedPush wake** as the prompt path when a distributor is present (§7) |
| iOS | — out of scope: closed-app delivery is APNs-only; the port already isolates this — | | | |

Two corrections to the external draft, from the code: (a) desktop does not
gain a tray (§2) — "unification" means one center/settings/digest cadence,
not one lifecycle; (b) Android background delivery is *polling plus optional
wake*, never a persistent socket in background (the OS suspends the JS
runtime and kills the socket silently; a foreground-service socket is
battery cost for a process OEM managers kill anyway).

### ADR-02 — Gap sync is the reconnect re-read; idempotency is free (adapted)

The draft's "HTTP unread query + dedup by id" assumes a server-side
notification queue with an `unread` status. Keres deliberately has none
(legacy plan, Option B rejection): every category's authoritative source is
already a durable queue (operation log + pull cursor, `news_posts`,
invitations/friendships read-backs, the messages inbox). Building a fourth
copy would drift against deletions/edits and pressure seen-state onto the
server, breaking the device-only checkpoint contract.

What exists instead, and covers the same ground:

- **Reconnect gap sync (exists):** on every socket open,
  `ServerRealtimeService` re-reads friendships, invitations, messages,
  publications and story previews, and requests a sync. The notification
  hook recomputes pendings from those previews. Startup backlog is already
  summarized once in-app.
- **Background gap sync (to build, one computed summary call):** the
  Android background task cannot afford the foreground read set (five-plus
  calls per server, each returning list payloads, inside a headless runtime
  the OS may kill mid-flight). It instead makes **one authenticated call per
  server** to a computed-on-read summary that answers "what changed since my
  watermark" from the same authoritative tables (ADR-05). This is not the
  rejected queue: nothing is persisted per notification, deletions simply
  stop counting, and seen-state stays on the device. The foreground paths
  above keep using their existing reads, because they feed real screens.
- **Idempotency (exists, by construction):** the center accumulates into
  sets keyed by story/server, baselines unseen checkpoints
  (`seenAt`/`announcedAt` only move forward), recomputes unfocused pendings
  against the live pull cursor at flush, and messages dedup by last-seen
  message id. A nudge that arrives twice — socket *and* wake — counts once,
  because the second read finds the checkpoint already advanced. Push
  payloads carry no content to double-show (§6).

### ADR-03 — The server wakes; the client decides (adopted, narrowed)

The draft's "server persists `unread`, routes by session state" narrows to
the legacy plan's Option C, which the code already implements on the socket
path:

- The server's only new job is a **generic wake nudge** — "activity on this
  server", no category, no content — sent when the target user has no live
  socket. It is derived at send time from the same emit that already
  happened; nothing is persisted per-notification.
- The **client decides** categories, favourites gating, toggles and digest
  shape locally, under the same settings, after gap-syncing. A push service
  (Mozilla/Google endpoints behind Web Push, or a UnifiedPush distributor)
  carries only the encrypted generic payload and learns nothing readable;
  sovereignty is preserved because there is no contracted intermediary —
  the push *service* is an OS/browser utility, not a Keres dependency with
  an account, a project or content access.
- Messages stay out of the digest and immediate (existing behaviour): a wake
  for `messages.changed` opens the client, whose `handleServerNudge`
  announces per conversation exactly as today. The service worker /
  background task never composes a message notification itself.

### ADR-04 — One digest, one cadence — with platform floors (adopted)

Every platform flushes **one summary notification** per window (category
lines in the body, server named), discards pending on focus, and lets a
revocation cancel-and-notify immediately. The window is the existing
setting (5–60 min, default 10). Platform floors apply on top, they do not
replace the setting:

- Android background task: OS floor ≈15 min (WorkManager periodic minimum,
  further deferred by Doze/battery managers). Effective background interval
  = `max(setting, 15 min)`. The setting is already ≥15 in most configs;
  nobody feels the floor.
- Web Push / UnifiedPush wakes are **not** flushes: the worker/background
  task shows at most one generic, tagged alert (replacing the previous) and
  lets the opened client produce the real digest. Wake coalescing on the
  server (§6) keeps each wake meaningful.

### ADR-05 — One summary call per server; the server clock is the watermark (adopted)

Research consolidated 2026-12-31 (digest mechanics + every current consumer
of per-server change information). The server keeps **no per-device delivery
registry** — by design, seen-state is device-local — so "what happened since
I last looked" needs a watermark the *device* owns and the *server* issued,
exactly as stories already work: `pending = serverVersion − localCursor`,
where the server version is a counter the device never invents. The summary
route generalizes that one idea to all categories, with the **server's own
clock** as the watermark for the timestamped domains:

| Domain | Watermark (server-issued) | "Since" means (server-side, at read time) |
| --- | --- | --- |
| Stories | Per-story `lastOperationVersion` (existing counter on `stories`, exposed today by `GET /sync/pullpreviews`) — or `operation_log.created_at` for "changed since T" | Stories whose max operation version moved; client still computes pending ops against its pull cursor |
| News | `news_posts.published_at` | Published official posts with `published_at > since` (visibility/NSFW gates of the read service apply) |
| Timeline | `news_posts.published_at` | Same, narrowed server-side by the viewer's own favourites (the read service already has this filter) |
| Social | `story_invitations.created_at`, `friendships.updated_at` | Open invitations / friendship rows changed since `since` for this user |
| Messages | `messages.created_at` (indexed per recipient) | Conversations with a message from the other side after `since`; the client still decides announcement per conversation |

Route sketch (authenticated, one per server origin — Keres servers are
authoritative only for their own data, and a device may be signed in to
several at once, so "per server" is the natural unit, never per story):

- `POST /notifications/summary` with `{ since: <server-issued ISO | null>,
  stories: [{ storyId, localVersion }] }` — the device's manifest of the
  stories it holds and the pull cursor of each (read from the local DB, or
  from a persisted snapshot when headless DB binding is unavailable). The
  server answers in the same arithmetic the client does today
  (`pending = serverVersion − localVersion`, clamped at 0) and additionally
  reports, for free: **`newStories`** (accessible ids absent from the
  manifest — "a story you belong to must be downloaded", the same diff
  `SyncInitializer` already runs foreground) and **`missingStories`**
  (manifest ids the server no longer lists — the lost-access signal the
  foreground drop path consumes on next open). Response: `{ serverNow,
  stories: [{ storyId, pending }], newStories: [storyId], news: { count,
  newestAt }, timeline: { count, newestAt }, social: { invitations: [{ id,
  fromUserId }], friendships: [{ id, fromUserId, status }] }, messages:
  [{ peerUserId | null /* admin */, lastMessageId, at }] }` — references
  and counts only, **never message bodies or post text**; the client
  resolves names from its own contacts/favourites and composes every word
  locally under its settings. Chat rides along exactly this way: "message
  from X" (peer reference + last-message id as the dedup key), content only
  ever fetched when the person opens the conversation.
- **The client stores the watermark the server returned (`serverNow` /
  `newestAt`), never its own clock.** Device clock skew is therefore
  irrelevant; the next call resumes from the server's own timeline. Rows
  landing exactly on the boundary are handled like today's checkpoints:
  the window is `(since, now]` and the center's forward-only baselines
  dedup any overlap.
- **First call baselines** (`since` absent ⇒ everything counts as already
  seen, mirroring `unseenNewsStore.baselined` today): the device takes a
  snapshot watermark instead of being flooded with history.
- **Guest sources stay on the probe path.** The summary route needs an
  account (favourites scoping, social, messages); the public News probe the
  digest already runs for guest/default sources is unchanged.

How this maps onto the digest that already works: today's flush every
*X* minutes (setting, default 10) accumulates socket events while occluded,
probes News/Timeline at flush, recomputes story pendings against the cursor,
announces once, and advances `announcedAt` so nothing repeats. The summary
call is the same flush with the probe step replaced by one server-computed
answer — same window, same discard-on-focus, same "announced ⇒ advance the
watermark" rule, now survivable with the process suspended because neither
sockets nor a handful of list calls are needed to learn it.

Other consumers that need the same shape (surveyed in code; all of them
today re-read lists to answer "did anything change on this server"):

- `useNotifications` startup backlog + previews re-read on (re)connect.
- `useUnseenNewsProbe` (drawer dot) — a `limit=1` probe per source.
- `ServerRealtimeService.onopen` gap sync (friendships, messages,
  publications, previews) and `SyncInitializer`'s initial reconciliation —
  the summary's `stories`/counts can short-circuit these to "nothing
  changed" without five list reads, while changed domains still re-read
  fully. Publications/collaborators changes ride along as counts/flags.
- Message announcement (`handleServerNudge`) in foreground stays list-based
  (it needs conversation identity); the summary only tells background/foreground
  callers *that* something arrived.

Known limits, accepted: a post published and deleted inside one window never
counts (the digest probe behaves the same way today); an invitation sent and
withdrawn inside the window nets to zero; message *read* state is unknowable
server-side, so the summary counts arrivals since the watermark and the
client's unseen store remains the authority on read. The server learns the
device's check cadence — the same metadata its existing list probes already
reveal — and nothing about what was read.

**Never twice the same thing — dedup control must be persisted, not memory.**
Today's foreground dedup is deliberately mixed: the story pull cursor (DB)
and the unseen stores' `seenAt` (AsyncStorage) are persistent, while the
center's `announcedAt`, the message service's last-seen map and the social
known-id sets are in-memory and fail safe by *baselining on first look*
after a restart — safe because a foreground restart discards the digest
anyway. A background wake is a fresh process with no memory and no focus
event, so in-memory baselines would re-announce ("friend request from X"
every 15 minutes). The background path therefore persists its checkpoints
in the same tiny AsyncStorage pattern as the unseen stores, per server:
the summary watermark, the announced news/timeline marks, and the last
announced message id per conversation. Forward-only, exactly like
`seenAt`; advancing happens when the digest is *shown*, and the foreground
paths (gap sync, probes, message nudges) advance the same checkpoint when
they consume the same change, so socket and summary never double-announce.
No new DB table is needed for this in v1; the checkpoint store sits beside
the unseen stores in `state/ui/`.

**Android presentation is per category.** The background task registers one
notification channel per category (`stories`, `news`, `timeline`, `social`,
plus `messages`), so the OS settings themselves become a per-feature mute,
and posts **at most one notification per category present**, tagged
`category+serverId` (messages: one per conversation) — a later wake
*replaces* the earlier alert instead of stacking a second copy. The
foreground digest stays the single combined summary negotiated in 1.11;
only the background presentation splits, because there the OS channel is
the person's per-category control surface.

### ADR-06 — Compatibility with 1.11.x servers is a hard requirement (adopted)

A current client must keep working against a 1.11.1 server, and a 1.11.x
client against a new server. Both directions already have the machinery:

- **Sync compatibility is untouched.** Client/server compatibility is
  decided by the sync protocol range in `/kerescheck` (`version` first and
  unchanged for old readers; `syncProtocol` negotiated via
  `negotiateSyncProtocol`). Notifications are host policy outside the sync
  wire, so the summary route and push **do not bump the sync protocol** —
  a 1.11.1 server and a new client negotiate exactly as today.
- **Capability detection, not version guessing.** New servers advertise
  `notificationSummary: true` in `/kerescheck`; old clients read only
  `version`/`syncProtocol` and ignore the extra field (the same optional
  pattern as `getConfig().newsPosts`). The client caches the flag per
  server; absent ⇒ the summary call is never made.
- **Simple fallback ladder (new client → old server):** (1) flag present →
  one summary call per server per wake. (2) Flag absent → the background
  task falls back to the read set that already existed in 1.11 —
  `GET /sync/pullpreviews` for story pendings against the local cursor
  (the digest's unfocused-stories path, which old servers answer today;
  servers without heartbeats/versioned nudges are already tolerated by the
  watchdog and the 2 s preview debounce) — and no-ops the remaining
  categories, i.e. precisely today's mobile behaviour. Nothing new is
  *required* for old servers to keep working; the fallback is "not worse
  than now", by construction.
- **Old client → new server:** additive only. The new routes are never
  called by old clients, `push_subscriptions` simply stays empty for them,
  emit sites and socket payloads are byte-identical, and VAPID-unconfigured
  servers behave exactly as today.
- **No notification while focused is already the rule everywhere.** The
  center discards on flush when not occluded and only revocations notify
  immediately (still occluded-only); desktop occlusion is window blur,
  mobile is `AppState !== 'active'` in the adapter. The lifecycle
  coordinator (§5) only adds the transport swap on top of that existing
  rule — foreground: sockets live, background task cancelled; background:
  sockets suppressed, task armed — so mobile reaches parity with desktop
  without touching the center.

## 4. The unified flow, end to end

1. **Something happens** on a server (sync push accepted, post published,
   invitation sent, message sent, access revoked). The existing emit site
   fires its nudge — unchanged.
2. **Live path:** `EventManager` → sockets of users with a live connection →
   client re-reads the authoritative source → events feed the center →
   if occluded, the digest accumulates; the flush (or an immediate
   revocation) delivers through the platform adapter.
3. **Wake path (hosted web):** no live socket for the user ⇒ the sender
   posts the encrypted generic wake to the user's Web Push subscriptions
   (coalesced, §6) ⇒ the service worker (`push-sw.js`, §5) shows one
   tagged generic notification ⇒ click focuses/opens the hosted client ⇒
   reconnect gap sync (§3 ADR-02) ⇒ center decides ⇒ real digest or dots.
4. **Wake/poll path (Android):** periodic background task (and, when a
   distributor is registered, a UnifiedPush wake that launches the same
   task eagerly) ⇒ headless gap sync over HTTP ⇒ local notification through
   the mobile adapter, built from the same center output (§5) ⇒ tap opens
   the app, which gap-syncs again idempotently.
5. **Return to focus** anywhere discards pending digest silently (dots and
   toasts already spoke) — the rule the center enforces today, now also
   meaning "stop background task, resume sockets" (§5).

## 5. Client design per platform

### The port change (one, deliberate)

`registerPushEndpoint(serverId)` grows from `Promise<string | null>` to a
discriminated result, because the two registration kinds carry different
material:

```ts
type PushRegistration =
  | { kind: 'web-vapid'; endpoint: string; keys: { p256dh: string; auth: string }; vapidPublicKey: string }
  | { kind: 'unifiedpush'; endpoint: string }
  | null;
```

`notify` also gains an optional stable `tag` (notification identity for
replacement/coalescing: web `Notification.tag`, Android channel-scoped id,
Electron single-instance behaviour unchanged). Desktop/web in-page adapters
ignore kinds they cannot register. This is the only port breaking change;
screens and the center do not move.

### Lifecycle coordinator (new service, all platforms, mostly no-op)

A notification-lifecycle coordinator in the notifications service folder,
constructed with injected ports (the repo's composition-root pattern, as in
`appSyncEngine.ts` and `ServerRealtimeService`'s constructor deps — no
singletons, no static instance): a lifecycle source (`AppState` listener;
the precedent is `useFlushDraftsOnBackground`, and only `Platform.OS` is
confined to the flavor module by architecture test — `AppState` imports in
services/hooks already exist), `setRealtimeSuppressed(boolean)` (implemented
by `SyncInitializer`, which owns the socket map and passes the closure into
`useNotifications`), the presenter adapter, the settings reader, and a
background-delivery port (§5 Android; a no-op implementation on web/desktop,
selected by the same factory that picks adapters). Behaviour:

- **App becomes active** (every platform): discard pending digest
  (existing hook effect, same rule), unsuppress sockets, unregister nothing.
  The reconnect gap sync runs itself.
- **App goes to background/inactive:** *Android only* — suppress realtime
  sockets cleanly (`ServerRealtimeService.stop()` already exists; the sync
  scheduler suspends with it via `realtimeLinkChanged`), register/refresh
  the periodic background task with interval `max(setting, 15 min)`.
  Web/desktop keep today's behaviour: hidden-tab timers are throttled by
  the browser/Electron but the digest cadence (≥5 min setting, 10 default)
  survives throttling, and the socket is the delivery path while the
  process lives. Explicitly stopping web sockets on hide would *create*
  the offline window push then has to cover — the opposite of the goal.
- **Logout / account reset / server removal:** unregister push endpoints
  (`DELETE /push/subscriptions`), cancel the background task, clear the
  coordinator. Hooks into the existing `application_resetting` event that
  already stops sockets in `SyncInitializer`.
- **Settings toggles:** category toggles keep their current meaning; turning
  a category on remains the permission gesture (web: `Notification` +
  push permission; Android: `POST_NOTIFICATIONS` runtime permission).
  Turning everything off unregisters push on that device.

### Web presenter (hosted only for push)

- `push-sw.js` in `apps/client/public/` (beside `coi-sw.js`, same precedent):
  handles `push` (show one tagged generic notification from the encrypted
  payload; never category text) and `notificationclick` (focus an open
  `/client` tab or open one). Registered **only** when `isHostedByApi()` —
  it is that origin's sole worker (the serverless COI worker never coexists
  in the same build/flavor, so there is no scope fight; if a future build
  ever needs both, they merge into one worker file, not two registrations).
- Registration flow (hosted): permission granted via settings toggle →
  `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })`
  with the key from `GET /push/public-key` → `POST /push/subscriptions` to
  the hosting server. Adapter lives in `services/notifications/`
  (`webPushAdapter.ts` extends/replaces the in-page web adapter's push half;
  in-page `Notification` delivery stays for the tab-open case).
- Multi-server web and serverless builds: unchanged in-page behaviour; the
  hosted-only limit is documented in settings help copy (locale strings,
  en+pt) rather than silently promised.

### Android presenter (the deferred phase, finally)

All native capability arrives through Expo config plugins under
`apps/client/plugins/` (the prebuild/Gradle workflow regenerates `android/`
every release; nothing native is committed):

- **Local notifications:** `expo-notifications` (config plugin declares the
  channel, icon and `POST_NOTIFICATIONS` permission). `MobileNotificationAdapter`
  fills in: real `requestPermission`, `notify` posting to the Keres channel
  with the digest `tag`, `registerPushEndpoint` returning the UnifiedPush
  endpoint when a distributor is present (below) and `null` otherwise.
  The adapter stays a *presenter*: what to say still comes from the center.
- **Background gap sync:** `expo-background-task` (WorkManager periodic,
  ≥15 min floor; `expo-notifications` is only the presenter — it cannot wake
  the process on a schedule) via config plugin, the task defined in JS at
  app entry. The task is a **headless composition**: read the persisted
  settings, auth token and per-server watermark, make **one summary call per
  signed-in server** (ADR-05), feed a throwaway `NotificationCenter` with
  the result, post via the adapter, persist the new watermark, done. The
  summary route is what makes this survivable headlessly — no DB bind, no
  list payloads, no per-story calls. Spike first (§7) on token access and
  runtime budget; if binding the DB headlessly proves cheap, story titles
  pendings come from the real cursor, otherwise from the summary's version
  list against a persisted cursor snapshot. Either way the task **never
  pulls story content** — the local copy catches up on open, exactly as
  foreground nudges behave today.
- **UnifiedPush wake (optional, additive):** a config plugin adds the
  UnifiedPush connector and registers with an embedded distributor (the
  device's Play Services path) so wake delivery needs **no distributor app
  for the user to install and no server-operator account**; a user who
  prefers a self-hosted distributor (e.g. ntfy) can point the app at it in
  settings later. The server sends the same generic wake payload to the
  registered endpoint; the distributor launches the same background task.
  If anything regresses, removing the plugin removes the feature — polling
  keeps working. (The legacy plan left this distributor choice open; the
  embedded path is the zero-friction default, the external distributor is
  the zero-Google option. Both behind the same port.)
- **Lifecycle:** the coordinator's Android arm (§5 above) registers the
  periodic task while backgrounded and cancels it on foreground. Swiping
  the app away may still kill scheduled work on aggressive OEMs — accepted
  and documented; the gap sync on next open remains the safety net.

### Desktop presenter (unchanged)

§2 covers it: same adapter, same IPC, no tray. The only unification desktop
receives is conceptual — its digest cadence already *is* the shared setting,
which is what lets the 15-minute Android floor feel native rather than
special.

## 6. Server routing and the wake gate

The sender sits behind `PushSenderPort`; the policy ("should this wake go
out at all?") lives in one place so every emit site inherits it:

- **Live-socket check:** a user with ≥1 live socket (new registry in
  `RealtimeSessionService`) is never woken — the socket already delivered.
  Broadcast wakes (`news.changed`) go only to users with no live socket.
- **Coalescing:** per user, at most one wake per window (in-memory
  last-wake timestamp; window ≈ the digest floor, 60 s minimum to absorb
  bursts). A wake says "open the client", so collapsing five nudges into
  one open loses nothing — the gap sync re-reads everything anyway.
- **Payload:** encrypted, content-free `{ v: 1, serverId }` (schema from
  `packages/shared`). No titles, no counts, no categories — the client
  decides after reading. The one exception that already exists on the
  socket path (`story.access-revoked` carries title+reason) does **not**
  travel in push: a woken client gap-syncs and the revocation explains
  itself from the catalog diff, as it does on reconnect today.
- **Revocation urgency:** if the client is woken *because* of a revocation,
  nothing changes client-side: the existing revoke path cancels the digest
  and notifies immediately once the client is open. No special push class.
- **Fan-out hygiene:** endpoints returning `410`/`404` are pruned at send
  time; other failures are logged (workspace logger, never `console`) and
  left for the next attempt. Sends are fire-and-forget from the emit path —
  push latency must never delay the socket broadcast or the write that
  triggered it. (The server's store is Postgres or SQLite; the sender must
  not hold a transaction open across network calls.)
- **Multi-device:** subscriptions are per user + endpoint, not per device
  record; every registered endpoint of a socket-less user gets the wake.
  Devices with a live socket self-exclude via the registry — but the
  registry is per *server process*. A single-server Keres deployment makes
  this exact; a hypothetically horizontal deployment would wake a user
  whose socket lives on another node. Accepted: the wake is harmless (the
  opened client finds nothing new), and Keres servers are single-process.

## 7. Phases

Order matters: each phase ships alone and leaves the previous behaviour
intact. Test gates follow the repo rule — typecheck + lint per touched
workspace, tests mirroring sources, architecture tests green, locales
(en+pt) complete, `bun run docs:audit` clean.

### Phase 2 — server wake plumbing + hosted web push (first)

1. `packages/shared`: push subscription + wake schemas.
2. `apps/api`: `push_subscriptions` table + migrations (both drivers),
   `modules/push` routes, `services/notifications/` (`PushSubscriptionService`,
   `PushSenderPort`, wake gate), VAPID config in `env.ts`, live-socket
   registry + `onWake` seam in `RealtimeSessionService`, wiring in
   `webSocket.route.ts`. **Spike inside this step:** hand-rolled RFC 8291
   encryption on Bun crypto against a real browser push service (test
   vectors + one live subscription); fall back to a `web-push` dependency
   behind the same port only if the spike fails.
3. `apps/client`: port change (`PushRegistration`, `tag`), hosted web push
   adapter + `push-sw.js`, registration from the settings toggle (permission
   gesture), unregistration on toggle-off/logout/reset.
4. `apps/desktop`: nothing.
5. Tests: sender/coalescing/pruning with fake sockets and fake fetch;
   subscription CRUD + auth; SW registration gating by flavor; center
   unchanged (existing suite must stay green untouched).

Exit criteria: hosted `/client` with the tab closed receives the generic
wake within seconds of a post, on a server with VAPID configured; without
VAPID, behaviour is byte-identical to today.

### Phase 3 — Android local notifications + background gap sync

1. Server: the summary route (ADR-05) behind auth — computed on read from
   the existing read services/tables, both DB drivers, schemas in
   `packages/shared`. No queue, no per-device registry, no migration beyond
   indexes the tables already have.
2. Config plugins: `expo-notifications` (channel/icon/permission) and
   `expo-background-task`. Dependencies declared in
   `apps/client/package.json` (knip-clean), `app.json` plugins registered.
3. **Spike:** headless task reading the token + watermark and making one
   summary call per server within the OS time budget on a low-end device.
   Decides whether story pendings use the real DB cursor or a persisted
   snapshot (§5). This spike is the phase's gate — no spike, no task.
3. `MobileNotificationAdapter` real implementation; lifecycle coordinator's
   Android arm (suppress sockets in background, register task at
   `max(setting, 15 min)`, cancel on foreground/reset); settings copy for
   the Android permission + battery-optimization honesty note.
4. Tests: adapter against mocked Expo modules; coordinator state machine
   (active/background/reset transitions); task read-set against fake
   services; architecture tests still green (no screen imports adapters,
   no `../` imports, 600-line ceiling).

Exit criteria: with the app backgrounded (not swiped away), a collaborator
edit on an unfocused favourited story surfaces as one local digest
notification within ~15 min + OS slack; opening the app shows no duplicate
(the checkpoints advanced).

### Phase 4 — UnifiedPush wake (optional, additive)

1. Config plugin for the UnifiedPush connector; embedded distributor
   registration; endpoint reported through the existing port and stored
   server-side with kind `unifiedpush`; sender gains the UnifiedPush POST
   adapter behind `PushSenderPort` (same wake payload, same gate).
2. Settings affordance to choose an external/self-hosted distributor
   instead of the embedded one (documented, not v1-blocking).
3. Tests: sender adapter against a fake distributor endpoint; registration
   round-trip; fallback verified by disabling the plugin (polling path
   unchanged).

Exit criteria: wake latency drops from poll-cadence to near-real-time on a
device with a distributor; without one, Phase 3 behaviour is unchanged.

### Explicitly not in any phase

- A server-side notification queue / `unread` table (§3 ADR-02).
- Tray/hide-on-close on desktop (§2).
- iOS push (APNs is the only closed-app channel; the port isolates it, the
  decision stays deferred).
- Syncing seen-state across devices (separate future decision; checkpoints
  remain device-local).
- Messages in the digest (revisit only with real-usage evidence).

## 8. Open points (decide before the phase that needs them)

1. **VAPID key lifecycle in the launcher/Keres Server wizard** — env-only
   in v1 (Phase 2). If self-hosters bounce off env editing, generate once,
   persist server-side (never rotate silently: rotation invalidates every
   subscription), and expose the public half via the same endpoint.
2. **Android headless read set** — decided by the Phase 3 spike, not here.
3. **UnifiedPush distributor default** — embedded (zero friction, Play
   Services on device) vs external self-hosted (zero Google, extra setup).
   Phase 4 decides with a device test; both live behind the port.
4. **Digest default** — stays 10 min on web/desktop; the Android floor is
   `max(setting, 15)`. If real-world Android latency feels broken, the
   lever is the setting, not a new code path.
5. **Wake window for coalescing** — start at 60 s per user; tune from logs
   if wakes feel chatty. Server-side constant, not a client setting.

## 9. Where things live (index)

| Piece | Home |
| --- | --- |
| Decision core (accumulate/gate/flush/revoke) | `apps/client/src/services/notifications/notificationCenter.ts` |
| Presenter port + registration record | `apps/client/src/services/notifications/notificationPort.ts` |
| Adapter factory (flavor detection) | `apps/client/src/services/notifications/notificationAdapters.ts` |
| Presenters | `webNotificationAdapter.ts`, `desktopNotificationAdapter.ts`, `mobileNotificationAdapter.ts` (same folder) |
| Composition hook (events, timer, badge) | `apps/client/src/hooks/notifications/useNotifications.ts` |
| News/Timeline probing | `apps/client/src/hooks/notifications/probeKindCounts.ts` |
| Preferences (device-local JSON) | `apps/client/src/utils/ui/notificationSettings.ts` → `client_settings.notification_settings` |
| Settings UI | `apps/client/src/screens/enter-stack/account/NotificationSettingsSection.tsx` |
| Lifecycle coordinator (Phase 3+) | `apps/client/src/services/notifications/` (new) |
| Push service worker (Phase 2+) | A new worker beside `coi-sw.js` in the client's public folder |
| Socket nudges, reconnect gap sync | `apps/client/src/services/servers/ServerRealtimeService.ts` |
| Socket registry + wake seam (Phase 2+) | `apps/api/src/services/sync/RealtimeSessionService.ts` |
| Push routes (Phase 2+) | `apps/api/src/modules/push/*.route.ts` |
| Push sender/subscriptions (Phase 2+) | A new notifications folder under `apps/api/src/services/` |
| Per-server change summary (Phase 3, ADR-05) | A new authenticated notifications route+service on the API and its schema in `packages/shared` |
| Wire schemas (Phase 2+) | `packages/shared/schemas/` (push folder, new) |
| Desktop IPC | `apps/desktop/src/notifyIpc.ts` (`notify:show`) |
| History / rationale | [docs/legacy/NOTIFICATIONS_PLAN.md](../legacy/NOTIFICATIONS_PLAN.md) |

## 10. Non-negotiable invariants (any phase)

- The center decides; adapters only present. A screen never imports an
  adapter; a service never imports a screen (architecture tests enforce).
- Charon gains no notification, story or tier concepts.
- Seen-state stays device-local; the server never learns what was read.
- Deletion is tombstone, as everywhere — a deleted post/story simply stops
  being counted by the next probe (checkpoints only move forward).
- No `console` anywhere; workspace loggers only. New typed events go in
  `entityEvents.ts` before use.
- Push payloads are content-free and encrypted; no category text is ever
  composed server-side.
- Every phase leaves the previous phase's behaviour intact when its
  configuration (VAPID keys, plugin, distributor) is absent.

## 11. The `push_subscriptions` table, elaborated

One row per device endpoint the server may wake. It is the **only** trace a
device leaves server-side: no delivery record, no per-device read state, no
queue (ADR-03). Defined driver-agnostically in
`apps/api/src/db/schema/tables/pushSubscriptions.ts`; migrations are
generated, never hand-edited (Postgres `0092_wet_korg`, SQLite
`0078_even_maestro`).

| Column | Type | Null | Why it exists |
| --- | --- | --- | --- |
| `id` | text PK (ULID, app-generated) | no | Row identity in the house style; nothing routes by it |
| `user_id` | text FK → `users.id` | no | Whose devices to wake; `ON DELETE cascade` — account erasure takes the rows with it, no cleanup code path to forget |
| `endpoint` | text | no | The push service / distributor URL. **Globally unique**: an endpoint belongs to one device, so re-registering it under another account moves the row (upsert on this conflict) instead of duplicating wake targets |
| `kind` | enum `web-vapid` / `unifiedpush` | no | Selects the sender behind the port; the only place the two transports differ |
| `p256dh` | text | yes | Web Push receiver public key (base64url); null for UnifiedPush, which needs no keys |
| `auth` | text | yes | Web Push authentication secret (base64url); same null rule. Anyone holding endpoint + keys can *encrypt* a payload for the device, but cannot *sign* as this server (VAPID private key), and the payload is generic either way |
| `created_at` | timestamp, server default | no | First registration; never rewritten by upserts |
| `last_seen_at` | timestamp, server default | no | Last (re-)registration — the liveness signal a future stale-row cleanup would read; updated only by the upsert, never by sends |

Indexes: the unique `push_subscriptions_endpoint_idx` (upsert identity +
prune-by-endpoint) and `push_subscriptions_user_idx` (per-user wake list and
the broadcast candidate scan, both hot paths).

Lifecycle:

1. **Register** (`POST /notifications/push/subscriptions`, authenticated):
   upsert by `endpoint` — new device inserts, returning device refreshes
   owner/keys/`last_seen_at`, a device changing accounts moves.
2. **Wake**: per-user list by `user_id`, or distinct `user_id`s for a
   broadcast; the gate (live sockets, coalescing) decides before any row is
   read for sending.
3. **Prune**: a sender answering 410/404 deletes that endpoint's row at send
   time. Other failures keep the row — transient push-service errors must
   not unregister a healthy device.
4. **Unregister**: explicit `DELETE` with `{ endpoint }`, owner-scoped
   (logout / toggle-off); unknown endpoints are a no-op.
5. **Erase**: account deletion cascades; no erasure-ledger entry needed
   because no copy is retained anywhere else.

Deliberate non-fields: no device name/label (the server never displays it),
no locale (the wake is text-free; the worker picks its language), no read
state (device-local by ADR-02), no per-row expiry (pruning is send-driven;
a cleanup by `last_seen_at` can be added later without schema trauma — the
column is already there). VAPID key rotation invalidates stored
subscriptions browser-side; the rows then answer 403/410, prune on next
wake, and devices re-register on next sign-in.

