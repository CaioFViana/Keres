# Tutorial mode — implementation spec

Status: design settled; nothing implemented yet. This is the build spec for the
implementing session: what to create, what to touch (additively only), and the rules
that keep the tutorial contained. The pre-existing systems it relies on are listed in
the Appendix; everything else here is new tutorial-owned code.

## 1. What it is

- **Entry:** story-selection drawer → tutorial home screen (start / resume / jump /
  sessions).
- **Experience:** the person is guided screen by screen through a pre-made story in
  the *real* screens. The system pre-fills long prompts; the person types the short
  expected answers and confirms each screen. Two guide characters narrate between
  beats; **system mode** skips them entirely and shows plain per-screen instructions.
- **The story is disposable and sealed:** one local story, fixed invalid-format id,
  never listed, never synced, never exported, never published. It is reset in place
  between runs; there is exactly one, ever.
- **Resumable:** progress lives in a `tutorialProgress` row (§3.2); closing the app
  mid-step and returning reopens the same step with the same entity and draft intact.
- **Onboarding untouched:** traditional first-open tours keep working everywhere else
  and are suppressed (not consumed) while a tutorial session is active (§6).

## 2. Module map

Create (all tutorial-owned, nothing else imports them except the touch-points below):

- `apps/client/src/services/tutorial/...` — engine, progress service, persona registry.
- `apps/client/src/components/features/tutorial/...` — voice overlay.
- `apps/client/src/state/ui/...` — tutorial UI store (session/UI state only).
- `apps/client/src/screens/tutorial/...` — tutorial home screen.
- `apps/client/src/content/tutorial/...` — script data + en/pt prose.
- `apps/client/src/db/schemas/...` — `tutorialProgress` table + generated migration.

Touch (additive only, a few lines each):

- `apps/client/src/navigation/stacks/StorySelectionStack.tsx` — drawer entry.
- `apps/client/src/navigation/AppNavigator.tsx` — overlay mount; export `navigationRef`.
- `apps/client/src/utils/format/i18n.ts` — merge tutorial namespace resources.
- `apps/client/src/state/story/storyListStore.ts` — exclude the fixed tutorial id.
- `apps/client/src/services/sync/SyncEngineService.ts` — scope entries refuse the id.
- `apps/client/src/screens/story-settings/StorySettingsIndexScreen.tsx` — delete refused
  during an active session.
- `apps/client/src/hooks/guides/useScreenTour.ts` (+ predicate) — tour suppression.
- `apps/client/src/hooks/social/useUserProfileResolver.ts`,
  `apps/client/src/hooks/social/useUserDisplayName.ts` — persona-registry first check.
- `apps/client/src/locales/en.json` / `pt.json` — drawer entry title/label keys only.
- DB schema index + generated migration.

No screen, form, or service behavior changes. No shared-schema or server changes.

## 3. Data model

### 3.1 The one story

- Id: a fixed constant that is deliberately **not** a ULID (e.g. `tutorial-story`),
  owned by the tutorial module. Created once through `StoryService.createStory` with
  the explicit id — `prepareNewEntityData` spreads the payload last, so the id wins
  (Appendix). `serverId` is always null.
- Reused for every run; reset in place between runs (§5). Never listed, synced,
  exported, or published (§6).
- Exactly one exists, ever. Restart/replay never mints a new story row.

### 3.2 `tutorialProgress` — the tutorial's state, persisted

One row per run, bound to the fixed story. It answers one question: *which step is
this run on, and which entity belongs to each step so far?* Everything the UI says
about progress (current step, "part 2 of 5", continue unlocked) derives from this
row plus the static script. The engine is the only writer. It stores pointers, never
content: entities hold content (written through their services), form drafts hold
in-progress typing.

Fields:

- `id`, `storyId` (always the fixed tutorial id; FK to stories, cascade on delete)
- `userId` (who started the run; mismatch on entry = treat as discard, §10)
- `currentStepId` — cursor on the main track
- `activeSessionId` (nullable) — optional session currently driving the overlay, or
  null when the main track is active (§4)
