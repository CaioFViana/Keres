# Keres — instructions for coding agents

This file is the short, operational rulebook for agents working in this
repository. Human contributor guidance is in [CONTRIBUTING.md](CONTRIBUTING.md);
architecture and procedures live in [docs/](docs/). When this file and a
linked document disagree, the linked document and the code win — fix this
file in the same change.

## Repository map

Bun workspaces monorepo, MPL-2.0. The full rules are in
[docs/structure/file_structure.md](docs/structure/file_structure.md); in short:

- `packages/shared` — the contract both sides agree on: entities, Zod
  schemas, pure rules and engines. No app imports, no framework.
- `packages/charon` (+ `charon-drizzle-postgres|sqlite|mysql`) — the generic
  offline-first sync engine. Zero runtime dependencies, no Keres vocabulary
  (no story, tier or favourite concepts); hosts bind it through ports. Its
  security contract is in [packages/charon/README.md](packages/charon/README.md).
- `apps/api` — the server. Routes in `src/modules`, logic in `src/services`,
  sync handlers in `src/services/entity-sync-handlers`.
- `apps/client` — the app. Screens call hooks, hooks call services, services
  own the database and the operation log. A screen never imports another screen.
- `apps/web` — admin panel, showcase and landing: three Vite builds of one
  project (`src/site` is the landing the API serves at its root).
- `apps/desktop`, `apps/payments`, `apps/verification`, `apps/e2e` — Electron
  shell, payment connectors, identity verification, browser journeys.

## Read before touching

| Change kind | Read first |
| --- | --- |
| Sync, conflicts, operation log | [docs/structure/sync.md](docs/structure/sync.md) — highest risk; ask before starting |
| Adding an entity or a field | [docs/procedures/adding_an_entity.md](docs/procedures/adding_an_entity.md) |
| Screens, layout, file placement | [docs/structure/screen_flow.md](docs/structure/screen_flow.md) and [docs/structure/file_structure.md](docs/structure/file_structure.md) |
| A rule in `packages/shared` | The test next to the rule, then [docs/structure/testing.md](docs/structure/testing.md) |
| Product boundaries | [docs/product/FEATURE_LANDSCAPE.md](docs/product/FEATURE_LANDSCAPE.md) and [docs/product/feature_inventory.md](docs/product/feature_inventory.md) |
| Release work | [docs/procedures/release_process.md](docs/procedures/release_process.md) |

`docs/legacy/` holds finished or superseded design plans. It is history, not
specification: never treat a plan there as a claim about current behaviour.

## Commands

Install once with `bun install`. Run tests and checks through each package's
own `test`/`lint`/`typecheck` scripts — never `bunx jest` or `bunx vitest`
directly, because the scripts already enforce worker and memory limits.

| Command | What it runs |
| --- | --- |
| `bun run typecheck` | Types for every workspace plus repo scripts |
| `bun run lint` | Each package's linter |
| `bun run check` | Biome formatting and static checks, whole repo |
| `bun run knip` | Dead code and undeclared dependencies |
| `bun run docs:audit` | Broken paths in docs and READMEs |
| `bun run test:report` | Every suite with coverage floors; prefer over raw `test` output |
| `bun run --cwd apps/client test` | Client Jest suite (already capped at 2 workers) |
| `bun run --cwd apps/api test` | API unit + Postgres + SQLite integration (needs Docker services) |
| `bun run test:charon-db` | Charon Postgres/MySQL adapters against real databases |
| `bun run test:charon-fuzz-api` | Client sync engine against the real API (Postgres first) |

On a small machine run one workspace at a time. For Vitest workspaces without
an embedded cap, add `--maxWorkers=2`. Known false alarms on small machines
(Jest worker SIGTERM, a stray `act(...)` warning) are documented in
[docs/structure/testing.md](docs/structure/testing.md) — check there before
declaring a suite red.

## Before every commit, and before declaring done

Run these on the touched scope, fix every finding, and only then commit:

1. Biome format check on touched files (`bunx biome format <files>`).
2. Lint for every touched workspace (`bun run --cwd <workspace> lint`, or the
   file-scoped Biome lint while iterating).
3. Typecheck for every touched workspace (`bun run --cwd <workspace> typecheck`).
4. Tests: by default, the tests covering the changed files plus the
   architecture tests. Run whole suites only when asked, when CI will run
   them anyway, or when the blast radius is broad (shared contract, Charon
   engine, cross-workspace changes). Suites are long; that trade-off is
   deliberate.

Never push to a remote. Pushing — and any publishing that follows from it —
is always manual and stays with the user: finish the work committed and
verified locally, then stop and report. Before handing off for that manual
push, run the full gate set from [CONTRIBUTING.md](CONTRIBUTING.md):
`typecheck`, `lint`, `check`, `knip`, `test:report`.

## Hard rules

- Code, comments, tests and documents are in English. User-facing strings
  exist in English and Portuguese (locales must carry the same keys).
- Never write to a story table outside its service; the service records the
  operation that makes the change reach other devices.
- Deleting is a tombstone (`isDeleted`/`deletedAt`), never a hard `DELETE`
  on a synced row.
- Do not log with `console`; use the workspace logger. New client events are
  typed in `apps/client/src/state/events/entityEvents.ts` before use.
- Declare what you import: every package a workspace imports must be in its
  own `package.json` (`bun run knip` fails otherwise). Read a knip finding as
  a question, not an order — grep before deleting, some entry points are
  loaded by name or path and listed with reasons in `knip.json`.
- Folders are `kebab-case` (the folder-per-component layout under
  `apps/client/src/components/` carries the component's PascalCase name instead); imports use aliases (`@/src/...`), never `../` - except inside the library packages `packages/shared` and `packages/charon`, whose internal imports stay relative (they are consumed as source, so an alias there would not resolve for the apps);
  a file stays under 600 lines. Architecture tests enforce these — read a
  failing architecture test as a message about what you forgot, and never
  weaken a test or lower a coverage floor to make it pass.
- Do not edit generated files by hand (migration snapshots, generated
  registries, lockfiles by hand). Generate them with the package scripts.
- Do not change `ReleaseVersions.ts` outside a release. Never commit secrets
  or `.env` files.
- The Charon engine stays generic: policy (who may sync what) arrives through
  its ports from the host; Keres business rules (plans, NSFW, tiers, story
  permissions) stay in Keres. Never add story/favourite/tier concepts to
  `packages/charon`.

## Commits and documentation

- One idea per commit, small steps. The message is one short line starting
  with an area tag naming the part of the repository the change touches —
  `(APP)`, `(API)`, `(SYNC)`, `(TEST)`, `(DOCS)`, `(REPO)` and so on. There
  is no closed list; pick the tag a reader would search `git log` by, and
  combine areas with a slash when a change truly spans two (`(APP/API)`).
  The Tauri shell in `apps/desktop-nymph` is `(NYM)`, kept apart from the
  Electron desktop's `(APP)` history.
- Update the documentation that describes what you changed — the relevant
  `README.md` or `docs/` page — in the same commit. A document that disagrees
  with the code is worse than none; every path in backticks in docs must
  exist (`bun run docs:audit`).
- Leave the working tree clean of changes you did not make. Stage named
  files; never commit unrelated untracked files.
- Never push to a remote, however the task is phrased ("finish it", "ship
  it") - commits stay local and the push is always the user's manual step.
