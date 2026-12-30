# Architecture audit — backlog by ROI

Audit of the monorepo against the repository's clean/hexagonal architecture
rules, with the findings ranked by return on effort (impact divided by the
cost of the fix). This document is the control: each item is only checked
when the corresponding commit lands, with the hash next to it. One commit per
item, or per coherent group when the commit plan at the end says so.

## Method and limits

Six fronts read file bodies by area (shared, charon, API, client, secondary
apps, and a cross-cutting pass over scripts and tests) and a synthesizer
ranked 62 surviving findings after merging duplicates. The adversarial
verifier planned for the audit never ran: it received an empty list because
of a payload size limit, so no finding was adversarially refuted and some
may be overstated.

Sampled evidence, not exhaustive: about 35 API sync handler bodies and the
provider bodies of the secondary apps were checked by search and sampling,
not opened one by one. Two items may be intentional decisions and must be
confirmed before becoming work: the no-operation-log path of the admin
service (rank 9) and the sqlite-only asymmetry of the charon (rank 52).

The overall picture is good: no `../` relative imports in the client and the
API, `console` confined to the logger in almost everything, heavy
dependencies out of the shared barrel enforced by test, correct tombstones
in the client, and a clean `bun run knip`.

## How to use this document

- When an item is done: check `[x]`, note the hash in the completion log and
  commit the isolated item, with the repository rules document's gates run
  on the touched scope (formatting, lint, types and the tests covering the
  change, plus the architecture tests).
- Do not weaken a test or a floor to close an item: fix the code.
- Items marked as a pending decision only enter after the intent is
  confirmed.

## Cross-cutting themes

1. Swallowed errors become empty success: ranks 1, 2, 8, 39, 42, 45, 46.
2. Inconsistent error mapping becomes a 500: ranks 3 and 10.
3. Thick routes and screens where the neighbours are thin: ranks 11, 21, 24,
   25, 26, 27, 29, 55.
4. Duplicated logic that already diverges: ranks 19, 23, 30, 44, 47, 56, 59.
5. Architecture tests with gaps: ranks 16, 20, 25, 33, 60.
6. Real-clock sleeps in tests: rank 17.
7. The 600-line ceiling applied to only part of the repo: ranks 13, 14, 15,
   16, 51, 53, 57, 58, 62.

## Quick wins (ranks 1–8)

- [x] 1. `apps/api/src/services/payments/CheckoutService.ts:151` (and :319) —
  `.catch(() => [])` in `listMethods` hides a connector outage behind
  "method unavailable". Log the failure before the 400.
- [x] 2. `apps/api/src/services/publication/StoryPublicationService.ts:164` —
  blob deletions with `.catch(() => undefined)` and swallowed rollback
  cleanup. Log and expose the orphan count.
- [x] 3. `apps/api/src/services/stories/StoryPermissionService.ts:152` —
  plain `Error` where the method already uses `AppError` 400/403/409. Throw
  `AppError` with the right status instead of a 500.
- [x] 4. `apps/client/src/screens/narrative-elements/scenes/SceneDetailScreen.tsx:30` —
  screen imports a type from another screen. Move the `ParamList` to the
  navigation.
- [x] 5. `apps/desktop/src/main.ts:321` — direct `console` and messages in
  Portuguese. Route through the workspace logger, in English.
- [x] 6. `apps/desktop/src/main.ts:786` — floating `createWindow()` with no
  catch. Await/handle it and show the build message that already exists.
- [x] 7. `scripts/move-files.ts:12` — imports `typescript` without declaring
  it. Declare the devDependency in the root workspace.
- [x] 8. `scripts/generate-map-icon-paths.ts:27` — a failed icon silently
  becomes white. Collect failures and exit with code 1, like the sibling
  generator.

## High impact, medium effort (ranks 9–12)

- [x] 9. `apps/api/src/services/admin/AdminStoryService.ts:246` — write to
  the stories table outside the owning sync service, with no operation log,
  outside a transaction. Write through the owning sync handler, in a
  transaction with version and log. **Pending decision: confirm intent.**
- [x] 10. `apps/api/src/services/entity-sync-handlers/CharacterSyncHandler.ts:31`
  (and about 30 handlers) — duplicates throw plain `Error` instead of
  `SyncConflictError`; it becomes a 500 and drops the batch. Throw the typed
  error.