- `mode` — `story` | `system` (§5); switchable mid-run, engine-written
- `simulatedPermissions` (json: personaId → role) — narrative state only (§5.3)
- `steps` (json: stepId → `{ entityId, completed }`)
- `scriptVersion` — bundled script version at run start (§7)
- `createdAt`/`updatedAt`

Local-only: no sync handler is ever registered for this table. Naming note:
`tutorialProgress` in user settings means *guides seen* — a different store; keep
the concepts apart in prose. Local-only table precedent: `editorDrafts`
(`apps/client/src/db/schemas/editorDrafts.ts`).

### 3.3 Persona registry

One constants map in the tutorial module, the single source for the two guide
characters — who are also the story's simulated collaborators (§5.3):

- Ids: deliberately non-ULID strings (`tutorial-ana`, `tutorial-bia`).
- Per persona: `{ nameKey, color, icon }`. Initially placeholders: `color: null`
  (Avatar derives from seed hash) and `icon: null` (default avatar icon) until the
  characters' representation is decided (§10). Names resolve through
  tutorial-namespace keys.
- Consumers: the voice overlay (speaker presentation), `useUserProfileResolver`
  (comments/favouriters), `useUserDisplayName` (operation log). Client-only by
  design: shared and server never learn personas exist, and the server would refuse
  these ids at ingest anyway (third sync lock, §6).

### 3.4 Script data shape

The script is data (JSON/TS in the content folder), versioned with the app:

```json
{
  "version": 1,
  "sessions": [
    {
      "id": "main",
      "steps": [
        {
          "id": "create-ana",
          "route": "CharacterForm",
          "entity": "Character",
          "actor": "user",
          "payload": { "name": "Ana", "description": "long prompt text…" },
          "expect": { "name": "Ana" },
          "beats": [
            { "kind": "story", "speaker": "tutorial-ana", "textKey": "…" },
            { "kind": "instruction", "textKey": "…" }
          ]
        },
        {
          "id": "ana-comment",
          "actor": "tutorial-ana",
          "action": "comment",
          "entity": "Character",
          "expect": {},
          "beats": [ { "kind": "instruction", "textKey": "…" } ]
        }
      ]
    }
  ]
}
```

Steps reference **routes and service payloads only** — never UI selectors. `actor`
names who performs the step's write: the local user (form steps) or a persona id
(emulation steps, §5.3).

## 4. Script structure: sessions and coverage

- The script is an ordered list of **sessions**; each session is an ordered list of
  steps. The **main session** is the linear spine. **Optional sessions** carry
  advanced topics (Calendar, Routes, Plots, …) and run inside the same story:
  entering one stacks it over the main cursor (`activeSessionId`), leaving returns
  to the main step untouched. The home screen lists all sessions with derived state
  (not started / in progress / done from the `steps` map).
- The spine is **sequential by default**: advanced steps reference base entities
  (route → locations, plot → scenes), so the recommended path never jumps. Jumps
  exist (§5.2) but fast-forward creates skipped entities in script order, so a
  landing step never dangles.
- **Coverage ambition:** every entity type used at least once. Step kinds by how the
  entity is prepared:
  - *Form entities* (story, characters, items, locations, chapters, scenes, plots,
    tags, notes, world rules, stats, choices…): engine pre-creates with the script
    payload (long fields filled); the person edits/confirms in the real form.
  - *Hands-on entities* (boards, location maps, sketches, calendars, routes): engine
    creates an empty shell through the service; voices walk the person through
    acting in the canvas (place a node, pin a map, draw, add an event). Completion
    is a per-step predicate read back via getters (§5.1), not a form save.
  - *Media entities* (songs, gallery): created and opened; adding real media is the
    person's choice. Coverage counts touched, not authored.
