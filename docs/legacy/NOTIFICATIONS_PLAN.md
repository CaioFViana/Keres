# Notifications plan

Status: Phase 0 (core + web) and Phase 1 (desktop) implemented; mobile
ports only. Negotiated decisions are recorded in the implementation log at
the end. The plan of record going forward is
[docs/structure/notifications.md](../structure/notifications.md); this file
is kept as history and rationale.

## Categories

Every notification belongs to exactly one category. A single global settings
screen (App Settings, applies to **all servers** at once — a device-level
preference, like the existing unseen stores, not per-server and not synced)
lets the person turn each category on or off:

1. **Stories** — content updates arriving through sync (remote operations
   pulled from a server: a collaborator edited, a chapter changed, and so on).
   Never individual notifications: aggregated into a digest (see below).
   Only for a favourited story, or a story by a favourited author.
2. **News** — official posts published by a server's administrators. Always
   announced: official posts are the important exception to the favourites gate.
3. **Timeline** — authors' posts published on a server. Only posts by a
   favourited author, or posts marking a favourited story (a teaser by a
   favourited author counts — it is their post marking their work). The
   in-app sync toast for the open story and the story-list pending badge are
   sync feedback/state, not notifications: they stay ungated.
4. **Social** — friendship changes and story invitations (being added as a
   reader or writer of a story).

Messages are deliberately not in this list for now: `MessageService`
already announces new messages individually in-app (`handleServerNudge`
diffs the inbox and toasts per conversation). Whether messages join the
digest or stay immediate is an open point below.

## The digest rule (Stories, and the other categories while occluded)

- A notification is only shown when the app is **not in focus** — web
  `document.hidden`, Electron window not focused/minimized, native
  `AppState !== 'active'`. While focused, the existing in-app traces serve:
  toasts, drawer dots, sync conflict banners.
- While occluded, category activity **accumulates** instead of notifying per
  event. Every **10–15 minutes** a single digest flush shows at most one
  summary (counts per category, with the server named) — see the open point
  on one-summary vs per-category notifications.
- Becoming focused again discards the pending digest silently: the person is
  looking at the app, and the dots/toasts already said everything.
- Stories count **applied pulls** by default — in practice the open story, the
  only scope the sync engine pulls (and it counts instantly, in-app, never by
  digest). An opt-in settings toggle (“Notify unfocused stories”, off by
  default) also counts stories that are not the open one, **without pulling
  them**: per story, the digest line is the pending operations on its server
  (`lastOperationVersion` from the nudge/previews minus the local pull
  cursor), named with the story title and server — “{title} · {X} updates ·
  {server}” — recomputed at flush so a story opened and synced in the window
  drops out. At startup a backlog of such stories is summarized in one notice
  (“Updates in X, Y and Z”) instead of one per story. From any stack or
  screen, since the sockets live at the app root. No background pull: the
  local copy catches up when the story is opened, as before.
- The 10–15 minute window fits the existing sync cadence: live sockets relax
  the sync timer to 5 minutes (`LIVE_SYNC_INTERVAL_MS`), so by flush time the
  local database already holds the changes being summarized. Hidden-page
  timer throttling (Chrome/Electron throttle hidden timers) does not break a
  10-minute cadence.

## Where the data already lives (per category)

| Category | Authoritative source today | Client checkpoint today |
|---|---|---|
| Stories | Server operation log; client pull cursor (`lastServerSyncedLog`) | Applied remote ops land locally via pull |
| News | `news_posts` table (`kind=official`, `publishedAt`) | `unseenNewsStore` (newest seen vs observed `publishedAt`) |
| Timeline | `news_posts` table (`kind=user`) | None yet — needs the same checkpoint pattern |
| Social | Friendships/invitations read back by their sync services, which already diff | Partial (invitation/friendship syncs announce via stores) |
| Messages | Server inbox (online-only, server is the only copy) | `unseenMessagesStore` + `handleServerNudge` diff |

## Study: server queue vs. client asks and decides

### Option A — client asks, client decides (no server change)

The client derives every category from data it already fetches: sync pull
results for Stories, a light `limit=1` probe per server at flush time for
News/Timeline (the same probe `useUnseenNewsProbe` already does for News),
the friendship/invitation sync diffs for Social. The "seen" checkpoints stay
on the device only — which is the existing privacy contract: the unseen
stores state explicitly that the server never learns what was read.

Pros: zero server work; checkpoints stay device-local; no second copy of the
truth to drift (a queued "new post" whose post was deleted before reading
must be reconciled anyway). Cons: only works while the client process is
alive (the agreed scope for desktop/web); a closed mobile app cannot ask.

### Option B — server-side notification queue

A per-user queue table populated by every write path (post published, sync
op accepted, invitation sent, message sent), drained by the client or by a
push sender.