- [x] 11. `apps/api/src/modules/auth/auth.route.ts:291` — route orchestrates
  account, recovery codes, terms and token with no single transaction. Move
  it to a transactional service.
- [x] 12. `apps/client/src/services/storymanagement/notes-tags-comments/FavoriteService.ts:267` —
  hard delete/update without `recordLocalOperation`. Tombstone through the
  soft-delete helper that records the operation.

## Complete ranked backlog (13–62)

### Large files and the line ceiling

- [x] 13. `apps/desktop/src/main.ts:289` — 805-line Electron shell mixing
  window, capture, smoke test, vault and media IPC. Extract modules by
  responsibility.
- [x] 14. `packages/shared/graphs/timeline/storyTimelineLayout.ts:1` —
  724 lines in one module. Separate constants and geometry.
- [x] 15. `packages/shared/manuscript/compile/export/manuscriptCompiler.ts:1` —
  675 lines: block model together with the linear/gamebook compilers.
  Separate the two.
- [x] 16. `packages/shared/manuscript/reader/readerApp.ts:1` — 667 lines of
  engine in an untyped string, with the 600 ceiling unenforced outside
  client/charon/scripts. Extract a typed source and enforce the ceiling in
  CI for the shared package.
- [x] 51. `packages/charon/client/Push.ts:91` — 782 lines; siblings
  `PushService`, `ClientSyncEngine`, `Pull` and `ConflictCoordinator` also
  over the ceiling. Separate envelope, quarantine, batches and rebase.
- [x] 53. `apps/api/src/services/entity-sync-handlers/BaseSyncEntityHandler.ts:1` —
  751 lines mixing mechanics, OCC, sanitization and hardcoded tables that
  bypass the registry. Separate and route everything through the registry.
- [x] 57. `apps/client/src/services/media/MediaFileService.ts:1` — 762 raw
  lines that only pass the code-line metric. Split the file or count raw
  lines in the gate.
  Done: split into `mediaStoragePaths`, `mediaMimeSniffing` and
  `mediaThumbnails`; the service delegates and keeps the public API.
- [x] 58. `apps/client/src/navigation/stacks/StorySelectionStack.tsx:1` —
  668 raw lines near the ceiling the same way. Split by sub-flow.
  Done: each sub-flow became its module (`ServerManagementStack`,
  `FriendshipStack`, `PacksStack`, `ShowcaseStack`, `NewsStack`,
  `SettingsStack`, `StorySelectionMainStack`); the original file keeps only
  the drawer, and screens import the types from their sub-flow's stack.
- [x] 62. `apps/web/src/styles.css:1` — 1,521 lines of global admin CSS.
  Split by page/component with shared tokens.
  Done: 14 files in `apps/web/src/styles/` (tokens first, then
  base/login/layout/forms/log-detail/messages/activity/payments, the
  polishes that override them, tiers and dialogs) imported in the original
  order by `styles.css` — reconstruction verified identical to the previous
  one, cascade unchanged.

### Layers: routes, screens, hooks and services

- [x] 21. `apps/api/src/services/payments/CheckoutService.ts:208` —
  expire/insert/call-provider/update sequence with no transaction.
  Transaction with compensation, or an outbox for the provider call.
- [x] 24. `apps/client/src/components/features/gallery/GalleryManager/GalleryMediaViewerOverlay.tsx:3`
  — component imports a value from a screen (idem
  `ShippedPacksInstallerOverlay`). Move the content into `components/`.
- [x] 25. `apps/client/src/screens/narrative-elements/choices/ChoiceViewScreen.tsx:27`
  and `apps/client/src/screens/enter-stack/servers/ServerDetailScreen.tsx:43`
  — screens instantiate services and open Drizzle directly, bypassing hooks.
  Extract co-located hooks and extend the layering test beyond form screens.
- [x] 26. `apps/client/src/hooks/social/useUserProfileResolver.ts:47` —
  hook queries the database directly (idem `useAuthorProfiles`). Move the
  queries into services called by the hooks.
- [x] 27. `apps/client/src/screens/enter-stack/account/AppSettingsScreen.tsx:254` —
  screen orchestrates an order-sensitive persistence sequence. Move it into
  a service method.
