# Tutorial mode: a scripted first story — viability study

Status: study only. Nothing here is implemented; this document records what the client
already provides, a design that reuses it without modifying screens, and what each piece
would cost. Written against the client as it stands (locales measured at 4,021 lines of
English keys).

## 1. The idea

The tutorial mode is entered from the main menu (the story-selection drawer). The
person is guided screen by screen through a pre-made story: the system fills the long
prompts, the person types the short expected answers and confirms each screen, and two
guide characters carry the story between steps. The generated story is not a real one:
it stays local, invisible in the story list, and resumable from a checkpoint ("part 2
done, now at scenes and items").

Requirements that shape the design:

- Extremely guided, heavily scripted, values mostly fixed by the script.
- Reuse the real screens; guarantee by architecture that the scripted story keeps
  working when screens change.
- Two characters telling the story between beats. How they are represented (art,
  portraits, panels, names only) is undecided — the engine and script carry speaker
  identities only, and one presentation component owns rendering (§5.1).
- A system mode that ignores the story layer entirely: same steps, same entities,
  but the overlay shows only plain instructions per screen. People who do not want
  the story can skip the storytelling without skipping the tutorial.
- The drawer entry offers three starts (§4.3): from zero, resume where saved, or
  jump to a specific topic (step or step group).
- Optional advanced sessions (Calendar for example) accessible at any time
  from the tutorial home screen, without leaving the main track (§4.4).
- The tutorial story is never listed as a story; everything tutorial-owned lives in the
  tutorial module.
- Entering story drawers during Tutorial must not trigger (or consume) the traditional
  onboarding tours. That onboarding keeps existing, unrelated.

## 2. Verdict

Viable without modifying any screen, form, or service. Tutorial is a new contained module
(engine + progress + overlay + script-as-data) that drives the existing navigation,
services, and forms from the outside:

- 4–6 new files, roughly 950–1,450 new lines.
- 3–4 existing files touched, additively (drawer entry, i18n merge, overlay mount,
  list exclusion, tour suppression).
- 0 screens or forms changed; 0 changes to the stories table.

## 3. What the client already provides

### 3.1 A menu entry that creates a story: Example Stories

`ExampleStories` is a drawer screen in `apps/client/src/navigation/stacks/StorySelectionStack.tsx`
(`StorySelectionNavigator`, param list type `StorySelectionDrawerParamList`), beside
`ImportStory`, for the same reason Tutorial belongs there: it creates a story, so it depends
on no already-open story. Its screen (`apps/client/src/screens/example-stories/ExampleStoriesScreen.tsx`)
installs packaged content through `createExampleStoryService` into
`StoryService.importFullStory` (signature in `apps/client/src/services/storymanagement/story-lifecycle/StoryService.ts`),
from static en+pt content under `apps/client/src/content/example-stories/content/`.
Tutorial's drawer entry is the same ~12 lines; its content format precedent is the same
folder shape.

### 3.2 Opening a story programmatically

`StorySelectionScreen` opens a story with three moves (`setSelectedStory` from
`apps/client/src/state/story/storyStore.ts`, theme, then
`navigation.replace('MainSystem', { storyId })`). The Tutorial engine replicates exactly
that to enter the story drawer with its own story.

### 3.3 Global navigation from outside components

`apps/client/src/navigation/AppNavigator.tsx` already holds a
`createNavigationContainerRef<RootStackParamList>()` and uses it imperatively (see
`openServerVerification(navigationRef, ...)` in `apps/client/src/navigation/links/openServerVerification.ts`).
The ref is module-private today; Tutorial needs it exported (one line) or the engine hosted
in a hook. Either way, an engine outside the component tree can navigate and dispatch.

### 3.4 Services are the only write path — and they are granular

Per the repository rules, screens never write tables directly; services record the
operation that makes a change reach other devices. Tutorial inherits this for free because
every entity already has a service the forms call on save:
`createStory`/`importFullStory` in `StoryService`, and per-entity creators such as
`createCharacter` in `apps/client/src/services/storymanagement/entities/CharacterService.ts`
(same shape for chapters, scenes, items, and the rest under
`apps/client/src/services/storymanagement/entities/`). `createStory` also creates the
default arc (`createStoryArcService.createArc`), so a Tutorial story starts structurally
complete.

### 3.5 Forms open populated in edit mode

Every form follows one pattern — a thin Screen (route params carry the entity id), a
Content component, a state hook seeded from `CREATE_PRISTINE` defaults, and a durable
draft (`useDurableFormDraft` in `apps/client/src/hooks/forms/useDurableFormDraft.ts`,
keyed by story + entity type + entity id, with the `new` creation draft as
`NEW_ENTITY_DRAFT_ID`). Example: `CharacterFormScreen` reads `characterId` from route
params and passes it as `initialCharacterId` to `useCharacterFormState`, which loads the
entity into the fields. There are 20 `*FormScreen.tsx` screens; the Tutorial path needs at
most Story, Character, Chapter, and Scene forms.

This is the auto-fill mechanism: the engine pre-creates the entity through its service
with the long prompts already filled, then opens the form in edit mode. The field
arrives populated; the person edits, types their expected short answers, and saves.
No form gains an injection point (see rejected alternatives, §7).

### 3.6 Local-only stories already exist

In `apps/client/src/db/schemas/stories.ts`, `serverId` is nullable and `myRole` is
documented as null meaning "never synced yet (a purely local story)". A story created
with `serverId` null is never pushed anywhere. Tutorial isolation needs no schema change
on stories.

### 3.7 The guides/onboarding system (to suppress, not to reuse as the engine)

First-open screen tours already exist: `screenGuides` in `apps/client/src/guides/registry.ts`
(keyed by route, steps anchored via `screenAnchorId`/`drawerAnchorId` from
`apps/client/src/guides/anchorRegistry.ts`, rendered through `GuideAnchor`), started by
`useScreenTour` in `apps/client/src/hooks/guides/useScreenTour.ts` on focus when
`shouldStartTour` (`apps/client/src/guides/shouldStartTour.ts`) approves — master switch,
unseen in `tutorialProgress.seen` (user settings), nothing playing, not a showcase
capture. The `isShowcase` precedent in that predicate is exactly where Tutorial suppression
attaches (§5.5). Naming note: `tutorialProgress` in user settings means *guides seen* —
the guides' seen-state. The tutorial progress table (§4.2) is a database table in a
different store; same name, different scope. Keep the two concepts apart in prose.

### 3.8 Translations today

`apps/client/src/utils/format/i18n.ts` registers one `translation` namespace per locale
from the single static imports `apps/client/src/locales/en.json` and
`apps/client/src/locales/pt.json`. The Tutorial script's prose is large enough to earn its
own files merged at init (§5.6), rather than growing the main files.

## 4. Proposed design

### 4.1 Module layout (all new, tutorial-contained)

- `apps/client/src/services/tutorial/...` — the engine and the progress service. Services own
  the database, per the client layering (screens call hooks, hooks call services).
- `apps/client/src/components/features/tutorial/...` — the voice overlay (the two speakers).
- `apps/client/src/state/ui/...` — a small tutorial UI store beside `notificationStore` and
  the guide store: session active, current step, current beat. UI state only; durable
  progress lives in the database (§4.2).
- `apps/client/src/content/tutorial/...` — the script as data: session/step definitions
  and the en/pt prose files (§5.6), mirroring `example-stories` content.
- `apps/client/src/db/schemas/...` — one `tutorialProgress` table plus its generated
  migration (generated with the package scripts, never by hand).
- The tutorial home screen under `apps/client/src/screens/tutorial/...`: the drawer
  entry lands here, not in a run — start from zero, resume, or jump to a topic (§4.3).
  An intro/finale card can live on this same screen. The overlay itself is not a screen.

### 4.2 Tutorial progress: the tutorial's state, as a bookmark

**Definition.** `tutorialProgress` is the tutorial's state machine, persisted. Exactly
one row exists per tutorial run, bound to that run's story, and it answers one question
at any moment: *which step is this run on, and which entity belongs to each step so
far?* Everything the UI says about progress — "part 2 of 5 — scenes and items", the
current voice line, whether continue is unlocked — is derived from this row plus the
static script (step ids, titles, groupings). No other place stores position: not the
UI store (which only mirrors the row for rendering), not the story row, not form
drafts. The engine is the only writer, and the row advances only when a step's entity
has been saved and validated (§5.2–§5.3).

One local-only table, `tutorialProgress`, holding pointers only:

- `id`, `storyId` (foreign key to stories, cascade on delete), `currentStepId`,
- `mode` (`story` | `system`, §5.1) — switchable mid-run from the overlay; the engine
  is the only writer of it too,
- `activeSessionId` (nullable, §4.4) — the optional session currently driving the
  overlay, or null when the main track is active,
- `steps` (json): per step id, the `entityId` created for it and completion state,
- `scriptVersion` (the bundled script's version when the run started; a mismatch
  triggers reconciliation on next entry, §5.9 — never a data migration),
- `createdAt`/`updatedAt` per local-table conventions. No sync handler is registered
  for this table; it never leaves the device.

Entities are the source of truth, in their normal tables, created through their normal
services. The row advances only after a step's entity has been saved, so resume is exact
by construction: read the row, open the current step's screen with its `entityId` — there
is no snapshot to drift. Mid-typing state also survives a restart on its own, because
form drafts are durable per entity (§3.5).

### 4.3 The engine loop

One step, end to end:

1. **Enter.** The engine creates the step's entity through its service, with the long
   fields (prompts, prose) already filled from the script. It records the entity id in
   `tutorialProgress` and remembers the entity's `version`/`updatedAt` baseline.
2. **Narrate.** Voice beats play over the destination screen (§5.1, "listen" phase).
3. **Type.** The overlay lifts its blocking layer; the person is in the real form,
   editing what the system pre-filled and typing the expected short answers.
4. **Complete.** The engine detects the save without any form cooperation (§5.2), reads
   the entity back, validates the script's expected fields (§5.3), writes the progress
   row, and advances.
5. **Exit paths, any time.** Pause: progress row stays; resume re-enters at the current
   step. Discard or graduate at the finale: §5.4.

**Starting options (the drawer entry).** The drawer lands on the tutorial home screen
(§4.1), offering: start from zero (discards any previous run — story tombstone plus
progress cascade, §5.4 — then a fresh run); resume (only when a progress row exists;
opens at `currentStepId`); or jump to a topic (a step or step group from the script).
Jumping forward fast-forwards the skipped steps: the engine creates their entities
with script payloads and marks them complete without the person typing. Jumping
backward reopens the target step's existing entity and rewinds `currentStepId`;
later steps keep their entities but lose completion and re-validate on re-save. The
`mode` (§5.1) is chosen the same way and remains switchable afterwards.

### 4.4 Script structure: sessions, main track and optionals

The script is a list of **sessions**; each session is an ordered list of steps. The
main session is the linear spine (create the story, a character, scenes, …). Optional
sessions carry advanced topics — Calendar, and so on — each addressing
its steps as `sessionId`/`stepId`.

Optional sessions run **inside the same tutorial story**, entered and exited without
disturbing the main track:

- `currentStepId` always points at the main track's cursor. `activeSessionId` is null
  on the main track, or names the optional session the overlay is currently driving.
- Entering an optional session stacks it over the main step: its steps create their
  entities (a calendar for the story being built, a route between its locations, a
  plot over its scenes) and mark themselves in the same `steps` map. Leaving returns
  the overlay to the main step exactly where it was.
- The tutorial home screen lists every session with its derived state (not started /
  in progress / done, from the `steps` map), so optionals are reachable at any time —
  beforewards, between main steps, or after the finale.
- Prerequisites stay honest: an optional step that needs a main-track entity checks
  for it on entry. Missing means the voice says so plainly and offers the jump
  (§4.3) to that prerequisite step; the fast-forward machinery is reused, not bent.

A separate story per optional session was considered and rejected: it fragments the
very context those topics teach (a calendar *for these scenes*, a route *between
these locations*) and multiplies progress rows for no isolation gain — the main story
is already local and unlisted (§5.4).

Starting Tutorial creates the story (`serverId` null), selects it exactly like the story
list does (§3.2), and replaces into `MainSystem`. Every later navigation goes through
the shared `navigationRef` (§3.3) to existing routes with existing params — edit forms
by entity id, detail/list screens by story-scoped routes the drawer already owns.

## 5. Extreme guidance without touching the current flow

### 5.1 Two overlay phases: listen, then type

Guidance strength comes from an overlay mounted once above the navigator, inert
whenever the tutorial UI store says no session is active:

- **Listen beats.** A voice card (speaker, line, continue) over a touch-catching dim
  layer: the explanation cannot be swiped past accidentally, and the drawer cannot be
  opened mid-line. The two guide characters alternate from the script data; a typewriter
  effect is component-local state if wanted.
- **Type beats.** The blocking layer lifts completely. Only the voice card (collapsed
  to the current instruction) and, optionally, a `GuideAnchor` highlight on the target
  field remain. The form is fully interactive — this is the real screen, unmodified.
- **System mode.** Beats carry a kind: `story` (the characters' lines) or
  `instruction` (the plain "do this on this screen" direction every step has).
  Story mode plays both; system mode filters to instructions only — no personas,
  no listen phase, no typewriter — while steps, entities, and validation stay
  identical. The mode lives on the progress row (§4.2) and can be switched from the
  overlay mid-run.
- **Character representation (undecided).** Beats reference speakers by id only.
  How the two characters look — names, portraits (the shared `Avatar` seeded by
  speaker id covers the interim), panels, or commissioned art — is a single
  presentation decision owned by the overlay component and its speaker registry;
  the script and engine do not change when it is made.
- **Always an exit.** Pause/exit affordances live on the voice card itself, never
  dependent on system back behaviour.

Hardening available during a session, runtime-only: the engine can set drawer
`gestureEnabled` off through navigation options and restore it on exit. No permanent
code path changes; the worst case without it is an edge-swipe peeking at the drawer,
which the overlay's blocking layer already covers on the screen surface.

### 5.2 Detecting "the person saved" with zero form changes

Forms differ in what save does next (pop back, stay, confirm persistence), so the engine
does not watch navigation alone. It watches the entity:

- At step entry, the engine holds the created entity's `version` baseline.
- On navigation focus returning to the overlay's host (or when the voice card's
  continue is pressed), the engine re-reads the entity through its service's getter.
  `version` advanced past baseline = saved = step complete.
- Saved nothing and left? The pre-created entity and its durable draft persist; resume
  reopens the same edit form with the same values. Nothing to reconcile.

### 5.3 Validating what the person typed

A script step may declare expected fields (for example the character name the tutorial
is waiting for). After the save is detected, the engine compares the stored entity
against them: match advances; mismatch keeps the step open with a corrective voice line
("almost — the name goes here") and reopens the same form. Validation reads through
service getters, so it tracks the service contract, not the screen's pixels.

### 5.4 Isolation: never listed, never synced, clean endings

- **Not listed.** The story list (`storyListStore.fetchStories`) excludes story ids the
  tutorial progress service reports as tutorial-owned — about ten lines in the store, knowledge
  of the table stays inside the tutorial module. Audit the direct `getAllStories` callers
  that bypass the store (`usePackFormResources`, showcase actions in
  `useShowcaseVersionActions`/`prepareShowcase`) and give pickers the same exclusion.
  The sync initializer already skips `serverId`-null stories by design (offline stories
  are the common case); confirm during implementation.
- **Never synced.** `serverId` null (§3.6) plus no sync handler for `tutorialProgress`.
- **Discard.** The existing story delete (tombstone through its service) plus the
  foreign-key cascade removing the progress row. Complete containment.
- **Restart.** Starting from zero (§4.3) discards the previous run exactly like
  Discard above, then creates a fresh story — exactly one tutorial story exists at
  a time.
- **Graduate.** Deleting the progress row alone turns the story into an ordinary local
  story: it appears in the list and can be assigned to a server through the normal
  flows. Zero extra machinery.

### 5.5 Onboarding isolation

Tutorial is entered from the selection drawer, after cold-install onboarding, so that flow
is untouched. Inside story drawers, first-open tours would normally fire on the Tutorial
story's screens; they must not. The precedent is `isShowcase` in `shouldStartTour`:
`useScreenTour` gains the tutorial session flag from the tutorial UI store (active session ⇒
treat as showcase ⇒ no tour starts). Seen-state is not touched, so traditional onboarding
still fires later on first real use of each screen — unrelated, un-consumed, intact.

### 5.6 Translations, separated

The script's prose (voice lines, prompts, story text) goes in tutorial-owned en/pt files
under the tutorial content folder and is merged into the i18next resources at init in
`apps/client/src/utils/format/i18n.ts` — its own namespace, consumed via
`useTranslation` with that namespace in tutorial components. The main locale files gain
only the drawer entry's title/label keys (two keys, both locales). Tutorial en/pt key
parity is enforced by extending the locales architecture test (or a tutorial-local parity
check beside it); the main files' parity test is unaffected.

### 5.7 The architecture guarantee

The script is data shaped like
`{ id, route, entity, payload, expect, beats }` — route names and service payloads are
the stable contracts, never UI selectors. Consequences:

- A screen redesign that keeps routes and services working cannot break the engine;
  the person still lands in the same form with the same entity.
- A route rename breaks loudly (navigation coverage architecture tests already enforce
  registered routes), and a service contract change breaks the engine's integration
  test: run the engine headless against the test database (`createTestDatabase`
  precedent in the service suites) asserting the final story shape and progress
  transitions — about 150 lines, one test file.
- The residual risk is a field removed from a form's UI while its service still accepts
  it: the script would wait for typing the person cannot see. Only end-to-end UI tests
  (`apps/e2e`) catch that class; explicitly out of scope for a first version.

### 5.8 Configuration surface: contained by design

Everything configurable about the tutorial lives in the tutorial module's own files;
nothing is added to existing settings screens, feature flags, or app configuration:

- **Content** (what is taught, in what words): the script data and en/pt prose under
  the tutorial content folder (§4.1). Adding an optional session, reordering
  steps, or rewriting a voice line is a data edit, not a code change — the same
  content-driven shape as `example-stories`.
- **Presentation** (how the guides look and sound): the overlay component and its
  speaker registry (§5.1), including the undecided character representation.
- **Structure** (step kinds, completion detection, validation semantics): the engine
  in the tutorial services. Changing these is a code change, but still inside the
  module — by §3.4–§3.5 the engine only ever calls public service/route contracts,
  so structural edits cannot leak into screens.

The script ships bundled with the app and versions with it. Step ids are therefore
contractual across releases: renaming one orphans an in-flight run's `currentStepId`,
and the engine must fall back sanely (resume at the session start) when the id no
longer exists — the policy decision is recorded in §8.

### 5.9 Updates and reconciliation: knowing the state at any moment

The stored row is never trusted blindly. On every entry the engine reconciles three
sources — the progress row (position), the bundled script (shape, carrying its own
`scriptVersion`), and the entities themselves:

- Step ids in the row that no longer exist in the script are dropped from the map.
- A `currentStepId`/`activeSessionId` pointing at a removed step resolves to the
  session's first incomplete step, else the session start.
- A current step whose entity was deleted underneath (the person deleted it inside
  the form) is recreated through its service and remapped — session restart (§4.3
  jump-to-start) is the manual version of the same move.

With that reconciliation, updates sort themselves:

- **New session or step (additive).** Nothing migrates. Absence from the `steps` map
  means not started; the home screen lists it on next entry.
- **Revision of a pending step.** If its entity is untouched since creation
  (`version` at baseline), the engine refreshes its fields to the new payload on next
  entry. If the person already typed (version advanced, or a durable draft exists),
  it is left alone — the draft stale-guard discards drafts whose base moved (§3.5).
- **Revision of a completed step.** Stays completed, with the person's saved content.
  The new shape only resurfaces via jump-back / replay (§4.3).

Operation logs need one explicit lesson. Because every write goes through a service
(§3.4), the tutorial story accumulates local operations like any other: pre-creates,
saves, edits. That is accepted, not worked around — isolation comes from `serverId`
null plus progress ownership (§5.4), never from bypassing the write path. Discard
leaves a tombstone and its local operations invisible; graduating pushes the full
history once (server-side compaction already absorbs backlogs). Operations are never
hand-purged: sync cursors are story-scoped, and a hand-purged log under a live story
breaks its next sync instead of saving space nobody sees.

## 6. Cost summary

| Piece | Cost | Touches existing code |
| --- | --- | --- |
| Drawer entry (ExampleStories precedent) | ~15 lines + 2 locale keys | `StorySelectionStack.tsx` |
| Tutorial home (start / resume / jump-to-topic) | ~100 new lines | entry targets it |
| System mode (beat filtering + mode switch) | ~30–50 lines | overlay + progress field |
| Optional sessions (script groups + active-session state) | data + ~30–60 lines | progress field |
| Engine (loop, completion detection, validation) | ~300–500 new lines | none (uses `navigationRef`, services) |
| Voice overlay (two speakers, listen/type phases) | ~200–300 new lines | mounted once in `AppNavigator.tsx` |
| `tutorialProgress` table + migration (generated) | 1 schema file + 1 migration | schema index only |
| List isolation | ~10 lines in `storyListStore` + picker audit | `storyListStore.ts`, 2–3 callers |
| Onboarding suppression | ~5 lines, `isShowcase` precedent | `useScreenTour` (+ predicate param) |
| Separated translations | 2 new files + ~6 init lines | `i18n.ts`, locales test extension |
| Engine integration test | ~150 lines, 1 file | none |
| Auto-filled long prompts | 0 — engine pre-creates via service (§3.5) | none |

Total: 4–6 new files (plus content), ~950–1,450 new lines, 3–4 existing files touched
additively, zero screens/forms/services modified, zero changes to the stories table.

## 7. Alternatives considered and rejected

- **Inject `initialValues` into each form.** ~30–50 lines per form across screen, route
  params, and state hook, for the same result the edit-mode path gives for free (§3.5).
  Also couples Tutorial to every form's internals — the exact fragility to avoid.
- **A flag column on stories** (`isTutorial`): schema + shared schema + sync payload risk
  (the flag would travel if the story is ever assigned a server), plus a filter in every
  list query. Progress-table ownership (§5.4) achieves invisibility with the knowledge
  contained in the tutorial module.
- **Title-prefix convention** for exclusion: fragile, user-visible, breaks on rename.
- **Bulk `importFullStory` upfront** (§3.1): creates the whole story before anyone
  types anything, which defeats progressive beats and checkpoints. Kept as the content
  format precedent only.
- **Writing form drafts directly** to pre-fill: couples Tutorial to draft storage internals
  (`useDurableFormDraft` keys/stale guards) instead of the service contract.

## 8. Open decisions for the planning step

- Script scope: which forms are on the Tutorial path (Story → Character → Chapter → Scene
  is the natural minimum; Arc comes free with `createStory`), and how strict each step's
  expected-field validation is.
- Typewriter effect for voice lines: component-local either way; decide on tone, not cost.
- Finale default: graduate (keep as a real local story) or discard — and replay policy
  (proposed: one story per run; replay creates a new one, old progress row deleted).
- Gesture hardening strength during sessions: overlay blocking only, or also runtime
  drawer `gestureEnabled` off (§5.1).
- Character representation: portrait style, art assets, and how much presence the two
  guides get on screen (§5.1) — presentation-owned, but it sets the tutorial's tone.
- Default mode on a fresh start (story vs. system) and whether the home screen asks,
  or simply inherits the last run's `mode`.
- Restart semantics: discard the previous run (proposed, §5.4) vs. archive several
  runs — and confirmation of the jump-backward completion reset (§4.3).
- Optional sessions inside the main run's story with an active-session overlay
  (proposed, §4.4) vs. a separate story per session — and the prerequisite policy
  when an optional session needs a main-track entity that does not exist yet.
- Script revision nuance (§5.9): which revisions count as material enough to
  auto-refresh pending untouched entities vs. only text — and whether the home
  screen should announce "tutorial updated" when `scriptVersion` advances.

## 9. Files touched if built (checklist)

Existing files, additive only:

- `apps/client/src/navigation/stacks/StorySelectionStack.tsx` — drawer entry + param list.
- `apps/client/src/navigation/AppNavigator.tsx` — overlay mount; export `navigationRef`
  if the engine lives outside components.
- `apps/client/src/utils/format/i18n.ts` — merge tutorial namespace resources.
- `apps/client/src/state/story/storyListStore.ts` — tutorial-owned exclusion.
- `apps/client/src/hooks/guides/useScreenTour.ts` (+ `shouldStartTour` param) — suppression.
- `apps/client/src/locales/en.json` / `pt.json` — drawer entry title/label only.
- DB schema index + generated migration for `tutorialProgress`.

New files:

- Tutorial engine service and progress service under the tutorial services folder (§4.1).
- Voice overlay component and tutorial UI store.
- Tutorial content: script (main + optional sessions) + en/pt prose.
- Tutorial home screen (start / resume / jump-to-topic); intro/finale cards can live on it.
- Engine integration test (headless, test database).

## 10. Future directions (out of v1 scope)

- **Graduation recap.** The finale summarises what was built (entity counts read
  from the story itself) before graduate/discard — presentation only.
- **Update badges.** The home screen compares the row's `scriptVersion` with the
  bundled one and badges new/changed sessions. Derived, no migration.
- **Callbacks in real use.** A completed session can flag a one-line voice callback
  the first time the person opens that area on their own story (a read-only check
  of progress flags) — continuity without coupling screens to tutorial state.
- **Authored scripts.** The script is plain data like the example-stories content;
  once the format stabilises, user/community tutorials could reuse the same
  pipeline (the packs precedent).
- **Run archive** instead of discard-on-restart (§8), only if people actually
  finish the tutorial twice.



