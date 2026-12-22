# Keres feature inventory

**Status:** code-grounded inventory
**Generated:** 2026-09-23, from a full read of the repository. **Last updated:** 2026-12-13,
for version 1.10.4 (counts, the extracted Charon sync engine, News and Timeline posts, guest servers).
The code is the source of truth; file pointers below are the evidence. When a feature
changes, update the section here and, if it affects the data model or sync,
`docs/structure/narrative-structure.md` and `docs/structure/sync.md` too.

> Scope note: generated bundles (`dist/`, coverage HTML, vendored libs) were
> excluded. Help/device/example/shipped-pack *content* files were counted and
> spot-checked per language (structure enforced by tests), not all read in full.

---

## 1. Product at a glance

Keres is an **offline-first story organizer** (story bible) for linear and
branching narratives: characters, locations, scenes, plots, world rules, time,
maps, boards and collaboration, with a self-hostable sync server, a public
showcase, story packs and installable example stories. UI languages: **EN + PT**.

Monorepo (`package.json`, v1.10.4, MPL-2.0):

| App | Stack | Delivers |
| --- | --- | --- |
| `apps/client` | React Native + Expo (Android/iOS/web), SQLite local-first | main app, 128 screens |
| `apps/api` | Elysia (Bun), Drizzle over Postgres/SQLite, Zod | REST + sync + hosting |
| `apps/web` | React + Vite, dual build | admin panel (`/admin`) + showcase (`/showcase`) |
| `apps/payments` | Bun service | separate payment connector (PayPal, Google Pay via Stripe, Play Billing) |
| `apps/verification` | Bun service | separate age-verification service with a human review step |
| `apps/desktop` | Electron 43, win/mac/linux (`electron-builder`) | desktop wrapper of the client web build |
| `apps/site` | React + Vite + i18next | public landing page (GitHub Pages) |
| `packages/shared` | TS entities + Zod + graphs + rules | common vocabulary for api/admin/client |
| `packages/charon` | TS sync engine (OCC, operation log, compaction) | `@keres/charon`, the extracted generic sync engine bound per entity by Keres |
| `packages/charon-drizzle-{postgres,sqlite,mysql}` | Drizzle adapters for Charon | server storage adapters (`@keres/charon-drizzle-*`, 0.1.0) |

---

## 2. Stories

- **Linear or branching** per story (`Story.type`), with **linear/branching
  conversion** (`docs/structure/narrative-structure.md`, `docs/structure/narrative-structure.md`).