- [x] 29. `apps/verification/src/pages/upload/uploadRoute.ts:121` — route
  orchestrates writing the blob, marking it sent and burning the token, and
  reads the store directly elsewhere. Move the sequence into the
  verification service.
- [x] 55. `apps/payments/src/routes.ts:163` — 372-line handler with provider
  selection, mock and verify inline, with no service layer. Extract a
  service mirroring the verification's structure.
- [x] 54. `apps/client/src/components/features/list-items/SceneListItem.tsx:14` —
  Drizzle types leak into presentation, with no DTO. Map rows to DTOs at
  the service/hook boundary.

### Duplication between copies

- [x] 19. `packages/charon-drizzle-postgres/index.ts:64` and
  `packages/charon-drizzle-core/serverOperationLog.ts:58` — 488 + 298
  identical lines across the three dialects. Extract a dialect-parameterized
  core.
- [x] 23. `apps/api/src/services/payments/connector/signedClient.ts:49` —
  signed client duplicated in the verification, with real drift. Extract a
  shared signing package/helper.
- [x] 30. `apps/payments/src/protocol/signing.ts:116` — signing/nonce copies
  have already diverged (verification has `verifyCanonical`, payments does
  not). Share the helper or pin the two copies with a conformance test.
- [x] 44. `apps/client/src/hooks/social/useAuthorProfiles.ts:39` —
  story→server lookup duplicated in `useFavoriters.ts:30`. Extract a common
  hook/service.
- [x] 47. `apps/e2e/tests/support/app.ts:35` — `acceptDocument` duplicated in
  `online.ts:20`. Extract a parameterized helper.
- [x] 56. `packages/shared/manuscript/reader/readerEngineCore.ts:1` —
  simulation logic copied as a string from the typed version. Generate or
  share it from a single source, keeping the equality test.
  Done: a single core from which the published string is generated
  (`readerEngineSource.ts` via `scripts/generate-reader-engine.ts`, with
  `--check` in CI) and the typed simulation adapts to it.
- [x] 59. `scripts/count-code-lines.ts:94` — `countLines` duplicated in the
  client's layering test; coverage prefixes duplicated between check and
  update. Extract a shared lib.
  Done: `scripts/lib/codeLines.ts` (the `code:lines` script and the client
  and shared ceiling tests count through it) and
  `scripts/lib/coverageScopes.ts` (check and update read the same scopes).

### Architecture tests and tooling

- [x] 17. `packages/shared/test/manuscript/reader/storyReader.test.ts:558`
  (and `apps/api/test/modules/newsPosts.integration.test.ts:115`,
  `apps/client/test/screens/enter-stack/social/FriendshipFormScreen.test.tsx:245`) —
  real-clock sleeps of 50 to 2,100 ms. Replace with fake timers, waits on
  assertions, or backdated timestamps.
- [x] 20. `packages/charon/test/architecture.test.ts:15` — the scan excluded
  `adapters/` and `registry/`, only looked at `from` specifiers and looked
  for neither host vocabulary nor dynamic `import()`. Scan everything, with
  vocabulary and dynamic imports.
- [x] 33. `apps/client/test/architecture/layering.test.ts:391` — an old
  exemption masked the live 677-code-line `age-verification-local.ts` as
  archived. Split the file or fix the exemption's premise.
- [x] 60. `docs/structure/file_structure.md:11` — the kebab-case folder rule
  with no test enforcing it. Add a folder-name architecture test.
  Done: a test in the client's layering suite scanning the source trees
  (with the documented `components/` PascalCase exception); renamed
  `charonFuzz`→`charon-fuzz` and `ageVerificationLocal`→`age-verification-local`;
  AGENTS.md aligned to the exception.

### Performance and concurrency in the API

- [x] 22. `apps/api/src/services/tiers/TierEnforcementService.ts:188` —
  per-entity-type COUNT fan-out, called twice per creation, with no lock:
  the plan ceiling is breakable under concurrency. One grouped query, in a
  transaction.

### Contracts and boundaries

- [x] 18. `packages/shared/index.ts:247` — the barrel reaches the heavy PDF
  (`pako`/`fontkit`) via `manuscriptPdf`. Exile it behind a subpath like
  docx/jszip and extend the boundaries test.
  **Lower confidence: cost measured only by the import graph.**
- [x] 28. `apps/payments/src/routes.ts:373` — `POST /v1/subscriptions/due`
  returned `{}` ignoring the body, and the capability was never advertised.
  Implement what is due or remove the endpoint and the capability.