Cons, decisive in this codebase: it **duplicates durable sources that
already are queues**. The sync operation log with its per-client cursor is
already a durable queue for Stories; the messages inbox is already the
queue for messages; `news_posts` with `publishedAt` is already the queue for
News/Timeline. The realtime event bus (`EventManager`) is in-memory only and
loses everything on restart, deliberately: on reconnect the client re-reads
instead of trusting redelivery. A queue table would be a fourth copy, fed by
many emit sites, needing its own reconciliation against deletions and
edits — and it pressures moving seen-state to the server, breaking the
device-only checkpoint model above.

### Option C — hybrid (recommended)

Client-decides now (Option A). When mobile push arrives, the server gains
only a **generic wake nudge** ("activity on a server", no content, no
category), derived at send time from the same authoritative tables — still
no queue table. On wake, the client pulls and decides categories locally
under the same settings. If seen-state ever needs to sync across devices,
that is a separate, later decision.

## Phases

### Phase 0 — web (title badge + Notification API)

- Badge `(N)` prefix in `document.title` composed centrally in the title
  helper from the unseen counters, so it coexists with per-screen titles.
- `Notification` API when the tab is hidden, permission requested from the
  settings toggle (a user gesture), never at startup.
- Digest flush produces the body text; the title badge is the zero-permission
  fallback everywhere.

### Phase 1 — desktop (app open only)

- Electron `Notification` from the main process behind a preload bridge
  (same pattern as the existing media/auth bridges); click focuses the
  running window. No tray, no hide-on-close: the user explicitly does not
  need notifications while the app is closed, so the window lifecycle does
  not change.
- Works on Windows (toast/AUMID), macOS (Notification Center; reliable in
  packaged builds), Linux (libnotify/freedesktop where supported).

### Phase 2 — mobile later; ports only now

- The client port (below) is defined now with a stub mobile adapter, so
  screens and the center never know mobile exists.
- Android closed-app delivery without a contracted third party: see
  "Android" below. iOS closed-app delivery is APNs only; deferred with the
  same port.

## Android: receiving while closed, without a third-party service

The honest answer: **real-time + app closed + no intermediary — pick two.**

- **Foreground**: already works (one socket per server).
- **Background** (app in recents, screen off): the OS suspends the JS
  runtime and restricts network/syncs for standby apps; the socket dies
  silently. Battery-optimization exemption exists but the platform reserves
  it for cloud-messaging services, and OEM battery managers kill processes
  regardless. A persistent foreground service keeps a socket alive only
  while the app lives, with a permanent visible notification, battery cost,
  and death on swipe-away.
- **Closed** (process dead): the server cannot reach a device behind NAT.
  The only channels that wake a dead app are OS-maintained distributors.
  Without any distributor, the fallback is scheduled polling (WorkManager,
  ~15 minutes minimum, further deferred by Doze) — delayed, not real-time.

The no-contracted-third-party path is **UnifiedPush**: the Keres server
sends standard Web Push (encrypted, VAPID keys generated by the server
itself) to an endpoint the device registered, and a distributor app on the
device delivers it. The distributor can be external and self-hosted (ntfy,
NextPush) or embedded in the app using the device's Google Play Services
without any Firebase project or account for the server operator. Either way
the server's role is one HTTPS POST with a generic payload.

Sources inspected for this section:

- https://unifiedpush.org/developers/spec/android/
- https://unifiedpush.org/users/distributors/
- https://unifiedpush.org/developers/implementations/
- https://source.android.com/docs/core/power/mgmt

## Architecture (hexagonal, as the codebase already does)

