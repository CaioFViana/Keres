# Plan: News and Timeline (server posts)

Status: **phase 1 implemented** (text + images, both sides; the refresh finding of §17 was
also fixed). Video (§12) and the web composer (§15) remain later phases.
Recorded on 2026-12-12, from an investigation of how the API serves the landing page and the
showcase today. Translated to English and corrected against the built code on 2026-12-13;
where a section below describes the pre-feature state, it says so.

## 1. The idea

A server feature, in two separate collections that share one model:

- **News** — official posts of the server, written by an administrator from the panel
  (`apps/web`, at `/admin`). They carry the **Admin** badge and the poster's name.
  They are the server landing page's `/news` page and the showcase's News tab.
- **Timeline** — posts of ordinary users, written from the Keres app
  (`apps/client`). An author uses posts to talk to their fans — teasers,
  announcements, behind-the-scenes. They appear on the author's public timeline
  (web showcase and inside the app) and may appear in a global feed.

The two are **separate tabs**: an official post never enters a
user's timeline, and a user post never enters News. An administrator account can
also act as an ordinary user: through the app, its posts are ordinary user posts,
subject to its tier, and go to its timeline; through the panel, they are official.

Core rules, decided:

- The user **does not post from the website**. They post from the app. The website
  (landing + showcase) is read-only.