- **Arcs**: a story is the universe and an arc is one *work* inside it (a book, a film,
  an issue, a season, a campaign module): default arc, `chapters.arcId`, drawer arc
  switcher; lists/timeline follow the filter, and a search says how many results it
  found in other arcs (one tap shows them); global search names each result's arc.
  Each arc has its own **medium** (`generic`, `screenplay`, `comic`, `storyboard`,
  `campaign`: an output profile, never a rule about the data), its own optional
  vocabulary (precedence arc > story > medium defaults > app), **author**
  (falls back to `Story.author`, then the owner's `@handle`), **cover** (`coverGalleryId`,
  also on `Story`) and **page format** (`a5`, `comic-us`, `b5`, `wide`; `null` takes the
  medium's). The story form asks the medium of its first work. An arc can be released
  alone (manuscript and/or online reader, never the zip) under the tier ceiling
  `maxPublishedArcs` (`docs/legacy/arc_medium_plan.md`).
- **Per-story vocabulary**: rename visible entity terms without duplicating the
  model (`screens/customization/VocabularyScreen.tsx`).
- **Appearance/theme**: per-story branding, light/dark palettes
  (`screens/story-settings/StorySettingsAppearanceScreen.tsx`, `commonStyles.ts`,
  `showcaseBranding`, `paletteVars.ts` → CSS `--story-*` vars).
- **Story settings & dashboard & analysis**
  (`MainDashboardScreen`, `StorySettingsScreen`, `StoryAnalysisScreen`).
- **Local-only or server-linked** stories (`serverId`, null = strictly local).

## 3. Narrative elements

- **Chapters + Events**: chapters are display-ordered containers; events have
  their own order and can anchor in chronology; **unchaptered scenes are valid
  fragments** (list/detail/form screens, `NarrativeElementsListScreen`).
- **Scene pages** (`ScenePage`, comic and storyboard): a scene holds ordered pages
  (frames), each one image - a Sketch of the story (shown by its Gallery snapshot,
  redrawn when the drawing changed: `Sketch.coverSourceHash`) or a Gallery image - plus
  the text that goes with it and a `contain`/`cover` fit. A page outlives its image
  ("media removed", offered a replacement, left out of manuscripts). Sync, export/import,
  clone, tier entity limit; `ScenePagesScreen`, entry on the scene detail.
- **Music in scenes** (`Song`, `SceneMusic`; `docs/legacy/ALBUM_MUSICAL_PLAN.md`): a scene has any number of
  pieces of music, each a `Song` of the story or a Gallery medium (audio/link), `in-world`
  (someone sings it: its words may print) or `score` (never printed). A Song is a lead sheet in a
  ChordPro subset (chords, sections, `{chorus}` recall), optional translation, key/tempo/meter;
  the editor transposes, counts syllables and exports ChordPro. A link names which sections the
  scene sings. Export and publication print the sung words after the scene or in an appendix
  (each part once; a script sets them as Fountain lyrics); recordings, links and cues are never
  published. Story Analysis reports links to what is gone, sections that no longer exist,
  repeated section names, translations out of step and (with completeness checks) unused songs;
  global search reads the lyrics. Sync, export/import, clone, purge, tier entity limit;
  `SceneMusicScreen`, `SongListScreen`, `SongEditorScreen`.
  **Tune and hearing it** (`Song.melody`, `MelodyPanel`): a closed ABC subset, one tune per
  section with inheritance (a ballad is written once), notes met to syllables by order with a
  per-section count; keyboard or text entry; transposing moves chords, key and tune together and
  can be undone. Play hums the tune with a synthetic voice (hum / "ah" / "la", rendered in JS in
  slices, cached by hash, played by `expo-audio`) while the words follow line by line; an
  optional click; an optional accompaniment of the chords (guitar, harp, piano, violin; waltz,
  ballad, march, lullaby), alone when there is no tune. MIDI and ABC files out. A music cue
  sheet (CSV / Markdown) of every scene's music, with references, key, length and words sung.
- **Screenplay** (arc medium): `Scene.body` is Fountain; `Location.intExt` +
  generated scene heading only when the text has none (explicit indicator on the
  scene); Fountain and an industry-layout PDF (Courier, indents) export with a stated
  page estimate; Fountain **import** offers places and characters, never creates them
  unasked.
- **Tabletop campaign** (arc medium): *New session* (real date, first scene waiting),
  campaign pack (session date, tags, starter notes - never mandatory), *chronicle*
  export preset.
- **Scenes**: core units with detail/form, timing input (signed int capped at
  2^31−1), relative gap or calendar-coordinate override
  (`sceneTimingInput.ts`, `StoryTimelineScreen`).
- **Choices (branching)**: scene → scene transitions with **checks** (visits,
  items, named triggers via `ChoiceCheckGroup`/`ChoiceCheck`) and **effects** (grant/take
  item, set/unset a trigger via `Effect`); detail/form/view screens + story map graph.
- **Routes**: authored traversals (`Route` + ordered `RouteStep` with exact
  choice taken; loops allowed); list/detail/form/steps/reader/timeline screens.
- **Story Navigator**: in-memory choice simulation, save visited path as route
  (never persists simulated item/trigger state).
- **Route-aware reader** (`RouteReaderScreen`) and per-route derived timeline
  (gaps, durations, calendar dates).
- **Story map**: renders the branching choice graph with analysis.

## 4. Plots

- `Plot` + `PlotScene` (unique pair, required ≤160-char single-line note),
  works in **both story shapes**, survives conversion; 6 screens
  (list/detail/form/matrix/coverage/reader).
- Linear: presence **matrix** (pinch canvas, tap opens scene) + **coverage**
  bars (exportable SVG). Branching: graph/catalogue distribution, map
  highlights — never an invented reading order.
- Plots take part in export/import, sync, tombstones and op log; searchable by
  name/details. Deliberately no tags/favourites/comments/suggestions/custom
  attributes (`docs/legacy/PLOT_IMPLEMENTATION_PLAN.md`).

## 5. Cast, places, things

- **Characters**: CRUD + detail with derived "appears in" arcs; **relations**
  (`CharacterRelation`, typed, + relation graph screen with deterministic
  cluster layout); **scene cast** (`CharacterScene`); **modes** (alternate
  forms); **stats system** (opt-in `Stat` axes + `StatStrength` scales +
  `StatRelation` values w/ mode override; radar, ladder, ranking, comparison
  screens; `docs/structure/narrative-structure.md`).
- **Locations**: CRUD + `LocationRelation` (`contains` directional /
  `connected_to` unordered); deterministic contains-tree layout, cycle-safe;
  **location graph** screen; **location maps** (§8).
- **Items**: CRUD + **item journeys** (state/owner history scene by scene).
- **World rules/pieces**: rules CRUD + world index; world pieces plan shipped
  (`docs/legacy/WORLD_PIECES_PLAN.md`).
- **Notes**: free writing, zero-or-more entity anchors via `NoteRelation`.
- **Tags**: entity + polymorphic `TagRelation` to anything.
- **Gallery**: content-hash media assets linked to any owner via
  `GalleryRelation` (mime allowlist, MD5 dedupe); list/detail screens.

## 6. Cross-cutting story features

- **Favourites** (story/element; shared-story behaviour in story settings).
- **Comments**: field-anchored threads (native `fieldKey` or custom `fieldId`)
  with excerpt + author + criticality 1–5; review list across entities.
- **See-also**: free reciprocal links between compatible entities.
- **Auto-links + mentioned-in**: derived forward links and backlinks panel
  (referring entities counted separately from total mentions).
- **Custom attributes**: per-story typed fields for 7 entities
  (Character/Location/Item/Scene/Chapter/Note/WorldRule); types TEXT,
  LONG_TEXT, NUMBER, BOOLEAN, DATE (calendar/time picker, 12/24h i18n),
  SUGGESTION; normalized `snake_case` keys (`attributeKey.ts`), text-column
  codec (`attributeValueCodec.ts`), reorderable.
- **Suggestions**: reusable per-story catalogue (`Suggestion` entity) + named
  lists (CRUD, dedupe copy, merge, anti-corruption) + usage screen.
- **Global + advanced search** (per-entity searchable fields metadata,
  `entityFields.ts` / `globalSearchFields.ts`); list filters/sort/favourites.

## 7. Time: calendars and agenda

- **Custom fictional calendars**: months, eras, seasons, moons, negative years,
  time of day; generic row-list editor; one primary / none / parallel views.
- **Agenda**: calendar dates + placed scenes/events; date lookup; edits preview
  current vs newly interpreted anchored values before confirm; anchors
  inspectable/navigable later.
- **Day-number calendar math** without leap years or timezones
  (`storyCalendar.ts`); invalid interpretations are reviewable, never silently
  rewritten.

## 8. Visual surfaces

- **Boards**: freeform canvas (Skia; web fallback) with entity pins, notes,
  arrows/edges, card display modes, card notes, direct resize, explicit
  stacking, pan/zoom/culling; duplicate/delete from list items; 9 pin types,
  Crockford ids, 500/1000 caps, id remap on clone (`BoardSchemas.ts`).
- **Location maps**: structured location graph over saved image bases
  (nodes/markers/connections, image resize, stacking, free markers,
  point-to-map navigation); spatial-envelope validation, uniqueness, id remap
  on copy; duplicate/delete from list items; standalone SVG export with legend
  + PNG raster up to 4096px (`svgRaster`).
- **Graphs** (pure layout + SVG in `packages/shared/graphs`): story, location,
  character-relation, timeline, stat radar, presence matrix, plot coverage.

## 9. Accounts, servers, collaboration

- **Cold install** onboarding; multi-server accounts (tokens per `serverId`);
  JWT + queued 401 refresh per server; hosted web session via HttpOnly cookie
  (`/auth/me` restores after F5); password change; profile w/ `@handle`
  user tags (3–20 chars) and recovery codes; tiered account limits (stories, entities - what the writer creates, not the links between entities nor the values of custom fields and stats -, storage, and versions published per rolling 24 hours - counted from `publication_log`, so deleting a version does not refund it; over the limit the publish answers 429).
- **Friends**: request flow w/ `PENDING`/`FRIEND`/`BLACKLISTED`, reader/writer
  grants, blacklist; friend detail/list/form screens.
- **Messages** (`/api/messages`, one `messages` table): between friends (`direct`), between a user and the administrators (`admin`, two ways - the administrators answer from the panel) and from the landing page form (`site`, no account). Each side deletes for itself (a row goes when both have); "read" and archiving exist only on the administrators' side, so a user never learns whether a message was read. Daily limits over a rolling 24 hours counted from `message_log` (deleting does not refund): messages to users follow the tier (`maxMessagesPerDay`, `null` unlimited, `0` silences), messages to the administrators have one fixed ceiling for everybody (`ADMIN_MESSAGES_PER_DAY`); over the limit the send answers 429. Realtime: `messages.changed` nudges the client to read again.
- **Story roles**: owner/writer/reader; readers may only write own favourites
  and (if allowed) own comments; owner-only story fields enforced on both
  client and server.
- **Server management + registration** screens; per-server sync protocol header.
- **Terms and account deletion**: the app terms show on first install and the server's own
  terms before sign-up (a copy stays saved with the server for offline reading; acceptance is
  recorded server-side with the text hash). *Delete my account* asks the password, switches the
  account off at once and erases personal data within 30 days; what the person wrote in other
  people's stories stays, credited to a removed account. *Download my data* saves everything the
  server holds about the account as one file. Retention and legal bases: `docs/compliance/data-governance.md`.
- **Age verification**: an account on a server is 18+ and verified, by a separate service
  (`required` mode) or by hand (`manual` mode); adults-only (+18) stories are gated on both
  sides and the showcase shows them only to verified accounts that opted in
  (`docs/compliance/age_verification.md`, `docs/compliance/age_verification.md`).
- **Plan ceilings** also cap comments per story (`maxCommentsPerStory`) and collaborators per
  story (`maxContributorsPerStory`, counted against the story owner's plan, invitations
  included).
- **News quotas** cap user posts only: published posts per rolling 24 hours
  (`maxNewsPostsPerDay`), media bytes and images per post, and total post-media storage;
  official posts and reactions are not tier-capped.

## 10. Sync and offline-first

- **Operation log** on client and server: audit trail + pull/push source of
  truth; list/detail screens (author/date/sync/changes/reorder).
- **Protocol**: `POST /sync/:storyId` push (≤200 ops, `MAX_SYNC_BATCH_SIZE`)
  + `GET /sync/:storyId/pull` (pages ≤500, `MAX_SYNC_PULL_BATCH`); non-atomic
  batch (`applied` + `conflicts`); cursor `lastServerSyncedLog` only advances
  past applied ops; **WebSocket `/events` is notify-only**.
- **OCC by `version`**: update requires base version (equality; missing base →
  422, never last-write-wins); disjoint fields auto-merge (`changedFields`);
  same field → user-facing conflict review (`SyncConflictService`,
  human-readable summaries); delete-vs-edit offers restore/accept/resend;
  tombstones via `isDeleted`/`deletedAt`; reorders dispute whole order.
- **One sync handler per entity** (`entity-sync-handlers/`, ~30 entities with
  linear/branching guards; unique start/finish; orphan-blob sweep). The generic engine
  (OCC, operation log, compaction) lives in `@keres/charon` and its Drizzle adapters; Keres
  binds it per entity (`docs/legacy/sync_engine_extraction_plan.md`).
- **Media sync**: bytes via `/media` after metadata (≤5 transfers/cycle);
  existing hash linkable only to stories already referencing it.
- Bootstrap: local story up via `POST /stories/import`; remote down via
  `GET /stories/:id/export` + local import; incremental sync starts after link.
- Full behaviour: `docs/structure/sync.md`.

## 11. Import, export, transfer, manuscript

- **Story packages**: versioned `.zip` (`story.json` + `media/`, STORE-validated)
  with typed build/extract errors and counts; phased importer
  (core → narrative → assets → interactions → final) with migration, validation
  and ID remap; language-aware file naming (slug + date).
- **Manuscript pipeline** (`packages/shared/manuscript`): styled runs
  (bold, italic, underline, strikethrough, plus the reader-only `^^wavy^^`
  and `%%shaky%%` effects — toolbar buttons on desktop web, raw markers on
  native; effects are ignored in documents, with italic as the DOCX/PDF
  fallback), never-throw markdown parser with whitespace round-trip, 50 MB cap
  (`MAX_MANUSCRIPT_BYTES`); paragraphs plus single-line list items
  (`- `, `1. `, stored backslash-escaped when literal); compiles **DOCX**
  (TOC/bookmarks/PAGEREF/footer), **MD**, **TXT**, **HTML**, **EPUB** and
  **PDF** (pure-TS renderer, one text object per line, FlateDecode-compressed
  streams, TOC links and real choice page numbers) - on the device and
  on the server alike. A branching story compiles as a whole **gamebook**
  (`compileGamebookManuscript`): every scene reachable from its start(s),
  numbered as met or shuffled by seed (`sceneOrder`), unreachable ones last,
  an opening page to pick among several starts. Comic/storyboard **pages** go in
  (picture, then the page's text) in HTML, EPUB, DOCX, PDF and the reader - PNG and
  JPEG only, framed by the arc's page format - and as caption + text in MD/TXT; a
  screenplay compiles from Fountain, not blocks. The **size** is estimated before
  compiling (`manuscriptSize.ts`, pictures counted from the Gallery's recorded sizes),
  the PDF writer stops as soon as it passes the cap, and a prose PDF/DOCX can be
  asked for its **page count** (the PDF's own layout, with the page it stands on).
- **Online reader** (`packages/shared/manuscript/reader`): one self-contained
  HTML page per published version (linear: the manuscript page with contents,
  theme and text size; branching: one scene at a time over an engine that
  mirrors `storySimulation`, with inventory, path, back and a saves list).
  Served sandboxed (`Content-Security-Policy: sandbox allow-scripts`), embedded
  by the showcase in a sandboxed frame that keeps its saves. Branching scenes
  can reveal their text at a reader-chosen speed (visual-novel pacing with
  punctuation pauses; instant by default, reduced motion forces instant).
- **Compiled story document** (`packages/shared/manuscript/reader`):
  the same reading model as a standalone zip (`document.json` + media files,
  never base64) that the app reads natively in-app — linear scroll, or
  branching play over `storySimulation` with on-device progress, saves and
  the same text-speed choice. Served behind the same showcase gate and
  signed URLs as the reader; uploaded copies are schema-validated and
  rebuilt canonically before storage.
- **Import from a link** (client): the same importer takes a package that was downloaded
  instead of picked - `importStoryFromSource` / `importStoryZipBytes`
  (`StoryImportService`), shared by the "Import a story" screen and the in-app showcase.
- **Map exports**: SVG standalone + PNG raster; plot-coverage SVG.

## 12. Publishing and Showcase

- **Publications** (`StoryPublication`, immutable, outside incremental sync):
  publish requires ownership + being in sync; labelled versions (keeps 5);
  visibility `public`/`password` (password change on switch); manuscript
  renditions, the online reader and the compiled story document recorded per
  version (`manuscriptFormat`, `readerByteSize`, `documentByteSize`); the story
  file (.zip) is itself optional (`packageIncluded`)
  as long as a manuscript, the reader and/or the document is published - the publish screen
  asks to select at least one, the API refuses an empty version (400), and the
  showcase offers no package download for one; offline-diff notice on reconnect.
- **Showcase** (`apps/web` showcase build, served at `/showcase`): public story pages
  with author palette theming + configurable branding (name/logo/palette/title,
  Keres fallback); password gate learns nothing before unlock; ETag caching.
  **Search and filters** on the home page (text over title/description/author/
  genre/language/publisher/work titles, ignoring case and accents; genre,
  language, structure and work medium; order by newest/title/author; paged),
  kept in the address so a search can be shared; the filter options come from
  `/stories/facets`, counted over what the viewer may see.
  **Authors**: a directory (`/authors`, searchable) and an author page
  (`/author/:username`) with the biography, links and palette the author wrote
  for it (`OwnPublicProfile`: plain text, http(s) links only, opened in a new
  tab with `nofollow ugc`) and every story they have on show. **Works** (arcs)
  released on their own show their cover on the story page.
  **Look**: the landing, the list, the authors and the story page are one thread
  (a line that leaves the Keres mark, passes every heading and splits where the
  page offers choices); on a story's or an author's page it takes their palette,
  and a story's versions are nodes on it, the newest first.
- **Showcase in the app** (client, `ShowcaseDrawer` in the Server group; absent in a
  serverless build): a server's public site read from inside the app, over the same public
  API. **Paste a link** (field behind a collapsed card at the top of both homes, clipboard button, Ctrl+V anywhere on the web) - `parseShowcaseLink`
  reads a story, a reader, an author, a pack, the lists or the bare server, forgiving of what
  surrounds it and strict about what it is (https, or http on the device/local network);
  `resolveShowcaseLink` tells a **registered server** (compared like server addresses
  everywhere) from a **guest** one (read as a visitor, nothing of the person sent; asks
  `/public/config` first; offers to register it). A server can also be saved as a visit in Server
  management (`guest_servers`, address only, no account, asked `/public/config` first) and then lists in both homes.
  **Browse** a registered server: stories
  (search, genre/language/structure/form/order filters with facet counts, paged), authors,
  an author's page (biography, web links, stories) and packs (searched in the app). **A story**:
  versions grouped by work, a **password gate** (unlock token kept in the screen, 1 h),
  **Read online** (the site's own reader in the browser; a direct signed reader address when
  the story is behind a password or adults-only), **Download package** (.zip, via a signed
  address fetched without the session), **Manuscript** (the published format) and **Import a
  copy** (a new local story, confirmed first). **Packs**: summary chips and install through
  `PackService.importRemotePack` (kept private). No native reader and no OS deep links:
  the hosted client pins its address bar to `/client/`. Shortcuts: story list header, a
  server's page, and the friend's page (their author page and stories open in the app).
- **Author page texts** (`PUT /user/public-profile`, edited in the app under
  Manage Servers > Author page): biography (4000 characters), up to 8 links and a
  palette, apart from the short bio friends see; erased with the account, in the
  LGPD export, and clearable by an administrator (audited). A link whose address lives on a
  known platform (AO3, Pixiv, Instagram and peers in `PROFILE_LINK_PLATFORMS`) is recognised as
  such - derived from the address on save, never trusted - and drawn with that platform's
  monogram and name on both author surfaces; any other public address still works by its host.
  The editor can also copy the page texts (biography, links, theme) from another server the
  account is signed in on, into the draft.
- **News and Timeline posts** (server posts, never synced): official posts (`kind=official`) written
  by administrators in the panel and user posts (`kind=user`) written in the app, in one table with
  drafts, publish, image attachments, a marked own story, a fixed-enum reaction set and moderation
  (hide/delete, never edit another author's text). User posts are tier-capped (`maxNewsPostsPerDay`
  and the media quotas); reactions have no tier limits. Read at `/news` (official blog on
  the server landing and in the showcase) and `/timeline` (global user feed, plus per-author
  timelines), and inside the app through the News drawer. Timeline posts can be narrowed by author
  or marked story and to the reader's favourites (star an author, a story or the post itself, then
  filter by them): favourites are the account's on the server (`timeline_favorites`, set absolutely;
  anonymous readers on the web save none), mirrored in the app per server - gathered on the device
  as a guest, they are ported to the account on sign-in and reconciled whenever the feed opens.
  Favourites totals (how many accounts starred a post, a story or an author) ride on the read
  payloads only for viewers allowed to see them: the owner always, everyone else only when the
  host opens `isFavoriteCountsPublic` (off by default). Posts can require a sign-in
  (`isNewsTimelineLoginRequired`, on by default - a self-hosted server starts private): anonymous
  reads answer 401 and every surface (showcase routes, landing News, the app's feeds) guards its
  side. Plan: `docs/legacy/news_posts_plan.md`.
- **Public API** (`public.route.ts` and `publicDirectory.route.ts`, no login):
  config, story list with search/filters/paging (passworded excluded; the match
  count in `X-Total-Count`), facets, authors and their pages, work covers, packs, password unlock (rate-limited, 1h JWT per story), full-zip
  download (S3 presigned), 60s download URLs for `<a>` tags; private → 404,
  no session → 401.

## 13. Packs

- **User packs** (REST `pack.route.ts`: create/replace, `private`/`public`,
  GET/POST/DELETE, no sync/OCC): carry entity *shape* + extras, never values,
  media or choices; applied only at story creation with zero ops
  (`PackService`); v1→v2 content migration; browse/list/form screens.
- **5 shipped packs**, EN+PT (`campaign`, `comic`, `novel-craft`, `tabletop-stats`,
  `three-act-skeleton`), incl. vocabulary seeds.

## 14. Learning content (EN+PT)

- **Help centre**: **76 pages** in 9 sections (start/stories/elements/branching/
  annotate/preferences/accounts/sync/support), local search, task-based layout
  (What it is → What it is for → How to do it → What it affects + example +
  steps + seeAlso), per-route contextual help (all routes except 3 drawers),
  visible-fields tables; shape enforced by `catalog.test.ts`.
- **Story devices**: **54 entries** in 7 sections (structure/plot/character/
  scene/style/theme + how-to), cross-linked seeAlso.
- **6 example stories** EN+PT (alice, beauty-and-the-beast, cinderella,
  goldilocks, little-mermaid, kaguya), installable by slug+language; feature
  matrix in `docs/structure/narrative-structure.md`.
- **Guided tours** (`docs/structure/screen_flow.md`, `guides/registry.ts`).

## 15. Server, admin and ops

- **API modules** (36 `*.route.ts`): `auth` (+`authVerification`, `ageVerification`), `sync`,
  `story` (+`publication`, `storyReport`, `storyInvitation`), `storyPermission`, `friend`,
  `user` (+`userNewsPost`), `message`, `media`, `pack`, `payment`, `public` (+`publicLanding`, `publicReader`, `publicNews`),
  `webSocket`, and `admin*` (users, tiers, registration, recovery, API logs, showcase, stories,
  messages, payments, activity, access records, evidence holds, news posts).
- Hosts: landing page at `/` when enabled (else redirect to `/client/`,
  `/showcase` or Swagger), client web export at `/client` (COOP/COEP for
  SQLite WASM), `/admin`, `/showcase`, Swagger at `/swagger`; session cookie
  for hosted web.
- **Admin panel**: user CRUD by tier, tiers (limits, sale pricing, order),
  registration settings (incl. currency), the messages inbox (what the site's contact form and users send to the administrators: filter by origin/read/archived, sort, search, reply inside the platform to a registered user, unread badge), recovery,
  API logs, the activity record (below), showcase/landing settings; generated favicon/logo/avatars
  (`vite.keresIcon.ts`); light/dark theme with system preference and a manual toggle.
- **Payment connectors** (`packages/shared/payments/PaymentConnector.ts`, see `docs/compliance/payments.md`): Keres sells plans only through a separate connector service - the official one is `apps/payments` (PayPal, Google Pay via Stripe, Play Billing); with none the server works as before and nothing about payments is shown anywhere. The connector returns a generic action (open a hosted page, follow instructions, or nothing) and the provider reports by signed `POST /api/payments/events`; no card or account detail crosses the contract or has a column. Keres keeps a subscription per user with the date up to which it is paid (a month paid on the 3rd lasts to the 3rd of the next; early payments extend from the end, late ones start from the payment), marks it `due` when the date passes unpaid (the plan stops being granted at the date itself, and the person falls back to the plan assigned to them, else the server's default - with neither, to no limits, which the server warns about; a free plan with every ceiling at 0 - zero is a valid ceiling and allows nothing, blank is unlimited - makes the server paid-only in practice, and the admin panel says so on the plans page, the plan form and Settings) and tells the connector once. Changing plan while time is left converts it by value (the old plan's price per day against the new one's), previewed in the app; an administrator can give a plan for 1-24 months, a payment of zero by the same rules, and cancel a person's renewal at the same time with a confirmation that they agreed. Admin **Payments** (read only): summary, subscriptions, ledger. Client: the plan on the server's screen with its ceilings and use, and below it the person's own stories there with their local entity count against `maxEntitiesPerStory` (warning colour from 90%, alert from 95%); plan dates (paid plans only, online only), a plan/interval/method screen with the payment followed to its end, stopping a renewal (for a method the connector marks `recurring: false`, such as PIX or boleto, the screen says to pay again before the date and offers "I won't renew" instead), and the setting **Warn when a payment is due** (once per period, never on a timer). Development against the official microservice uses `PLAY_MOCK=true` and the suite in `apps/payments/test`; the homologation checklist is in `apps/payments/README.md`. Methods carry a `flow` (`redirect` by default, `native` with a `store`): web and desktop offer only redirect methods, the Android app only the Play one (Play policy forbids web checkouts for digital goods in apps), and a server whose methods no device can run says they are unavailable. The app buys Play products with the store sheet (`expo-iap`, never Expo Go), the server relays the token at `POST /api/payments/play/verify` (the plan, price and product are the server's own; the app never holds `PLAY_ENDPOINT_SECRET`), checks the token with the service and grants the plan from the reported event, then finishes the purchase; unfinished purchases are reconciled on the plan screen. Tiers carry the Play product ids per period (admin tiers page; exposed on the public tier as catalog data) and whether web checkouts sell each period (on by default; a web checkout for a plan not sold on the web is refused, and the app offers only the methods selling the chosen plan).
- **Orderly shutdown** (`shutdown.ts`): on `SIGINT`/`SIGTERM`/`SIGHUP` (and `SIGBREAK` on a Windows console) the server stops its periodic jobs, notes `system.server_stopped` in the activity record, stops taking connections and lets running requests finish (`SHUTDOWN_GRACE_MS`, 7 s by default), closes what is left, waits for the writes started in the background (activity record, technical log, sweeps - tracked by `utils/backgroundWork.ts`) and closes the database, then exits 0; a second signal ends it at once. An uncaught exception stops it the same way with code 1; an unhandled rejection is only logged. Login and password-recovery lockouts live in the database (`attempt_limits`) so a restart does not clear them. The desktop app holds its quit until the token-vault writes in flight have landed, and runs one instance per profile (`requestSingleInstanceLock`): a second launch leaves at once and the running one comes to the front.
- **Activity record** (`audit_events`, admin page Activity): who did what to whom, from where and how it ended - sign-ins (failed ones by the name tried), accounts, friendships, messages (that they were sent, never what they say), story collaboration, publishing, every administrative change, administrators opening a user's message, refusals at the admin door, rate limiting and plan limits met. Made from the requests by a table of rules (`audit/requestAuditRules.ts`) so a new route is one line; never holds passwords, tokens, recovery codes or message text. The page shows a summary of the last hours (counts, failed sign-in addresses, events per day) with how the server is doing (version, uptime, database, memory, users, error logs), filters by area/outcome/action/user/date, a per-user view, CSV export (formula-safe) and a retention (`AUDIT_RETENTION_DAYS`, 365 by default, pruned daily).
- **Media storage**: local-disk or S3 backend, **identity locked at first use**
  (refuses silent switches while blobs exist); status ≤500, validated
  multipart upload, immutable-cache GET.
- **Keres Server launcher**: dependency-free binary/zip (Bun + libSQL + admin
  dist), per-OS data dir (`KeresServer/keres.db`), `--backup` snapshots (the database is copied by SQLite itself, `VACUUM INTO`, so it is consistent even with the server running; built in a `.partial` folder and verified before it counts),
  `packaging/README.md` (pt+en); `api:build` produces
  `Keres-Server-<os>-<arch>-<version>.zip`, attached to GitHub Releases.
- **Docker + CI**: `docker-compose.yml` (dev PG16 + API:3000, test, ghcr
  deploy); Postgres/SQLite dual with migration-parity tests; release, landing
  (Pages) and Android-version (`versionCode` from semver) workflows.
- Dual-served **desktop IPC**: encrypted auth vault (`safeStorage`) + on-disk
  media under an isolated root (no traversal), `app://` origin only;
  `--capture-screens` JSON plan for showcase screenshots.

## 16. i18n, theming, tooling

- **i18n**: full EN+PT dictionaries (key/placeholder parity tested),
  `locales:audit` (used/dead keys), per-route help in both languages.
- **Theming**: shared colour contracts (`ThemeColors`, named palettes),
  light/dark story palettes, contrast utilities.
- **Repo tooling**: `test:report` (suite table + coverage ratchets),
  `coverage:update`, `version:set` (semver across 7 manifests),
  `release:check`, `code:lines`, screen/lifecycle codemods, Biome formatting,
  typecheck/lint/test runners per app.

---

## Appendix A — counts (verified)

| Item | Count | Source |
| --- | --- | --- |
| Client screens (TSX in `screens/`) | 128 | counted 2026-12-13 |
| API route files | 36 | `apps/api/src/modules/**/*.route.ts` |
| Shared entities | 48 | `packages/shared/entities/**/*.ts` |
| Sync push / pull batch caps | 200 / 500 | `SyncSchemas.ts` (`MAX_SYNC_BATCH_SIZE`, `MAX_SYNC_PULL_BATCH`) |
| Help pages × languages | 76 × EN+PT | `apps/client/src/content/help/catalog.ts` |
| Story-device entries × languages | 54 × EN+PT | `apps/client/src/content/story-devices/catalog.ts` |
| Example stories × languages | 6 × EN+PT | `src/content/example-stories/generated/registry.ts` |
| Shipped packs × languages | 5 × EN+PT | `src/content/shipped-packs/generated/registry.ts` |
| Manuscript formats | docx/md/txt/html/epub/pdf (+ Fountain for screenplays) | `manuscriptContracts.ts`, `packages/shared/manuscript` |
| Kept publication versions | 5 | `publication.route.ts` |
| Media transfers per sync cycle | 5 | `MediaSyncService.ts` |
| Manuscript size cap | 50 MB (pictures included, judged before compiling) | `MAX_MANUSCRIPT_BYTES`, `manuscriptSize.ts` |
| Arc media / page formats | 5 / 4 | `ArcMedium.ts`, `pageFormat.ts` |
| Custom-attribute entities / types | 7 / 6 | `StorySchemaEntityType`, `AttributeType` |

## Appendix B — deliberate non-goals (per `FEATURE_LANDSCAPE.md`)

No long-form manuscript editor (word-count targets, draft history; the compiler to DOCX, EPUB,
PDF and the online reader does exist), no game runtime or engine export (the online
reader plays a branching story but is not a runtime), no real-time co-editing cursors, no series-level shared canon
across stories (copy/import instead), no geographic region discovery/layers/
controlled reveal on maps; the op log is sync infrastructure, not prose history.