- [x] 31. `apps/web/src/site/api/landing.ts:122` — DTOs mirrored by hand with
  JSON casts and no validation. Validate with Zod schemas at the boundary.
- [x] 34. `packages/shared/schemas/narrative/CharacterSchemas.ts:28` —
  Zod fields duplicated by hand where Gallery/Tier use `.omit`. Derive the
  creation schema by omit from a shared object.
- [x] 35. `packages/shared/manuscript/compile/export/timesWidths.ts:4` —
  file generated by a script outside the repo. Commit the generator in
  `scripts/` and add a regeneration check.
- [x] 36. `packages/charon/core/conflict.ts:7` — contract package depends on
  the charon through a shim in the barrel. Move the shim into the charon or
  exile it from the barrel.
- [x] 48. `apps/payments/src/providers/mock.ts:1` — provider imports
  `STORE_CSS` and builds presentation HTML. Inject the CSS/page through the
  routes layer.
- [x] 52. `packages/charon-drizzle-sqlite/index.ts:556` — only sqlite
  delivers ClientDatabase and ConflictStore; postgres/mysql leave the host
  to implement them by hand. Port them to the other dialects or document
  the asymmetry. **Pending decision: confirm intent.**

### Generic engine (charon) and vocabulary

- [x] 37. `packages/charon/client/ClientSyncEngine.ts:462` and
  `packages/charon/core/compaction.ts:20` — host vocabulary (story,
  character, favourites) in the generic engine's code, comments and README.
  Rename it to generic scope terms.
- [x] 38. `packages/charon/ports/RuntimePorts.ts:9` — Clock, Event and Media
  ports exported with no consumer in the engine. Remove them or mark them
  experimental until the engine consumes them.
- [x] 39. `packages/charon-drizzle-core/internal.ts:22` — `parsePayload` with
  catch returns null and becomes `{}`: corruption silently becomes an
  empty payload. Log or throw.
- [x] 40. `packages/charon/client/Scheduler.ts:72` — default timers bypass
  the `TimerPort` through the global `setTimeout`, despite the module
  claiming otherwise. Require injection or warn when using the default.
- [x] 41. `packages/charon/examples/todo/example.ts:244` — `console.log` in
  the example hosts copy. Use the logger port or mark it as a demonstration
  exception.
- [x] 61. `packages/shared/utils/storySimulation.ts:1` and
  `packages/charon/client/Push.ts:6` — `../` imports against the AGENTS.md
  rule, with no configured aliases and the doc contradicting itself. Add
  aliases and migrate, or amend the rule for shared/charon.
  Done (amendment): the two library packages hold ~1000 relative imports and
  an internal alias would have to resolve in every consumer; the AGENTS.md
  rule and the Imports section of `file_structure.md` now scope the alias
  requirement to the applications.

### Scripts and operation

- [x] 32. `scripts/test-report.ts:22` — the preferred gate omitted the
  verification workspace. Add it to the project list.
- [x] 42. `apps/api/src/services/compliance/AccessRecordService.ts:55` —
  `console.error` outside the logger (idem the `ApiLogService` fallback).
  Route through the logger/ApiLogService.
- [x] 43. `apps/api/src/services/sync/publicFavoriteRepair.ts:92` —
  line-by-line inserts inside a transaction with up to 8 retries. One batch
  insert.
- [x] 45. `apps/client/src/hooks/social/useUserProfileResolver.ts:85` —
  catch silently returns undefined and the screen shows the raw userId. Log
  before the fallback.
- [x] 46. `apps/web/src/pages/tiers/TiersPage.tsx:89` — `.catch(() => {})`
  kept the default BRL currency and mislabeled every price. Show an error
  state.