One client port in a notifications service, adapters selected by the existing
client-flavor detection (the same shape as the media store's two backends):

- **Port**: `notify(event)`, `requestPermission()`, `isOccluded()`, plus the
  future `registerPushEndpoint(serverId)` and a notification-response
  listener. Notification events carry a category, a server id, counts and a
  navigation target — never rendered text (localization stays in the center
  that owns the strings the user already sees).
- **Core**: consumes unseen-store transitions (News, Timeline once it has a
  checkpoint store, Messages), sync-applied remote changes (Stories) and
  social sync diffs; applies the global category toggles; accumulates while
  occluded; flushes the digest on the 10–15 minute window; discards pending
  items when the app becomes focused.
- **Adapters**: web (`Notification` API + title badge), desktop (Electron
  bridge → main-process `Notification`, click focuses the window), mobile
  (stub now; UnifiedPush/Web Push later, behind the same port). The server
  push sender, when it arrives, sits behind its own port with a Web Push
  adapter; nothing in the client changes then.
- **Settings**: one global screen section in App Settings toggling the four
  categories for all servers (device-local preference). Messages keep their
  current immediate in-app announcement unless the negotiation below decides
  otherwise.

## Validation plan (for the implementation turns)

- Unit tests: center derivation/coalescing/gating with a fake adapter;
  category toggles filtering at flush; title badge composing with per-screen
  titles; Timeline checkpoint store mirroring the News one.
- Desktop: tests for the IPC notify handler and click-to-focus; manual
  check minimized/unfocused on Windows, macOS and Linux.
- Web: hidden-tab delivery and `(N)` title with two tabs; permission denied
  path falls back to title only.
- Repo gates: typecheck and lint for touched workspaces, architecture tests
  (screens must not import adapters), locales and docs audits.

## Open negotiation points

1. **Digest shape**: one summary notification per flush (category lines in
   the body) vs. one notification per category (up to four). Recommendation:
   one summary — click focuses the app and the existing dots navigate.
2. **Revocation urgency**: a story access revocation (and a story invitation
   expiring) arguably should bypass the 10–15 minute digest and notify
   immediately (still only when occluded). Recommendation: yes, as an
   "immediate" subclass inside Stories/Social.
3. **Messages**: stay immediate and individual (current behavior, fits a
   conversation) or become a fifth digest category? Recommendation: stay
   as-is for now; revisit with real usage.
4. **Window length**: 10 vs. 15 minutes, fixed or a setting. Recommendation:
   10 minutes fixed (the live sync cadence is 5, so data is already local);
   no setting until there is evidence anyone wants one.
5. **Mobile distributor** (deferred, recorded for later): embedded
   distributor via Play Services (zero friction, no operator account) vs.
   external self-hosted distributor such as ntfy (zero Google, extra app
   for the user to install and point at a server).

## Implementation log

### Phase 0 — core + web (done)

- Negotiated decisions folded in: **one summary notification per flush**;
  the window is a **client setting** (5 / 10 / 15 / 20 / 30 / 60 minutes,
  default 10); **messages stay immediate and individual**, unchanged from
  today; a **revocation cancels the pending digest** and only its own
  notification (category Social) is shown.
- Client port + center (`notificationCenter`): accumulates Stories (distinct
  stories per server from applied remote sync changes) and Social
  (invitation/friendship diffs) while occluded, probes News/Timeline counts
  at flush against the unseen checkpoints (with an announced-baseline so a
  digest never repeats itself), discards pending on focus, and applies the
  category toggles at both accumulation and flush.
- New `unseenTimelineStore` mirrors the News one (device-only checkpoint,
  cleared by opening the Timeline tab); the tab now marks it seen.
- Settings: one global Notifications section in App Settings (four category
  switches for all servers + digest interval picker), persisted as one JSON
  column on `client_settings` (migration 0063), parsed forgivingly with the
  same raw-JSON precedent as tutorial progress.
- Title badge: `(N)` prefix composed centrally in the title helper from
  unseen conversations + enabled unseen categories.
- Adapter: web (`Notification` API + occlusion tracking) is live; mobile is
  the documented stub. Revocations emit a typed `story_access_revoked`
  event from the realtime service before the local copy is dropped.
- Verified: typecheck + lint (client), center/settings/store/browse tests,
  locales audit.

### Phase 1 — desktop (done)

- Preload bridge `keresNotify` (same contextBridge pattern as media/auth)
  → main-process handler `notify:show` in `notifyIpc.ts`: trusted-renderer
  check like every channel, one `Notification` per ask, click focuses the
  running window (restored if minimized). Empty payloads are a quiet
  `false`, never a blank notification.
- Client `DesktopNotificationAdapter` preferred by the factory whenever the
  bridge exists, ahead of the web adapter; occlusion tracked from window
  focus plus document visibility. No tray and no hide-on-close: by design
  this only notifies while the app is open (focused-away or minimized).
- Verified: desktop typecheck + lint + full suite (139), preload/IPC
  coverage for the new channel, client typecheck + lint + adapter tests,
  repo-wide `knip` clean.

### Favourites gate (done)

- Only favourited authors and favourited stories announce: the Timeline probe
  asks with the feed's own favourites narrowing (`feedQueryForSource`), and
  the Stories surfaces (applied pulls, unfocused pendings, startup backlog)
  ask `isNotifyWorthyWork` before feeding the center. News always announces.
  The story-list pending badge and the open story's sync toast stay ungated —
  they mirror sync state instead of delivering a notification.
- The author's works match on the account id: `TimelineFavoriteAuthor` gained
  an optional `userId` (the account's own favourites list), carried into the
  device set, because publications and synced stories name their owner by id.
  A favourited author's teaser post announces through the Timeline probe —
  his post marking his not-yet-published work — collaborator or not.
- The account favourites are reconciled at the app root
  (`useNotifications`), not only where the feed reads, or favourites made on
  another device would gate nothing until the feed opened.