- A post may **mark a story of its own author** (e.g. "teaser of
  story X"). Only the author's own stories — no collaborator's, no one else's
  story in this version.
- The system **does not go through the sync engine** and **does not count against the limits of
  the marked story**. The post is 100% independent, editable afterwards, with an
  edited badge.
- **A draft exists from phase 1**, on both sides (administrator in the panel,
  user in the app).
- **Video waits for phase 2.** Phase 1 is text + images, aimed at
  news and community.
- The adult-content flag is **manual when no story is marked** and
  **inherited from the story when one is**.
- News and timeline must be **visible and usable inside the app**, in
  their own drawer entry (see §9), not as one more tab in the showcase browse,
  which is already full.
- On the landing, News is **its own `/news` page** in blog structure
  (list + post detail), not a section of the home — the home is already long and
  a list of posts would clutter it (see §10).
- There are **both feeds**: the global one (all authors) and the per-profile
  one (an author's timeline). Neither replaces the other.
- **Comments are outside this phase.** Instead, posts have
  **reactions from a fixed enum**: each enum value is a different emote,
  rendered today with standard symbols/emotes. The values belong to the
  platform and may become customisable in the future without migrating data — the database stores
  only the enum value (see §6.5).

## 2. How the server landing page is generated today (context)

> Recorded before phase 1; the facts below are unchanged, except where §10 notes what phase 1 added.

There is no per-request generation and no SSR. It is a prior static build served by the API:

- `apps/site` has two builds of the same code:
  - GitHub Pages: `vite.config.ts`, base `/Keres/`, output `dist/`, with
    `.nojekyll` and a copy of `index.html` to `404.html`;
  - Server: `vite.landing.config.ts`, base `/_landing/`, output
    `dist-landing/`, and a `define` of `VITE_SITE_VARIANT=landing`.
- The API's `prebuild` runs the web, hosted-client and
  `site:build:landing` builds; the packager copies the four bundles from
  `WEB_BUNDLES`, requiring `index.html` in each.
- At boot, `loadWebSurfaces` resolves each bundle once; a missing bundle only
  takes its own surface down.
- Routes: `GET /` serves the landing index if `isLandingEnabled` (otherwise
  it redirects to the hosted client, the showcase or Swagger); `/_landing/*`
  serves the files; `/terms` and `/privacy` serve the same index. The files
  use a prefix because mounting at `/` would shadow `/api`.
- The landing frontend has no router: it reads `window.location.pathname`
  only to choose between home and legal document. Any other path falls into
  the catch-all that redirects to `/` — a `/news` page needs an
  explicit registration, following the `/terms` precedent (phase 1 did this, §10).
- The variant is resolved at build time (`isLandingBuild`): tiers,
  contact, official section and legal pages exist only in the server build.
  This mechanism is what guarantees "News does not go to GitHub Pages".
- Data comes at runtime, with URLs relative to the server serving the
  page: tiers, contact, showcase config. A failed probe is treated as
  off.

## 3. How the showcase is served today (context)

> Recorded before phase 1; rows superseded by phase 1 are marked as such.

- Second build of `apps/web` (`--mode showcase`): entry `showcase.html`
  renamed to `index.html`, base `/_showcase/`, output `dist-showcase`.
- Pages at `/showcase` with an SPA fallback; `BrowserRouter` with basename
  `/showcase` in production. Routes at the time: story home, story and
  reader, authors, author, packs, about. Phase 1 added `/news`, `/news/:id`,
  `/timeline` and `/timeline/:id`.
- The public API (`/api/public/*`) answers 404 with the showcase off,
  except `/config`. The landing's own calls (tiers, contact) live in a
  sibling module, outside that guard, so they work without the showcase. The news routes also
  live outside the guard: official posts answer when the landing is on, even with the showcase off.
- The switches live in the singleton `showcase_settings` table, all
  off by default: showcase, hosted client and landing have independent
  controls.
- An author page then existed only for accounts with a story visible
  to that visitor; without one it answered as if the user did not exist. Phase 1:
  a visible published user post also makes the author page exist. Bio,
  links and theme are plain text, never interpreted as markup.
- Pagination already standardised: `limit`/`offset` with the total in `X-Total-Count`
  on public listings; ETag/304 on the story listing.

This sustains the feature with no new bundle:

| Piece | State at the time | Reuse |
| --- | --- | --- |
| Server landing | Separate build with a variant | A `/news` page only under `isLandingBuild` |
| Web showcase | Router + SPA fallback | News tab + timeline on the author |
| Public reading | `/api/public/*` with a guard | Paginated post feed |
| Media bytes | `media_blobs` + local/S3 storage | Post attachments |
| Per-plan limits | `TierEnforcementService` | User post quotas |
| Administrator writing | Panel at `/admin` with `requireAdmin` | Official post CRUD |
| Public profile | Author in the showcase, edited in the app | Per-author timeline |

## 4. What not to reuse

- **The current blob route** (`/media/:storyId/blobs/:hash`) is tied to a
  story and requires writer permission on it. Posts need their own
  analogous route, with no story.
- **The sync engine and the entity registry.** A post is not story data:
  it has no required `storyId`, does not go to the operation log, has no local
  client table, and enters no story export. The whole "add an
  entity" checklist does not apply.
- **A composer in the web showcase.** The login there exists to unlock the adult shelf
  (and, since phase 1, to react); the surface was designed as read-only.

## 5. Data model (as implemented)

One posts table per server (migrations in both dialects, Postgres and
SQLite, like all the others), plus attachments, reactions and a publication log:

| Field | Type / rule |
| --- | --- |
| `id` | text, ULID as in the rest of the schema |
| `authorUserId` | FK to `users`; who wrote it, administrator or not |
| `kind` | `official` or `user`, fixed by the writing route (see §7) |
| `title` | bounded text |
| `body` | plain text, paragraphs by line break |
| `referencedStoryId` | nullable FK to `stories`; the author's own story only |
| `isNsfw` | manual flag; only counts when no story is marked (see §6) |
| `status` | `draft` or `published` |
| `isHidden` | separate moderation switch: hidden from public reading, restorable |
| `publishedAt` | null until the first publication; immutable afterwards |
| `createdAt` / `updatedAt` | `updatedAt` drives the edited badge |
| `isDeleted` / `deletedAt` | soft-delete, the schema standard |

Attachments in their own table, linking a post to its blob by hash:

| Field | Rule |
| --- | --- |
| `id` | text, ULID |
| `postId` | FK to the post |
| `hash` | **deliberately not an FK** to `media_blobs`: a plain column, so a blob can outlive or precede its referencing rows and one hash can serve several posts (see §13) |
| `mimeType` / `sizeBytes` | copied from the blob at upload |
| `sortOrder` | display order |
| `caption` | optional caption |
| `createdAt` | creation time |

Reading indexes: `(kind, status, publishedAt desc)` for the feeds and
`(authorUserId, status, publishedAt desc)` for the per-author timeline.

## 6. Business rules

### 6.1 Lifecycle

- Creating saves as a **draft** by default; publishing is an explicit action
  (`publishedAt` is born at the first publication).
- Published, a post can only be **edited** (title, body, reference,
  attachments, manual flag) or **deleted**. **Unpublishing does not exist** — a recorded decision:
  published never returns to draft. Whoever wants a post off the air
  deletes it (soft-delete; an administrator can too, §14).
- Editing never changes `publishedAt`: an edited post **does not return to the top** of the
  timeline or the feed.
- **Edited badge:** shown when the post is published and
  `updatedAt > publishedAt` (with a small clock tolerance).
- Edits **do not consume** the daily quota, which counts only publications
  (see §11).
- A draft is visible only to its author — and, for official posts, to any administrator.
  Drafts of user posts are not listed to the administrator as editable
  content; the administrator can hide/delete a published post, never edit
  someone else's text (see §14).

### 6.2 Story reference

- Optional. When present, the server requires: the story exists, is not
  deleted and `stories.userId === authorUserId`. Nothing more is required —
  in particular, the story **need not be published** in the showcase;
  a teaser of a story not yet launched is the main case.
- The reference is only a display link. It does not publish, does not appear
  as a publication, and counts no entity or storage of the story.
- On reading, it resolves live: the current title with a link to the story in the
  showcase when it is published and visible to that visitor; only the
  title, with no link, when it exists but is not published or not visible;
  the reference omitted entirely when the story was deleted. The post
  remains intact in those cases.
- In the client, the picker lists the author's own local stories on that
  server. A story not yet synced is refused by the server
  with a clear message — the server is the authority.

### 6.3 Adult content

- No marked story: the author's manual flag counts.
- With a marked story: the live `stories.isNsfw` counts, as the
  showcase catalogue already does with stories. The manual flag stays recorded
  and counts again if the reference is removed.
- In the composer, marking a story locks the toggle showing the
  inherited value; unmarking unlocks it with the previous manual value.
- Reading an adult post uses the same viewer gate as stories
  (verified session + `showNsfw` opt-in), never a new mechanism.

### 6.4 Visibility

- A published user post: visible only with the showcase on, an active author
  and a non-deleted account — the same family of rules as the catalogue.
- A published official post: visible on the landing when the landing is on;
  in the web showcase and in the app when the showcase is on.
- The author's public page now exists when the account has a visible story
  **or** a visible published user post. An account with only drafts
  remains publicly non-existent.
- Public listings: `limit`/`offset`, `publishedAt DESC` order, total in
  `X-Total-Count`, following the current authors pattern.
- **Both feeds exist at once**: the global one (all authors) and the
  per-profile one (filtered by author). They are the same query with or without an
  author filter, exposed on their own surfaces (§8, §9).

### 6.5 Reactions

Comments are outside this phase. Instead, every published post can
receive reactions from a **fixed emote enum**: each enum value is a different emote,
and the drawing keeps only the value — never the rendered symbol.

Initial set proposed (standard symbols, no asset cost):

| Enum value | Initial symbol |
| --- | --- |
| `like` | 👍 |
| `love` | ❤️ |
| `fire` | 🔥 |
| `applause` | 👏 |
| `wow` | 🤯 |
| `joy` | 😂 |

Recorded rules:

- A `post_reactions` table with `postId`, `userId` and `reaction` (the enum value, as text),
  unique per `(postId, userId)`.
- **One reaction per user per post.** Reacting again with another value switches
  the previous one; reacting with the same value removes the reaction (toggle). No
  history in this version.
- The enum lives in the shared package, together with the value → standard-symbol mapping.
  Screens resolve the symbol through that map, never store an emoji
  directly. When the platform's emotes become customisable, only the map (or
  a server configuration) changes: no existing data needs to migrate,
  because the database stores the value.
- Public readings return, per post, the count per enum value already
  aggregated on the server and — for a visitor with a session — what their own reaction is.
  List counts are batch-aggregated, one `GROUP BY` per page, never an
  N+1 per card.
- Reacting requires an account: in the app, the server session; in the
  web showcase, the login that already exists for the adult shelf. An anonymous visitor reads
  the counts but does not react.
- **There are no tier limits for reactions, of any kind.** Recorded by
  decision: neither posts per day, nor quantity per post, nor total — reacting,
  switching or removing is unlimited for any account, including the free one,
  and no tier field controls it. Reactions are not posting: they do not
  consume tier quota (the §11 family is only for user posts) nor
  enter the publication log.
- The post's own visibilities apply: only a published post visible to that
  viewer can be reacted to or counted for them. Hiding/deleting a post
  hides its reactions with it.
- Applied premise (confirmed in the implementation): reactions apply to
  posts of both `kind`s, official and user, including the author
  reacting to their own post.

## 7. Writing

### 7.1 Administrator, through the panel

- A new panel page (`apps/web` admin) with a paginated list, create,
  edit, publish, delete and image attachments — the same mould as the
  messages/tiers/stories pages.
- Route `/api/admin/news-posts` with `requireAdmin` (checked against the database per
  request, never from the JWT). Every write fixes `kind=official`.
- New entries in the request-audit rules, like the other administrative
  actions.
- An official post does not go through tier quota (see §11), but remains subject
  to the server's global file ceiling.

### 7.2 User, through the app (`apps/client`)

- New screens in the server-management stack, next to the public-profile
  screen: **"My posts"** (drafts and published, with status and edited
  badges) and the **composer** (create/edit, save draft or
  publish, attach images, mark an own story, adult toggle
  locked/unlocked per §6.3).
- A new API service in the per-server pattern already used in the client
  (`clientFor(server)` with the account's token on that server), with its own
  authenticated routes, e.g. `/api/user/news-posts` and
  `/api/user/news-posts/:id/publish`. Every write fixes `kind=user` —
  including when the account is an administrator, because the route is the user's.
- **Online-only**, like the public profile: with no connection, it shows the standard error
  instead of queueing locally. No local table, no sync.
- When the server's showcase is off, the composer blocks publication
  with the warning already used by the public profile, because the server
  refuses publication in that state.
- Plan and remaining quotas shown in the composer from the account's plan
  that the client already fetches per server.

### 7.3 Media upload

- It follows the gallery flow: pick the file on the device (the picker and MD5 already
  exist in the client for gallery media), ask the server which
  hashes are missing, upload only the missing ones to the new post-media route,
  and the post references the hashes. Bytes first when there is no post yet:
  the draft is created before the upload, so there is never an orphan blob with no post.
- Phase 1 validation accepts **images only** (PNG/JPEG/WebP/GIF/BMP and
  raster kin from the already-supported list), with a per-file ceiling
  no greater than the global `MEDIA_MAX_BYTES` ceiling. SVG stays out: the
  showcase-logo precedent excludes SVG precisely so as not to carry script.
- Video types are refused with a clear error in phase 1 (see §12).

## 8. Reading in the web showcase

- New `/news` route (official list) and the navigation gains the News item.
  Official posts display the **Admin** badge, the authoring administrator's name and avatar,
  the date and the edited badge when applicable.
- The author page gains the **timeline** section with that author's published user
  posts, paginated, newest first. Official posts of the
  same administrator do not enter here.
- **Global user feed**: its own `/timeline` route in the web showcase,
  with its own navigation item, listing published user posts of
  all authors, newest first. It is the same query as the per-profile timeline without
  the author filter (§6.4) — both feeds coexist.
- Post cards show the reaction counts (§6.5); a visitor with a session
  reacts straight from the card and the detail, an anonymous one does not.

## 9. Reading inside the app

Decision: **its own drawer entry**, outside the showcase browse. The current
browse tabs (`stories | authors | packs`) are already full, and News is not
a list of stories.

- New **"News"** drawer entry with its own stack, in the mould of the
  showcase stack: the root lists the servers (default server first, then the
  registered ones; a visitor by pasted link remains possible, reusing the
  existing link field), and each server opens that server's News screen.
- The News screen has two internal tabs, mirroring the separation of the collections:
  - **News** — published official posts, with the Admin badge and author;
  - **Timeline** — global feed of published user posts of all authors
    of that server, newest first.
- Both paginate by `offset`/`limit` with the paginated hook the browse already
  uses. Reading follows the same rule as the showcase in the app: a registered
  server sends the session (the adult shelf appears to whoever is entitled), a
  visitor reads like any site visitor.
- The **per-author timeline** also appears on the author screen inside the app,
  as a section below the stories, fetched from the author's own posts endpoint —
  without bloating the shared author-page payload that the
  client and the web consume today.
- "My posts" (drafts, edit, publish, delete) lives in the
  server-management stack, next to the public profile — it is the user's writing
  surface (§7.2), separate from the public reading above.

## 10. Landing: its own `/news` page

Decision: News is **its own page in blog structure**, not a section
of the home. The home is already a long page of stacked sections; a list of
posts there would clutter the reading and would have nowhere to grow.

- Only in the server build (`isLandingBuild`), listing published officials
  of the server serving the page.
- Blog structure: **list** at `/news` (title, cover image when
  present, excerpt, date, edited badge if any, reaction counts) and **detail**
  at `/news/:id` (full post with attachments in order, story reference
  when marked, administrator author with badge, reaction **counts** — reacting itself needs the showcase login, since the landing has no login; see §8).
- The landing has no router: the page follows the legal precedent — the `App`
  reads the pathname and switches list/detail — and the API registers the routes
  explicitly (`GET /news` and `GET /news/*` serving the same index, like
  `/terms` and `/privacy`), because the current catch-all would redirect a reload
  to `/`. Without registration, a bookmark and F5 break.
- The landing navigation gains the **News** item pointing to `/news` (not
  a section anchor). The home may gain at most a short teaser with a link,
  no post list.
- Detail by `id` in v1. A title slug waits, if SEO ever asks —
  the `id` does not change, so migrating the URL later does not break the model.
- On GitHub Pages the `pages` variant renders no menu item, route or
  API call: no dead link.

## 11. Tiers and quotas (user posts only)

A new family of ceilings on the user tier, in the current convention — a nullable
column, `null` = unlimited, `0` = forbidden — without touching any limit of the
marked story:

| Quota | Where it is checked |
| --- | --- |
| Published posts per day (`maxNewsPostsPerDay`, rolling 24h window) | At publish time; recorded in its own log in the mould of `publication_log`/`message_log` |
| Media bytes per post (`maxNewsMediaBytesPerPost`) | On draft creation/edit |
| Images per post (`maxNewsImagesPerPost`) | On draft creation/edit |
| Total post-media storage (`maxNewsStorageBytesTotal`) | On draft creation/edit, drafts included |

Details:

- The byte count uses the blob's **real recorded size**, as already
  done for galleries, so declaring zero cannot raise the whole ceiling.
- The 24h window is rolling (not "per calendar day"), like publications':
  it needs no timezone and does not free quota at midnight. Deleting a post does not
  refund the day's quota; editing does not consume either.
- An official post goes through **no** quota — its author is the server's
  operator. The global per-file ceiling still applies.
- Each new tier field crosses the usual places: the shared
  schema (`TierCreateInput`, `AccountPlan`, public tier), the table
  in both dialects, the admin tier route, the tier form in the panel
  (with the storage field reusing the existing units input) and, if shown on the
  landing, the public tier payload.
- The known count-by-reading race (two simultaneous requests at the
  limit both pass) is the same one accepted today for publications and messages:
  a plan ceiling, not a financial limit.

## 12. Video: deferred to phase 2

Phase 1 is news and community in text + image. Video stays out because,
today, media is served as a whole file by the API:

- there is no `Range` support in blob delivery, so `<video>` does not seek
  properly nor start fast;
- there is no transcoding or server thumbnail — covers and images are
  served as originals;
- in the local backend, the bytes pass through the API process; on S3 there is already
  a `presignGet` in storage (used today with a short TTL for publication
  downloads).

What phase 2 must design:

- range delivery on the post-media route, or a long-lived signed URL for
  public video (and a short-lived, gated one for adult);
- poster: the client already generates a local thumbnail of gallery videos, so the
  poster can be uploaded from the device together with the file;
- per-post video counts and per-post video bytes on the tier, in the same mould
  as §11;
- a separate size ceiling for video, instead of the single media ceiling.

Until then, post validation refuses video types with a clear error, even though
the story gallery accepts them.

## 13. Blob lifecycle (mandatory care)

The sweep that deletes unreferenced blobs looks only at references in
galleries. Post attachments must enter that check — a live reference
in both tables — or a live post's media would be deleted after the current
seven-day grace period. The same goes for "referenced" counting
on delete: a deleted post frees its blob for the sweep; a deleted user
account hides its posts from public reading under the visibility rules
(§6.4) without deleting bytes from under other authors who
reuse the same hash.

## 14. Moderation, audit and compliance

- Every administrative write enters the request-audit rules
  (`admin.news_post_*`), like the panel's other actions.
- An administrator can **hide** (the separate `isHidden` switch, restorable) and
  delete a user post from the panel. Never edit someone else's text. (Basic moderation
  shipped in phase 1; the reinforced form is §15's optional item.)
- User posts are user-generated public content. The current
  evidence-hold targets are story, user, message and publication — they do not
  include posts. If compliance demands the same care, the moderation phase
  adds the `news_post` target with capture in the compliance
  service. It stays an explicit decision, not an assumption.
- The body is always plain text in this version: there is no markdown renderer nor
  sanitiser on the web surfaces, and the public-bio precedent is never to
  interpret author markup. Markdown, if it ever enters, needs its own
  sanitisation dependency.

## 15. Phases

### Phase 1 — text and images, both sides

- API: tables (posts, attachments, post publication log, reactions) in
  both dialects; paginated public routes (officials, global timeline,
  per-author timeline, media) already with aggregated reaction counts; admin
  CRUD/publish routes; user routes (my posts,
  create/edit/publish/delete, status and media upload, react/switch/
  remove reaction); §11 tier enforcement; blob-sweep extension (§13).
- Admin panel: posts page with draft/publish/edit/delete and
  image upload; new tier fields on the tier form.
- Landing: its own `/news` page (list + detail) only in the server
  build, with routes registered in the API (§10).
- Web showcase: officials' News tab; `/timeline` route with the global
  user feed; timeline section on the author page; reactions on cards and in the
  detail for whoever has a session.
- App: News entry in the drawer with News/Timeline tabs; timeline on the
  author screen; reactions in reading; "My posts" and composer in the
  server-management stack, with an image picker, an own-story picker and an adult toggle
  inherited/manual.
- New shared schemas for post, attachments, the reaction enum with the
  standard-symbol map and the tier quotas.

### Phase 2 — video

Range or a signed URL for video, a poster from the device, video quotas on the
tier and its own size ceiling. Nothing in the phase 1 model needs to change:
`mimeType` and `sizeBytes` are already on the attachment from the start.

### Optional phase 2 — composer in the web showcase

Recorded as reasonable and deferred: a user-post composer inside the
web showcase, only when the origin is a registered server and there is an active
session (a link visitor never posts). It would reuse the same
authenticated user routes from phase 1 — no new writing endpoint,
just the last surface.

- The concrete case is the logged-in author reading their own story in the showcase and
  posting the teaser without opening the app (a contextual button on their own
  story's page).
- **Prerequisite:** fix the showcase session refresh (§17). That fix shipped with
  phase 1 (see the closing note in §17), so this prerequisite is met; the composer itself
  remains unbuilt, and without it a web composer would lose the session in the
  middle (1h access token).
- Phase 1 keeps a single writing surface: the app. Whoever is in the
  browser already posts through the hosted client, which is the app in the browser.

### Optional — reinforced moderation

An evidence-hold target for posts, a post-report flow and a moderation
queue in the panel, if compliance asks (§14). Basic moderation (hide/delete)
already shipped in phase 1; this item is only the reinforcement.

## 16. Open questions

Resolved in this review: the landing has its own `/news` page (§10); the global
and per-profile feeds coexist (§6.4, §8, §9); comments are out of phase 1,
with fixed-enum reactions in their place (§6.5).

Premises applied as recorded in the implementation (revisit if another intent was meant):

- Reactions apply to posts of both `kind`s and to the author themselves (§6.5).
- One reaction per user per post, with switching and removal by repetition (§6.5).
- An initial set of six emotes with standard symbols (§6.5); the final list
  is a product decision, and changing symbols later touches no data.

Open, without blocking phase 1:

- A title slug in blog URLs (§10): only if SEO asks.
- Comments: a new feature on this base, if it ever enters, with its own
  tier quota and moderation (§14).

## 17. Related finding: showcase session with no refresh (bug) — resolved

Investigated while evaluating the web composer: **the showcase session expired in 1h
with no renewal, and that was a bug**, not a server limitation. It is fixed (see the closing
note below).

- The server login always returns `{ accessToken, refreshToken }` in the
  response body (1h access, 7-day refresh). The
  `session: 'token'` mode only suppresses the cookies, on purpose: there is a single
  cookie pair per origin and it belongs to the hosted client; the panel and
  the showcase cannot rotate it.
- `/auth/refresh` accepts the refresh token in the request body, not only in
  the cookie, and returns a new rotated pair.
- The showcase client, however, destructured **only** the `accessToken` from the
  login response and kept it in `sessionStorage`; the `refreshToken` was
  discarded. When the access expired, `fetchViewer` returned `null` and the
  provider treated the viewer as anonymous: the adult shelf vanished mid-reading, with no
  warning, and a reaction or web composer would have failed the same way.
- The app already did the right path: it keeps the token pair per server and
  renews by calling `/auth/refresh` when the access expires.

Fix (small, showcase only): keep the `refreshToken` together with the
access in `sessionStorage`, and when an authenticated call failed on an expired
token, renew via `POST /auth/refresh` with the token in the body,
keep the new pair and retry once; a failed renewal clears both and
returns to anonymous. Trade-off already accepted today: the refresh stays in the same place
where the access already stays (the unreachable-to-JavaScript alternative would be the
httpOnly cookie, which would collide with the hosted client's).

This finding was independent of the posts feature — worth fixing on its own —
but was a **prerequisite** for reliable web reactions beyond a 1h session and
for any web composer (§15).

Resolved in the phase 1 implementation: the showcase now keeps the pair
(access + refresh) in `sessionStorage`, renews once via
`POST /auth/refresh` when the access expires (in `fetchViewer` and at provider
mount) and forgets both when the renewal is refused. Coverage in
`apps/web/test/showcase/showcaseAuth.test.tsx`.

## 18. Verification (`verify`) and the fix round

Recorded at delivery: the first pass had left the new surfaces untested in web and
site (below the coverage floors), six client suites red on
unobserved conventions and a dead export in e2e (`knip`). Fixes,
without lowering any floor:

- **Web**: tests for the panel page (list, filters, create/edit with
  images, publish, moderate, delete), the showcase feeds and detail
  (pagination, reactions, adult cover), the list hook and the posts'
  HTTP client.
- **Site**: the landing blog gained the empty, failed (with retry),
  paginated states, gallery, story reference and invalid date.
- **Client**: the post cover stopped being fetched in the row (drawing layer)
  and moved to a hook in the screen layer
  (`useNewsPostCoverUrl`); the reaction chip padding returned to the scale;
  post fields and the new tier quotas were classified in the
  help system; the six new routes gained a destination in the contextual-help
  map — the reading ones to the showcase page, the writing ones to a new page, `your-posts`
  ("News and your posts", en/pt); menu and stack came to expect the `NewsDrawer`.
- **E2E**: removed the unused tab helper.

At delivery, every `CONTRIBUTING.md` gate was green: typecheck, lint (web and
client), `biome check`, `knip`, the docs and versions audits, and the
coverage of each workspace with its floors intact. (Re-run `bun run docs:audit` for the
current state; the other gates are the delivery record, not a live claim.)