- The home screen derives a coverage checklist from `steps` ("N of M entity types
  explored") — presentation only, never stored.
- The operation-log lesson is a *viewing* step (open the log of the story being
  built), placed in the text half, before the halfway boundary (§6).

## 5. Engine

### 5.1 Step loop

For each entered step:

1. **Create.** Engine creates the step's entity through its service with the script
   payload (long prompts pre-filled; hands-on kinds get an empty shell; chapter/scene
   steps first fetch the story's arcs via `getArcsForStory` and place entities under
   the default arc). Records `entityId` in `tutorialProgress` and the entity's
   `version` baseline. Required fields (a name, a title) arrive pre-filled with the
   script's canonical values to confirm; optional fields arrive filled or empty
   exactly as the payload decides.
2. **Narrate.** Voice beats play over the destination screen (overlay "listen"
   phase, §6.1).
3. **Type.** Overlay blocking lifts; the person is in the real form/canvas, editing
   the pre-fill and typing the expected short answers.
4. **Complete.** Detection + validation (§5.1 checks below); on success the engine
   writes progress and advances. On mismatch (expected fields differ) the step stays
   open with a corrective voice line.
5. **Exit anytime.** Pause keeps the row; resume reopens the current step (draft
   intact). Discard/reset only at the home screen or finale (§5.2).

Navigation is imperative through the shared `navigationRef` to existing routes with
existing params (edit forms by entity id). Starting replicates the story list's open
flow exactly: `setSelectedStory` (+ theme) then replace into `MainSystem`.

**Completion detection (zero form changes).** Forms differ in post-save navigation
(pop back vs stay), so the engine watches the entity, not navigation: baseline
`version` at entry; on overlay-host focus return — or when the voice card's continue
is pressed — re-read via the service getter. Version advanced ⇒ saved. Hands-on
steps use their predicate instead (content appeared: nodes/pins/strokes/events).
**Validation:** read the entity back and compare the step's `expect` fields.

### 5.2 Starts, jumps, resets

- **Start from zero:** reset in place (below), fresh run.
- **Resume:** open at `currentStepId` (or `activeSessionId`'s current step).
- **Jump forward:** fast-forward pass creates skipped steps' entities in order
  (shells for hands-on kinds) and marks them complete; practice remains available
  via jump-back.
- **Jump backward:** reopen the target step's entity; `currentStepId` rewinds;
  later steps keep entities but lose completion and re-validate on re-save.
- **Reset granularity** — one mechanism, `resetFrom(step)`: delete tracked entities
  of steps at/after the target through their services, clear completions, land on
  target.
  - *Halfway reset* targets the boundary step marked in the script where the
    advanced part begins: the text half stays intact; only tracked advanced
    entities are swept. Untracked extras (created by wandering) survive.
  - *Total reset* is `resetFrom(first)` plus the full per-type sweep (including
    untracked extras), pristine story fields (`updateStory`: title/description
    reset, `serverId` null, `myRole`/`capabilities` cleared), and parked `users`
    rows removed if any were ever seeded (none in this design).
  - An optional session's restart is `resetFrom` scoped to that session.

### 5.3 Persona actions (online emulation)

The two guide characters are also the story's simulated collaborators. Their
actions are ordinary writes with persona user ids — no sync engine, no mock
transport:

- **Comment / favourite / scripted edit:** engine calls the same services screens
  call, with the persona id as `currentUserId`
  (`CommentService.createComment`, `FavoriteService.setFavorite`, entity services).
  This passes by design: write/comment guards return early for `serverId`-null
  stories, and comments/favourites store bare user-id strings. A persona favourite
  shows in the real roster UI; a persona comment appears in the real comments
  screen; every write lands in the operation log with the persona as actor.
- **Permission promotion is simulated.** Granting roles is server-backed; the
  tutorial story has no server. The reader→writer beat is narrative: voice card +
  `simulatedPermissions` write. The persona's later edit lands through the same
  services, and the voice states plainly that a real story's server confirms the
  grant first. Never open the real collaboration screen for the act (it would call
  the API for a locally-only story).
- **Why not a mock Charon engine:** testing doubles exist for engine tests
  (`@keres/charon/testing`), but wiring a second engine instance with a fake
  transport into the app fights the global host binding to reproduce state direct
  writes already produce identically, operation log included. Teaching *transport*
  (two devices exchanging pages) is a different future feature (§10), not this one.

## 6. Presentation

### 6.1 Voice overlay: two phases

One overlay mounted above the navigator, inert unless a session is active
(tutorial UI store). It never modifies screens.

- **Listen phase** (story beats): voice card (speaker, line, continue) over a
  touch-catching dim layer. The explanation can't be swiped past; the drawer can't
  open mid-line.
- **Type phase** (instruction beats, and after story beats): blocking layer lifts.
  Voice card collapses to the current instruction; the real form/canvas is fully
  interactive. Optional `GuideAnchor` highlight on the target field.
- **Always an exit:** pause/exit controls live on the card, independent of system
  back behaviour.
- Optional hardening during sessions: engine may set drawer `gestureEnabled` off
  at runtime and restore on exit (decision, §10). Worst case without it is an
  edge-swipe peek, already covered by the blocking layer on the screen surface.

### 6.2 System mode

Beats have a `kind`: `story` (the characters' lines) or `instruction` (plain
per-screen direction; every step has at least one). Story mode plays both in order.
**System mode filters to instructions only** — no personas, no listen phase, no
typewriter — while steps, entities, validation, and resets stay identical. `mode`
lives on the progress row and can be switched from the overlay mid-run (§3.2).

### 6.3 Voices and personas

The two guide characters are **not yet represented**: beats reference speakers by
persona id only (§3.3). Presentation (names, portraits, panels, art) is owned by
the overlay component + persona registry; script and engine don't change when art
lands. Until then: placeholder colours/icons (`null` → seed-hash colour, default
icon in `Avatar`), names via tutorial-namespace keys.

### 6.4 Home screen

The drawer entry lands here (not in a run): start from zero / resume (only with a
row) / jump to topic; session list with derived state; coverage checklist (§4);
finale and discard controls live here too. Derived state comes from
`tutorialProgress` + script — the screen stores nothing itself.

## 7. Isolation invariants (must not break)

1. **Never listed.** Story list and pickers exclude the fixed tutorial id
   (string-equality helper from the tutorial module; `storyListStore` + direct
   `getAllStories` callers).
2. **Never synced — three locks.** (1) Format: story and persona ids are not ULIDs;
   every server version validates ids against `UlidSchema` at ingest and refuses
   them before version/permission rules. (2) `serverId` stays null forever.
   (3) Sync engine scope entries (`downloadAndImportScope`,
   `uploadNewStoryToServer`, `syncStoryNow`) refuse the tutorial story id.
   `tutorialProgress` has no sync handler.
3. **No exits.** Never exported (any format), never published. A publish attempt
   dies at the same server-side format validation. Endings are reset/discard only,
   both local. (Server features are a separate future tutorial, §10.)
4. **Delete refused mid-session.** Exactly one delete surface exists (settings
   index → `storyService.deleteStory`); it checks the tutorial session store and
   refuses while active. There is no revive path (`updateStory` cannot clear
   `isDeleted`), so prevention replaces cure; entry reconciliation (§8) is the
   backstop.
5. **Onboarding suppressed, not consumed.** `useScreenTour` treats an active
   tutorial session like showcase (the existing `isShowcase` precedent in
   `shouldStartTour`): no tour starts, seen-state untouched, traditional tours
   still fire later on first real use. Cold-install flow is before the drawer and
   untouched.
6. **Services are the only write path.** Every tutorial write goes through entity
   services (local user or persona) — including resets. Operations are recorded
   locally, never synced, never hand-purged; the log doubles as the teaching
   artifact (§6.1 listen beats point at it; lesson placed before halfway, §4).
7. **Engine is the only progress writer.** Screens/forms never read or write
   `tutorialProgress`; the UI store only mirrors it for rendering.

## 8. Updates and reconciliation

The script ships bundled and versions with the app (`scriptVersion` in script data,
copied to the row at run start). The row is never trusted blindly: on every entry
the engine reconciles row × script × entities:

- Step ids in the row missing from the script → dropped from the map.
- `currentStepId`/`activeSessionId` pointing at a removed step → that session's
  first incomplete step, else session start.
- Current step's entity missing (deleted inside a form) → recreated through its
  service, remapped.
- Fixed story found tombstoned (deleted despite §7.4) → progress cleared, home
  reports the session unavailable.

Update kinds then sort themselves, with no data migration:

- **Additive** (new session/step): absent from `steps` = not started; home lists it.
- **Revision of a pending step:** entity untouched since creation (`version` at
  baseline) → engine refreshes fields to the new payload on entry. Person already
  typed → left alone (form-draft stale guard discards drafts whose base moved).
- **Revision of a completed step:** stays completed with saved content; resurface
  only via jump-back (§5.2).

## 9. Tests and guarantees

- **Engine integration test (required):** run the engine headless against the test
  database (`createTestDatabase` precedent in the service suites) — full main-session
  pass produces the expected story shape; progress transitions, halfway reset, and
  reconciliation cases (removed step, missing entity) assert correctly by reading
  services' getters only.
- **Existing architecture tests cover the rest:** route registration (drawer entry
  must be registered), screen→hook→service layering, locale parity (extend to the
  tutorial namespace files). No test is weakened to make room.
- **Explicitly not covered in v1:** a form field removed from a screen while its
  service still accepts it (script waits for typing nobody can see). Only end-to-end
  UI tests would catch that class; accepted residual risk.

## 10. Build order

1. Schema + migration for `tutorialProgress` (generated, never hand-written).
2. Persona registry + fixed story id constants (tutorial module).
3. Progress service (row CRUD, `resetFrom`, reconciliation helpers).
4. Script v1 data: main session, text half only (forms) + en/pt prose; halfway
   boundary marked.
5. Engine: start/resume/jump, step loop, completion detection, validation.
6. Overlay + UI store + home screen + drawer entry.
7. Guards: list exclusion, sync scope refusals, settings delete refusal, tour
   suppression, persona branches in the two resolution funnels.
8. i18n merge + drawer label keys (en/pt).
9. Optional sessions + hands-on steps (shells + predicates).
10. Persona beats (comment, favourite, simulated promotion + scripted edit,
    operation-log lesson beat in the text half).
11. Engine integration test (§9).
12. Gates on touched scope: format, lint, typecheck, targeted tests + architecture.

Rough size: ~1,000–1,550 new lines across the new module; existing files gain a few
additive lines each. No screen, form, or service behavior changes.

## 11. Open decisions (do not block the structure)

- **Character representation:** names/portraits/art for the two guides; ships with
  placeholders (§3.3, §6.3) until decided.
- **Default mode on first run:** story vs. system, and whether home asks or
  inherits the last run's `mode`.
- **v1 coverage scope:** which entity types are in the script (all form entities at
  minimum; hands-on shells for boards/maps/sketches/calendars); whether media shells
  count as covered.
- **Halfway boundary placement** in script v1, and material-vs-textual revision
  policy (§8) plus an "updated" announcement on home when `scriptVersion` advances.
- **Drawer gesture hardening** (§6.1): overlay blocking only, or also runtime
  `gestureEnabled` off during sessions.
- **Multi-profile future:** one local user today; if profiles ever land, the fixed
  id becomes per-user derived and `userId` on the row enforces it (§3.2).

## 12. Future directions (separate features, not this tutorial)

- **Server-features tutorial** (publishing, news, timeline, friends) on a real,
  syncable story — unrelated to this contained one (§7.3).
- **Live sync spectacle:** a real two-device exchange demonstrating transport —
  explicitly not the v1 emulation (§5.3).
- **Finale recap:** entity counts from the story itself before discard/reset —
  presentation only.
- **Update badges** on home when `scriptVersion` advances (§8).
- **Callbacks in real use:** one-line voice callbacks the first time a completed
  topic is opened on the person's own stories (read-only progress flags).
- **Authored scripts:** community/user tutorials reusing the content pipeline
  (packs precedent), once the format stabilises.
- **Run archive:** export/import copies of finished runs, only if people finish
  twice (vs. reset-in-place).

## Appendix: existing contracts this design relies on

- `apps/client/src/navigation/AppNavigator.tsx` — `createNavigationContainerRef`
  (`navigationRef`, currently module-private; export for the engine), single
  `NavigationContainer` (overlay mount point), precedent
  `openServerVerification(navigationRef, …)`.
- `apps/client/src/screens/enter-stack/story-entry/StorySelectionScreen.tsx` — open
  flow: `setSelectedStory` (+ theme) then `navigation.replace('MainSystem', { storyId })`.
- `apps/client/src/navigation/stacks/StorySelectionStack.tsx` — drawer entry pattern
  (`ExampleStories`, `ImportStory` precedents).
- `apps/client/src/utils/entity/entityUtils.ts` — `prepareNewEntityData` spreads the
  payload last: explicit ids win over generated ULIDs.
- `apps/client/src/services/storymanagement/story-lifecycle/StoryService.ts` —
  `createStory` (creates story + default arc), `updateStory` (cannot clear
  `isDeleted`; no restore exists), `importFullStory` (example-install precedent).
- `apps/client/src/services/sync/syncUtils.ts` — `assertStoryIsWritable`: no
  `serverId` ⇒ always writable. `CommentService.assertCanWriteComment`: same rule.
- `apps/client/src/services/storymanagement/notes-tags-comments/CommentService.ts` —
  `createComment(currentUserId, …)`; `FavoriteService.ts` — `setFavorite(…, userId, …)`,
  `getFavoriterIds`.
- `apps/client/src/services/sync/SyncEngineService.ts` — public scope entries
  `downloadAndImportScope`, `uploadNewStoryToServer`, `syncStoryNow` (guard points).
- `apps/client/src/hooks/social/useUserProfileResolver.ts` →
  `UserProfileService.getLocalProfile` (users-table profile funnel; used by
  `useAuthorProfiles`, `useFavoriters`). `useUserDisplayName.ts` — operation-log
  name funnel (settings → servers → friendships → remote → "user not found").
- `apps/client/src/components/common/display/Avatar/Avatar.tsx` — `seed` prop with
  shared hash fallback (`avatarColorFromSeed` in `@keres/shared` metadata).
- `apps/client/src/hooks/guides/useScreenTour.ts` + `shouldStartTour`
  (`apps/client/src/guides/shouldStartTour.ts`) — `isShowcase` suppression precedent.
- `apps/client/src/hooks/forms/useDurableFormDraft.ts` — entity-keyed durable
  drafts with `baseUpdatedAt` stale guard (mid-typing survives restarts/resets).
- Form pattern (all `*FormScreen.tsx`, e.g. Character/Chapter/Scene): route params
  carry entity ids; edit mode loads the entity into fields; save behavior varies
  (pop back vs replace-to-edit) — engine detection (§5.1) tolerates both.
- `apps/client/src/screens/story-settings/StorySettingsIndexScreen.tsx` — the only
  `deleteStory` caller (delete guard point).
- `apps/client/src/db/schemas/editorDrafts.ts` — local-only table precedent.
- `@keres/charon/testing` (devices, reference server, conformance, fuzz) — engine
  test doubles; intentionally not used by the tutorial (§5.3).
