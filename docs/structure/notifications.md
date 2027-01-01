# Notifications — unified plan across platforms

Status: **the plan of record** for notifications on every platform. It
supersedes the external-agent draft that motivated it and the implementation
log preserved in [docs/legacy/NOTIFICATIONS_PLAN.md](../legacy/NOTIFICATIONS_PLAN.md)
(history, not specification). Everything described as *today* below was
checked against the code; everything else is a phase still to build.

Notifications shipped in 1.11 as **Phase 0 (core + web)** and **Phase 1
(desktop)**. Mobile was deliberately ports-only. This document adapts the
hybrid sketch (foreground WebSocket, background delegation) to what Keres
actually does, and plans the remaining phases: **the per-server summary
route** and **Android background delivery**, both with zero contracted
third parties (no Firebase project, no EAS, no Google account for the server
operator) — and no server-initiated push of any kind (ADR-03).

**Implementation status (2026-12-31):** Phases 2 and 3 are implemented —
the stateless summary route, Android channels + periodic background summary
check with the 1.11 previews fallback, persisted dedup checkpoints and the
AppState lifecycle swap. Server-initiated push (Web Push/UnifiedPush, a
subscriptions table, VAPID) was built briefly from the legacy plan's
assumptions and removed unused once the model was corrected to
client-initiated polling (ADR-03, §11); Phase 4 records that rejection.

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
  `NotificationAdapter` port (`notify`, `requestPermission`, `isOccluded`).
  An early draft added a future registration method to this interface; it
  was removed with the push model (ADR-03).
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

Gating: Stories announce iff the account **participates** in the story — owner
on that server or collaborator (`isSyncParticipant`, re-asked at flush); a story
with a `serverId` on this device is a sync scope of some server account, and
participation is what makes it announce. Timeline/Publications (showcase)
announce only **favourited** stories/authors (`isNotifyWorthyWork`). News always announces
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
| Native (mobile) | `MobileNotificationAdapter` — `expo-notifications`, one channel per category, tagged replacement; `isOccluded` reads `AppState` | App process alive, or woken by the periodic background task | Foreground: digest while occluded. Background: the task asks the summary route and posts per-category local notifications (Phase 3) |
| Serverless web (GitHub Pages) | Title badge only | Tab open | No server features at all in this build; notifications stay in-page |

Flavor selection is by runtime detection in `notificationAdapters.ts`
(Electron bridge ⇒ desktop; web platform ⇒ browser; else native), the same
precedence the media store uses for its backends.

### Android today

- `expo-notifications`, `expo-background-task` (the SDK 53+ successor of the
  deprecated `expo-background-fetch`) and `expo-task-manager` are installed
  and registered as config plugins in `app.json`; no `eas.json`, no committed
  `android/` project. The release workflow runs `expo prebuild --platform android`
  and builds with Gradle (`assembleRelease`/`bundleRelease`) — direct APK/AAB
  distribution, no store or cloud build service. Native capability arrives
  as **Expo config plugins**, never as committed native code.
- `app.json` declares the package `me.keres.client`, the notifications icon
  and colour; channels are created at runtime per category by the adapter.

### Web today — the service-worker constraint

- A service worker already exists: `apps/client/public/coi-sw.js`
  (cross-origin isolation for hosts that cannot send COOP/COEP), registered
  **only in the serverless build** (`crossOriginIsolation.ts`). The hosted
  client (`/client`, served by the API in `hostedClient.ts`) gets isolation
  headers from the server and registers no worker.
- `isHostedByApi()` marks the build that talks to exactly one server — the
  origin that served it, over an HttpOnly cookie session. No push
  subscription exists to scope: delivery while-open is the in-page
  `Notification` API on every web flavor alike (ADR-03).

## 2. Architecture — Keres's hexagonal shape, applied

Keres is not textbook clean architecture all the way down; it is a layered
client (`db → services → hooks/state → screens/components`, enforced by
`test/architecture/layering.test.ts`) with ports at the seams that vary by
platform, and a generic sync engine (`packages/charon`) that receives policy
through ports and knows no Keres vocabulary. Notifications fit exactly
there — most of the pattern already exists. The complete target shape:

### Shared contract — `packages/shared` (wire shapes only, no behaviour)

- The notification summary request/response shapes (watermark, story
  manifest, per-category counts and references), next to the other
  social/account schemas. Shared is consumed as source by both apps;
  relative imports inside it, per the repo rule. There is no push
  registration contract: delivery is client-initiated polling, so no device
  ever registers an endpoint anywhere (ADR-03).