- [x] 49. `scripts/lib/version.ts:10` — the versioned list omitted the
  verification (1.10 against the root's 1.11). Add the package or fix the
  declaration and the gate.
- [x] 50. `scripts/run-all.ts:47` — `--only` with a missing script logged a
  skip and exited 0. Exit non-zero when the named package has no such
  script.

## Commit plan

One commit per item, in rank order, with the touched area's tag:

1. Ranks 1–3 (API): `(API)` each, with the box checked in this file alongside.
2. Ranks 4–8: `(APP)`, `(APP)`, `(APP)`, `(REPO)`, `(REPO)`.
3. Ranks 9–12: `(API)` for 9 (after confirming the intent), `(API)` for 10,
   `(API)` for 11, `(APP)` for 12.
4. From then on, one commit per rank, grouping only when the item itself is
   a merged group (17, 19, 20, 25, 37, 61).

## Completion log

| Rank | Commit | Date |
|---|---|---|
| 1 | `54cf564d` | 2026-12-17 |
| 2 | `3e24d41e` | 2026-12-17 |
| 3 | `717600e8` | 2026-12-17 |
| 4 | `d8359665` | 2026-12-17 |
| 5 | `e298eaee` | 2026-12-17 |
| 6 | `c456be1b` | 2026-12-17 |
| 7 | `659ccb97` | 2026-12-17 |
| 8 | `dd8e44bb` | 2026-12-17 |
| 9 | `3e7d9414` | 2026-12-17 |
| 10 | `838bab78` | 2026-12-17 |
| 11 | `7ea6a944` | 2026-12-17 |
| 12 | `b2c17489` | 2026-12-17 |
| 13 | `e27461c5` | 2026-12-17 |
| 14 | `59063f65` | 2026-12-17 |
| 15 | `6e684079` | 2026-12-17 |
| 16 | `228b492f` | 2026-12-17 |
| 17 | `f92d7763` | 2026-12-17 |
| 18 | `68a821ec` | 2026-12-17 |
| 19 | `2c88efd8` | 2026-12-17 |
| 20 | `e550e9d1` | 2026-12-17 |
| 21 | `69d7dab4` | 2026-12-17 |
| 22 | `435a432e` | 2026-12-17 |
| 23 | `9ceae102` | 2026-12-17 |
| 24 | `ff9a1298` | 2026-12-17 |
| 25 | `cf1587ab` | 2026-12-17 |
| 26 | `b9ceac8a` | 2026-12-17 |
| 27 | `dfb68c3d` | 2026-12-17 |
| 28 | `e4338ec6` | 2026-12-17 |
| 29 | `d4de9d5b` | 2026-12-17 |
| 30 | `129a1126` | 2026-12-17 |
| 31 | `64b0ebbd` | 2026-12-17 |
| 32 | `309aa7ab` | 2026-12-17 |
| — | `e9bf0fb5` | 2026-12-17 |
| 33 | `2ec8ce76` | 2026-12-17 |
| 34 | `198190be` | 2026-12-17 |
| 35 | `d74d3855` | 2026-12-17 |
| 36 | `ea98ebbd` | 2026-12-17 |
| 37 | `dc634e48` | 2026-12-17 |
| 38 | `1a0e1776` | 2026-12-17 |
| 39 | `765bfdb2` | 2026-12-17 |
| 40 | `34f11b7d` | 2026-12-17 |
| 41 | `9b9a6a8f` | 2026-12-17 |
| 42 | `33c121ec` | 2026-12-17 |
| 43 | `1b06fb26` | 2026-12-17 |
| 44 | `07e06a2d` | 2026-12-17 |
| 45 | `8c3900bd` | 2026-12-17 |
| 46 | `283edea0` | 2026-12-17 |
| — | `b9016c7b` | 2026-12-17 |
| 47 | `797f7117` | 2026-12-17 |
| 48 | `09220ba9` | 2026-12-17 |
| 49 | `477f11b9` | 2026-12-17 |
| 50 | `9f276d50` | 2026-12-17 |
| 51 | `eb7c49b1` | 2026-12-17 |
| 52 | `30cd956c` | 2026-12-17 |
| 53 | `9273f7d2` | 2026-12-17 |
| 54 | `c0661380` | 2026-12-17 |
| 55 | `6ddea335` | 2026-12-17 |
| 56 | `4f295a41` | 2026-12-17 |
| 57 | `131d7a20` | 2026-12-17 |
| 58 | `674bed65` | 2026-12-17 |
| 59 | `1e85b6f5` | 2026-12-17 |
| 60 | `bd600e83` | 2026-12-17 |
| 61 | `c60cc020` | 2026-12-17 |
| 62 | `205670d0` | 2026-12-17 |
| — | `14cd9252` | 2026-12-17 |
| — | `19c70d20` | 2026-12-17 |
| — | `5519f39e` | 2026-12-17 |