- **Nothing else.** No notification *engine* moves to shared: the client
  center needs the local database, AsyncStorage checkpoints and the entity
  event bus, which are client/host concerns. Charon stays untouched — no
  story/tier/favourite concepts, and no notification concepts either; the
  realtime nudge bus is already host policy outside Charon and stays there.

### Client core — `apps/client` (one center, three presenters)

- **Domain/application core (exists):** `NotificationCenter` +
  `notificationPort.ts` + `notificationSettings.ts` + the unseen stores.
  Pure of platform and transport; fed by events and probe results; applies
  category toggles, the participation/showcase gate and the discard-on-focus /
  revoke-cancels-digest rules. Screens never import adapters (settings ask
  permission through the factory, as today).
- **Composition (exists, grows):** `useNotifications` wires events → center
  → adapter. New wiring joins it (lifecycle) rather than growing a second
  root: `SyncInitializer` stays the one bootstrap that may fetch and own
  sockets (the single entry in `COMPONENTS_THAT_STILL_FETCH`).
- **Presenter port:** `notify` (with optional replacement `tag` and Android
  `channelId`), `requestPermission`, `isOccluded` — nothing else. An early
  draft of this port carried a `registerPushEndpoint` for server-initiated
  wakes (Web Push/UnifiedPush); that half was removed once the delivery
  model settled on client-initiated polling (ADR-03), and no adapter
  implements any registration.
- **Lifecycle coordinator (client service):** observes `AppState`/visibility
  and orchestrates transport + background delivery (§5). It depends on ports
  (realtime start/stop, background-task registration, adapter), never on
  screens; the hook that mounts it is the composition root. This is what
  keeps "stop the sockets in background" out of `SyncInitializer`'s effects
  and out of every adapter.

### Server — `apps/api` (one computed route, zero new emit sites, zero new tables)

- **Notification module** under `src/modules/notification/` (`*.route.ts`, the
  repo's module shape): `POST /notifications/summary` (authenticated) — the
  only new surface. It computes "what changed since the caller's watermark"
  on read from the authoritative tables the feeds already read
  (`NotificationSummaryService` in `src/services/notifications/`).
- **Nothing else on the server.** No push module, no sender, no wake gate, no
  subscriptions table, no VAPID configuration: the server never initiates
  contact with a device. Sockets deliver while a client process is alive;
  the summary route answers when a client wakes itself and asks. Emit sites
  (`emitUserEvent`, `emitNewsChanged`) and the realtime bus are untouched —
  they were never aware of either delivery path beyond the socket itself.
- **Capability flag:** `/kerescheck` answers `notificationSummary: true`
  (additive; older clients ignore it, newer clients fall back to previews
  against 1.11 servers — ADR-06).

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
| Background, process suspended/killed | Nothing arrives with the tab closed — there is no process to ask with; the next visit gap-syncs (§4) | Same (in-page traces only) | App closed ⇒ nothing (by design); minimized-but-open ⇒ row above | **Periodic background task** (~15 min OS floor) asks the summary route over HTTP and posts local notifications (§4) |
| iOS | — out of scope: closed-app delivery is APNs-only; the port already isolates this — | | | |

Two corrections to the external draft, from the code: (a) desktop does not
gain a tray (§2) — "unification" means one center/settings/digest cadence,
not one lifecycle; (b) Android background delivery is *polling only*, never
a persistent socket in background (the OS suspends the JS runtime and kills
the socket silently; a foreground-service socket is battery cost for a
process OEM managers kill anyway).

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
  message id. A change read twice — nudge *and* summary — counts once,
  because the second read finds the checkpoint already advanced (§3, ADR-05
  dedup). Summary answers carry references only, never content to double-show.

### ADR-03 — The client asks; the server only answers (adopted, corrected)

Correction recorded 2026-12-31: an earlier draft of this plan (inherited
from the 1.11 legacy plan, which was written before the current
implementation existed) assumed *server-initiated wakes* — Web Push for a
closed browser tab, UnifiedPush for prompt Android delivery — which would
have required the server to store per-device push endpoints. Review showed
the assumption wrong for this system: delivery is **client-initiated on
every platform**. The device wakes itself (foreground socket, periodic
background task) and asks; the server answers from its existing tables and
stores nothing per device.

- **No registration, no table, no device concept.** There is no
  `push_subscriptions` table, no VAPID configuration, no sender. Keres has
  no device/session registry server-side and gains none. (The table and its
  migrations were briefly implemented, then removed before any real system
  used them — excising the generated migrations left the schema chain
  exactly as it was.)
- **The client decides** categories, participation/showcase gating, toggles and digest
  shape locally, under the same settings, after gap-syncing. The summary
  answer is references and counts only; it never composes text server-side.
- **Messages stay out of the digest and immediate** (existing behaviour):
  foreground, `handleServerNudge` announces per conversation exactly as
  today; in background, the summary's peer reference becomes a
  "message from X" local notification — never a body, which is fetched only
  when the person opens the conversation.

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
- A background summary check is **not** a flush on its own: it feeds the same
  center rules (per-category tagged alerts on Android replace the previous
  wake's), and opening the app still gap-syncs idempotently (§3 ADR-05
  dedup). The server coalesces nothing — it answers the one call it was asked.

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
  wire, so the summary route **does not bump the sync protocol** —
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
- **Old client → new server:** additive only. The summary route is simply
  never called by old clients; emit sites and socket payloads are
  byte-identical, and nothing else about the server's behaviour changes.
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
3. **Closed-tab path (web):** nothing arrives — no process exists to ask
   with, and the server never knocks. The next visit reconnect-gap-syncs
   (§3 ADR-02) and the startup backlog summarizes once in-app, as today.
4. **Poll path (Android):** the device wakes itself on the periodic task ⇒
   one summary call per signed-in server (watermark + story manifest) ⇒
   local notifications per category through the mobile adapter, built by the
   same center rules (§5) ⇒ tap opens the app, which gap-syncs again
   idempotently.
5. **Return to focus** anywhere discards pending digest silently (dots and
   toasts already spoke) — the rule the center enforces today, now also
   meaning "stop background task, resume sockets" (§5).

## 5. Client design per platform

### The port (as built)

`notify` carries two optional fields beyond title/body: a stable `tag`
(notification identity for replacement — web `Notification.tag`, Android
per-category identifier; Electron behaviour unchanged) and an Android
`channelId` per category. There is **no registration half**: an earlier
draft of this port carried `registerPushEndpoint` for server-initiated wakes
(Web Push/UnifiedPush), inherited from the 1.11 legacy plan; it was removed
when the delivery model settled on client-initiated polling (ADR-03), and
no adapter registers anything anywhere. Screens and the center never moved.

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
  (existing hook effect, same rule), unsuppress sockets. The periodic
  registration stays armed (firings while active are task no-ops). The
  reconnect gap sync runs itself.
- **App goes to background/inactive:** *Android only* — re-arm the periodic
  background task first (`max(setting, 15 min)`; it was already armed at
  start, so no transition races the OS freezing the process), suppress
  realtime sockets cleanly (`ServerRealtimeService.stop()` already exists;
  the sync scheduler suspends with it via `realtimeLinkChanged`), then run
  one immediate check from the still-warm process. The task itself is
  **defined at module scope** in a file the entry graph imports — a headless
  launch evaluates the bundle without rendering, so a definition reached
  only through a component would never exist when WorkManager fires.
  Web/desktop keep today's behaviour: hidden-tab timers are throttled by
  the browser/Electron but the digest cadence (≥5 min setting, 10 default)
  survives throttling, and the socket is the delivery path while the
  process lives. Explicitly stopping web sockets on hide would *create*
  the offline window nothing covers — the opposite of the goal.
- **Logout / account reset / server removal:** cancel the background task,
  clear the coordinator (there is nothing registered anywhere to undo).
  Hooks into the existing `application_resetting` event that already stops
  sockets in `SyncInitializer`.
- **Settings toggles:** category toggles keep their current meaning; turning
  a category on remains the permission gesture (web: `Notification`
  permission; Android: `POST_NOTIFICATIONS` runtime permission).

### Web presenter (while-open only, by design)

The browser adapter delivers in-page `Notification`s while a tab lives —
focused-away included, closed excluded. There is no service-worker push
half: a closed tab has no process to ask with, and the server never knocks
(ADR-03; the earlier hosted-push design this replaced needed a stored
subscription per browser, which this system deliberately does not keep).
The one service worker that exists remains the serverless COI worker
(`coi-sw.js`), untouched.

### Android presenter (the deferred phase, finally)

All native capability arrives through Expo config plugins under
`apps/client/plugins/` (the prebuild/Gradle workflow regenerates `android/`
every release; nothing native is committed):

- **Local notifications:** `expo-notifications` (config plugin declares the
  channel, icon and `POST_NOTIFICATIONS` permission). `MobileNotificationAdapter`:
  real `requestPermission`, `notify` posting to the per-category channel with
  the digest `tag` as the replacement identifier. The adapter stays a
  *presenter*: what to say still comes from the center/background check.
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
- **No server-initiated wake (decision, ADR-03):** an earlier phase of this
  plan added UnifiedPush/Web Push registration so the server could knock on
  a suspended device. It was removed before any real system used it: Keres
  has no device registry server-side and gains none, polling already bounds
  latency to the periodic floor, and a stored endpoint per device is a
  registration surface this system does not otherwise have. Revisit only
  with real-usage evidence that poll latency is a product problem.
- **Lifecycle:** the coordinator's Android arm (§5 above) arms the periodic
  task at startup and keeps it armed across foregrounds (firings while
  active are no-ops). Swiping
  the app away may still kill scheduled work on aggressive OEMs — accepted
  and documented; the gap sync on next open remains the safety net.

### Desktop presenter (unchanged)

§2 covers it: same adapter, same IPC, no tray. The only unification desktop
receives is conceptual — its digest cadence already *is* the shared setting,
which is what lets the 15-minute Android floor feel native rather than
special.

## 6. Server answers; it never knocks

There is no server-side routing to design: the server stores nothing per
device and initiates nothing. Two client-initiated paths reach it, and both
already existed in spirit before this plan:

- **Sockets while alive:** nudges with no content authority, re-reads on
  (re)connect (§1, §4 step 2). The one nudge that carries a reason
  (story.access-revoked) is socket-only by construction — a suspended
  client learns of a revocation from the catalog diff (missingStories /
  previews) on its next ask, exactly as on reconnect today.
- **Summary while suspended:** one authenticated call per server per wake,
  answered from the caller's watermark — the server's clock for the
  timestamped domains, per-story operation versions for stories (ADR-05).
  Stateless per caller: no registry, no coalescing, no fan-out, no queue.
  Rate remains the client's cadence (periodic task floor, ADR-04) plus
  normal authenticated-request limits.

Multi-server is inherent: each server answers only for its own data, and
the client asks each signed-in server once per wake. Nothing about one
server's answer leaks into another's.

## 7. Phases

Order matters: each phase ships alone and leaves the previous behaviour
intact. Test gates follow the repo rule — typecheck + lint per touched
workspace, tests mirroring sources, architecture tests green, locales
(en+pt) complete, `bun run docs:audit` clean.

### Phase 2 — the summary route (first)

1. `packages/shared`: summary request/response schemas (ADR-05).
2. `apps/api`: `POST /notifications/summary` + `NotificationSummaryService`
   computed on read; `notificationSummary: true` capability in
   `/kerescheck`. No table, no migration, no sender.
3. `apps/client`: summary API client with the 1.11 fallback ladder (ADR-06),
   persisted per-server checkpoints, and the pure summary→digest mapping.
4. `apps/desktop`: nothing.
5. Tests: summary semantics per category against both DB drivers (watermark
   boundaries, favourites scoping, manifest pending/new/missing, auth);
   client mapping and checkpoint forward-only rules; center untouched.

Exit criteria: a suspended client learns exactly what changed since its
watermark in one call per server; a 1.11.1 server (flag absent) degrades to
the previews fallback with behaviour no worse than today.

Correction note: this phase originally also built server-initiated push
(Web Push + UnifiedPush registration, a `push_subscriptions` table, VAPID
sender, wake gate) from the 1.11 legacy plan's assumptions. It was removed
before any real system used it (ADR-03): delivery is client-initiated
polling, and the server keeps no per-device registration of any kind.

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

On-device diagnostics: release builds write logs only to the system console
(logcat), unreachable on a sideloaded APK without adb — so every background
check records its outcome (ran-at, servers checked, notifications posted, or
the failure) in a device-only store shown as "Last background check" in
Settings → Notifications. "Never ran" vs "ran, found nothing" vs "ran and
failed" are distinguishable without a PC. One trap lives here: the periodic
callback must not gate on `AppState.currentState` — a headless launch has no
activity lifecycle and that reading can report `active` with no UI alive,
which silently ate every firing. The Android adapter tracks foreground from
`AppState` *events* instead (default background until a real `active` event).

Exit criteria: with the app backgrounded (not swiped away), a collaborator
edit on an unfocused participating story surfaces as one local digest
notification within ~15 min + OS slack; opening the app shows no duplicate
(the checkpoints advanced).

### Phase 4 — server-initiated wake (rejected for now, ADR-03)

UnifiedPush (Android) and Web Push (closed tab) were designed in an earlier
draft of this plan, inherited from the 1.11 legacy plan — which was written
before the current implementation existed and assumed both. Review against
today's system showed the assumption wrong here: nothing in Keres
identifies devices server-side, polling bounds latency to the periodic
floor, and a stored per-device endpoint is a registration surface the
system otherwise does not have. The briefly-built implementation (table,
migrations, senders, registrations) was removed unused. Revisit only with
real-usage evidence that poll latency is a product problem; if it returns,
it returns as its own design, not as an assumption smuggled into the port.

### Explicitly not in any phase

- A server-side notification queue / `unread` table (§3 ADR-02).
- Tray/hide-on-close on desktop (§2).
- iOS background delivery beyond the periodic task (closed-app wake is
  APNs-only; per ADR-03 the server registers nothing, so this stays out).
- Syncing seen-state across devices (separate future decision; checkpoints
  remain device-local).
- Messages in the digest (revisit only with real-usage evidence).

## 8. Open points (decide before the phase that needs them)

1. **Android headless read set** — the Phase 3 wiring binds the real DB
   (`keres.db`) headlessly; a device spike confirms token access and the OS
   time budget on low-end hardware before this is trusted in the field.
2. **Digest default** — stays 10 min on web/desktop; the Android floor is
   `max(setting, 15)`. If real-world Android latency feels broken, the
   lever is the setting, not a new code path.
3. **Closed-tab expectations** — web delivers while a tab lives and says so
   nowhere it needs to: the startup backlog summary covers the gap on the
   next visit, as it always has.

## 9. Where things live (index)

| Piece | Home |
| --- | --- |
| Decision core (accumulate/gate/flush/revoke) | `apps/client/src/services/notifications/notificationCenter.ts` |
| Presenter port (notify/permission/occlusion only) | `apps/client/src/services/notifications/notificationPort.ts` |
| Adapter factory (flavor detection) | `apps/client/src/services/notifications/notificationAdapters.ts` |
| Presenters | `webNotificationAdapter.ts`, `desktopNotificationAdapter.ts`, `mobileNotificationAdapter.ts` (same folder) |
| Composition hook (events, timer, badge) | `apps/client/src/hooks/notifications/useNotifications.ts` |
| News/Timeline probing | `apps/client/src/hooks/notifications/probeKindCounts.ts` |
| Preferences (device-local JSON) | `apps/client/src/utils/ui/notificationSettings.ts` → `client_settings.notification_settings` |
| Settings UI | `apps/client/src/screens/enter-stack/account/NotificationSettingsSection.tsx` |
| Lifecycle coordinator (Phase 3+) | `apps/client/src/services/notifications/` (new) |
| Socket nudges, reconnect gap sync | `apps/client/src/services/servers/ServerRealtimeService.ts` |
| Realtime nudges (unchanged) | `apps/api/src/services/sync/RealtimeSessionService.ts` |
| Per-server change summary (Phase 2, ADR-05) | `apps/api/src/modules/notification/notification.route.ts` + `apps/api/src/services/notifications/NotificationSummaryService.ts`; schemas in `packages/shared/schemas/social/` |
| Summary client + checkpoints | `apps/client/src/services/notifications/notificationSummaryApi.ts`, `notificationSummary.ts`; `apps/client/src/state/ui/notificationCheckpointStore.ts` |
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
- Summary answers carry references and counts only; no category text or
  message body is ever composed server-side.
- The server keeps no per-device registration of any kind (ADR-03): no
  device concept, no endpoint storage, no sender. Every phase leaves the
  previous behaviour intact when the summary capability flag is absent.

## 11. Why there is no registration table (decision record)

An earlier draft of this plan carried a `push_subscriptions` table — one
row per device endpoint the server could wake (Web Push/UnifiedPush) —
inherited from the 1.11 legacy plan, which was written before the current
implementation existed. It was briefly built (table, generated migrations
for both drivers, VAPID sender, wake gate, client registration) and then
removed unused once the delivery model was stated plainly:

- **Nothing identifies devices in Keres.** There is no device/session
  registry server-side, and the summary route needs none: it is stateless
  per caller (watermark + story manifest in, delta out).
- **The client wakes itself.** Foreground sockets and the periodic
  background task are the only transports; both are pull conversations the
  device starts. A stored endpoint would serve only server-initiated wakes
  for processes that cannot ask (closed tab) or to beat the poll floor —
  product value unproven, registration surface real.
- **Excision was free.** No real system used the table, so deleting its
  generated migrations restored the schema chain byte-for-byte
  (`db:generate` reports no changes), and the summary route — the part
  everything actually depends on — never read the table at all.

If push ever returns, it returns with its own evidence and its own design;
it is not a stub waiting in this one.

