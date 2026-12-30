# Testing

How Keres is tested, what the coverage floors mean and how to add a test. The history of how the repository got here (a September 2026 roadmap with phases) is in git; this document keeps only the rules that are still enforced.

## Running tests

| Command | What it runs |
| --- | --- |
| `bun run test:report` | Every suite, with coverage, and a summary table per workspace. Prefer it over reading the raw output of `bun run test`. |
| `bun run --cwd apps/client test` | The client (Jest). Already limited to two workers and a 512 MB idle limit. |
| `bun run --cwd apps/api test` | The API's whole suite behind one command: unit, Postgres integration and SQLite integration as Vitest projects, run as concurrent processes (each with its own coverage floor), merged into one coverage report checked against the combined `api` floor. Brings `postgres-test` and `s3-test` up with docker compose and removes them after; with `DATABASE_URL` already set (the CI service) it runs against that database instead. |
| `bun run --cwd apps/desktop test:sqlite-web` | The desktop app's web SQLite in Electron (wa-sqlite over OPFS with `SharedArrayBuffer`, behind the `app://` protocol's COOP/COEP headers): a long result comes back whole, a SQL error keeps its message, and a story import replaces what an interrupted one left behind. It builds the client with the probe in it first (`EXPO_PUBLIC_SQLITE_WEB_SMOKE_TEST`). **That flag is inlined at build time: a Metro cache left by an earlier export keeps the old value and the run times out**, so after any other export build with `expo export -p web --clear`. Runs in CI as `desktop-sqlite-smoke`, under `xvfb`. |
| `bun run --cwd apps/e2e test:pages` | The web client's build in a real browser (Playwright), served like GitHub Pages serves it: boot under the Pages path, the service worker that isolates the page, the WASM SQLite, a first story that survives a reload. Build first: `bun run --cwd apps/client build:pages` with `KERES_WEB_BASE_URL=/Keres/client`; `E2E_CHANNEL=chrome` uses the installed Chrome instead of downloading Chromium. Runs in CI as the `e2e-web` job. |
| `bun run --cwd apps/e2e test:online` | The client a person uses with a server, in two browser profiles of one account against the real API on a throwaway SQLite database (`apps/e2e/api-server.ts`, port 3399): sign-up, a story sent to the server, the pull on sign-in on the second device, and each device seeing the other's edit. Build first: `bun run --cwd apps/client build:hosted` (the API serves `dist-hosted` at `/client`). Runs in CI as `e2e-online`. |
| `bun run test:charon-fuzz-api` | The client's Charon sync engine against the real API (Postgres up first): three devices edit one story at random and must converge. Runs in CI as the `charon-fuzz` job; `CHARON_FUZZ_SEEDS=200` for a deeper local run. |
| `bun run test:charon-db` | The Postgres and MySQL Charon adapters against their real databases, required (their global setups fail fast when unreachable - nothing skips): with a `KERES_CHARON_CONFORMANCE_*_URL` already set (the CI services) it runs against that database; otherwise it brings that adapter's compose service up, runs, and removes it. It is also what each adapter package's own `test`/`test:coverage` scripts call (with `--only`), so every runner gets the same behaviour with no wiring of its own. The Postgres adapter runs against its own `keres_charon_test` database on `postgres-test` (created by the runner when missing), never the API's `keres_test`: both schemas own `characters`/`stories` tables and would break each other's drops. |
| `bun run check` | Formatting and static checks for the whole repository (Biome). |

On a small machine run one workspace at a time and keep the worker count low (`--maxWorkers=2`; for Vitest in `packages/shared`, `NODE_OPTIONS=--max-old-space-size=512`).

Two things that look like failures on such a machine and are not tests failing:

- A client suite reported as "failed to run" with `A jest worker process ... SIGTERM` while every test passes. With `--workerIdleMemoryLimit` Jest restarts a worker that went over the limit, and it can do so while the next file is already running on it; a different file is hit each time and the file passes alone. CI does not set the limit. A suite whose own heap passes the `--max-old-space-size` cap does die for real, with `heap out of memory` in the log: build big inputs smaller (see the byte-cap tests in `publishCompile.test.ts`, which lower the shared cap instead of creating a 100 MB string).
- One `An update to VirtualizedList inside a test was not wrapped in act(...)` per run, in a different list screen each time. It is the list's batching timer firing after the test's last `act`, under load; it does not reproduce running the file alone.

The API's combined figure covers its unit, Postgres-integration and SQLite-integration suites: they run as concurrent Vitest processes (one per project, each under its own floor), and the wrapper merges their reports into the one `coverage/` report the combined `api` floor - and `coverage-check.ts api`'s scoped floors - read.

## End-to-end

`apps/e2e` is the one place that opens the built client in a browser. It exists for what Jest cannot see by construction, because Jest runs on `better-sqlite3` with the native modules mocked: the bundle under the deploy path, the cross-origin isolation the web SQLite needs, the migrations on the WASM database and persistence across a reload. Each of those has broken a release. Three journeys today: a first visit (welcome, a first story, a reload that keeps it) and an example story taken through its map (a Skia canvas whose pixels are read, not just found), a Markdown manuscript, a JSON backup and the import of that same file; and, against a server, two devices of one account converging on each other's edits. It is not where behaviour is tested: a rule that a screen follows belongs in a Jest test, and this folder stays a short list of journeys a person makes.

- The build is not made by the tests: they serve `apps/client/dist-pages` through `apps/e2e/static-server.ts`, which sends **no** COOP/COEP headers, as Pages does, so a failure of the service worker (`public/coi-sw.js`) is not hidden by the server.
- The moves every journey repeats (the welcome, dismissing a tour, installing the example) live in `apps/e2e/tests/support/app.ts`; the ones of a person with an account (sign-up, signing in on a second device, sending a story to the server, adding a character) in `apps/e2e/tests/support/online.ts`.
- Two Playwright projects: `pages` (the serverless build, static) and `online` (the hosted build, served by the API). The API starts on a **fresh database** on every run, because registration is limited to ten per address per hour; never point it at a real one. Two devices are two browser contexts: they share the server and nothing else.
- A stacked screen keeps its own copy of a text in the page, hidden: assert on `shown(page, text)` (the visible one), not on `getByText(text).first()`, which can be the hidden copy.
- Select by `data-testid` (the client's `testID`) or by role and visible English text; the browser is started in `en-US`.
- A first visit shows a tour over the first screen: dismiss it (`guide-skip`) before acting. Reading the terms and the privacy notice takes about twelve seconds each: wait for the accept button to enable, do not sleep.
- **Building the client for this is heavy** (Metro starts several workers; one local build reached 5 GB). Reuse a `dist-pages` that is already built when the UI has not changed.

## Static checks

| Command | What it catches |
| --- | --- |
| `bun run typecheck` | Type errors in every package and in the repository's own scripts. |
| `bun run lint` | The linter of each package (ESLint for the client and the admin panel, Biome elsewhere). |
| `bun run check` | Formatting for the whole repository, and the Biome rules where they are enabled. |
| `bun run deps:audit` | A workspace with its own copy of `zod`, `drizzle-orm`, `elysia`, `typescript` or `react` in `bun.lock`. Two copies make the compiler instantiate every shared type twice; the API's typecheck ran out of its heap over exactly that. Runs in CI next to `knip`. |
| `bun run docs:audit` | A path in backticks or a relative link in `README.md`, `CONTRIBUTING.md`, `docs/` (history in `docs/legacy/` and `docs/extras/` aside) and the workspaces' READMEs that points at a file or folder that no longer exists. Run in CI next to `knip`. |
| `bun run knip` | Unused files, exports and types; dependencies that are used but not declared (or declared and not used); binaries nobody declared. Configured in `knip.json` and run in CI. |

Read a `knip` finding as a question, not an order. It does not see code that is loaded by name or by path, so check with `grep` before deleting anything. The exceptions in `knip.json` are the cases it cannot see, each with its reason:

- `apps/client/test/helpers/detailTabsMock.tsx` is loaded by `require()` inside `jest.mock` factories of four screen tests.
- `ignoreUnresolved: test/charonFuzz/server.ts` is a path `scripts/charon-fuzz-api.ts` hands to `bun` with `apps/api` as the working directory.
- `expo-updates` is inferred by the Expo plugin; the app does not use over-the-air updates and does not declare it.
- `rules.duplicates` is off: a module that exports the same thing by name and as default (the electron-builder hook does) is a style choice, not a defect.
- Entry points are listed per workspace (scripts called by workflows, test setup, generated registries); a new one that nothing imports goes there.

## What to test first: the ranking

A module is ranked by three questions, not by how much code it is:

1. **Blast radius** - if this is wrong, does the writer lose data, or does a pixel move?
2. **Silence** - does the failure announce itself? A crash on a form screen is reported in a minute. A field silently dropped from an export is found months later, when the backup is needed. Silent failures rank above loud ones at the same blast radius.
3. **Reachability by other means** - is it already guarded by types, an architecture test or the server refusing the request? Code with a second line of defence ranks lower.

| Rank | Kind of code | Why |
| --- | --- | --- |
| 0 | Charon sync engine, conflict resolution, sync handlers (both sides) | The only code that can destroy work the user already saved, on a machine they are not looking at. |
| 1 | Export/import, story-management services | They write the writer's data, and a dropped field is a valid payload. |
| 2 | Permissions, tier limits, auth, token vault, media transfer | Wrong answers are silent too, but the server is a second line of defence for most. |
| 3 | Hooks, stores, navigation | Screen logic without the screen; cheap to test with `renderHook`. |
| 4 | Components that write | A form that saves the wrong value is a rank-1 failure in a rank-5 costume. |
| 5 | Components and screens that display | Loud failures, expensive tests, high churn against UI changes. |
| 6 | Bootstrap, entry points, config | Fails instantly and visibly on every run. |

## The ratchet

Coverage floors cannot fall back:

- Floors live in `scripts/coverage-thresholds.json`, read by every Vitest config, the Jest config and `scripts/test-report.ts`.
- Each floor keeps a 3-point margin under the measured value.
- `bun run coverage:update` recomputes the floors and **only raises them**.
- Lowering one requires `bun run coverage:update -- --rebaseline` and a sentence in the commit message saying whether a test was not written or covered code was removed.
- A change is not done because tests were written; it is done because the floor cannot fall back.

### Scoped floors

One global floor per workspace cannot say "sync is held to a higher standard", so `scripts/coverage-check.ts` also enforces floors for named scopes after the ordinary reports are generated (`coverage-check.ts client`, `coverage-check.ts api`). In lines, today:

| Scope | Floor |
| --- | ---: |
| Client (whole) | 90.3% |
| Client sync core | 95.7% |
| Client sync handlers | 97% |
| Client story services | 94.4% |
| API | 91.2% |
| Sync package (`@keres/charon`) | 97% |
| Sync Drizzle adapters (each) | 95% |
| API sync core | 97% |
| API sync handlers | 96.2% |
| API export/import | 97% |
| Shared | 93.2% |
| Admin | 96.8% |
| Payments | 91.4% |
| Verification | 90.7% |
| Desktop | 97% |
| Site | 96.4% |

`apps/verification` is inside the ratchet like the other workspaces (`scripts/coverage-thresholds.json`).

The file is the source of truth; this table is a snapshot of 2026-10-20.

## Permanently excluded - and why

100% is the north star; these are the things it will never include. Each exclusion is a decision to be re-argued, not a fact.

| Excluded | Reason |
| --- | --- |
| `apps/client/src/db/migrations/**` and other generated registries | Generated by `apps/client/scripts/generate-indexes.ts`; `test/db/` already asserts the migrations apply and produce the expected tables. |
| Example-story, help and story-device content | Static data and prose. The example-story test validates structure, ids and referential integrity; line coverage of a data file means nothing. |
| `**/locales/*.json` | Audited by `scripts/verify-translations.ts` (`bun run locales:audit`), which is the right tool. |
| Entry points (`main.tsx`, `launcher.ts`, `server.ts`, `boot.ts`) | One statement calling one function; failure is immediate and total on every run. |
| Style-only modules (`commonStyles.ts`, `*Styles.ts`) | Assertion targets are pixel values with no behaviour. A style contract that has already regressed earns a test by having failed. |
| Drizzle relation callbacks in `db/schema/**` | Declarative wiring executed lazily; a wrong relation fails loudly on the first query, and the integration suite issues those queries. |

Everything else uncovered is debt, not an exclusion.

## Conventions for new tests

Reuse the infrastructure that exists rather than inventing.

- **Test names in English**, like the rest of the repository. A test mirrors its source: `src/hooks/story/useStoryArcs.ts` is tested by `test/hooks/story/useStoryArcs.test.ts`. API tests that need a database end in `.integration.test.ts`.
- **Client, anything touching the database:** `apps/client/test/helpers/testDb.ts` - a real `better-sqlite3` instance running the production migrations. Never mock the database.
- **Client, module mocks:** `__esModule: true` and a self-sufficient factory that reads nothing from the file's scope. `jest.mock` is hoisted above `const` declarations, so a factory that references an outer variable captures `undefined`. See `apps/client/test/services/media/MediaSyncService.test.ts`.
- **Client, hooks:** `renderHook` from React Native Testing Library returns a **Promise** - `await` it, or `result` is `undefined` and every assertion fails with the same misleading message. The same goes for `render`.
- **Client, console output of an intentional failure path:** wrap the test in `withSilencedConsole` (`apps/client/test/helpers/silenceConsole.ts`) instead of letting it clutter the run.
- **Client, HTTP:** assign `axios.defaults.adapter`; no module mock and no seam in the service.
- **API, anything touching the database:** the integration helpers and the disposable Postgres. Unit tests that mock the ORM prove nothing about a query.
- **API, Bun-only APIs in Node:** `apps/api/test/helpers/bunShim.ts`.
- **Sync:** a new synchronizable type must be modelled in the convergence fuzz (`apps/client/test/helpers/charonFuzz*.ts`); a test fails when one is not.
- **Architecture rules:** suites in `test/architecture/` enforce layering, import boundaries, import style, the 600-line file ceiling and entity completeness. The admin panel and the landing site have their own `test/architecture/layering.test.ts`: each folder of `src/` is a layer and imports only the layers below it in the list at the top of the test, one admin page does not import another, and the network is touched only in an `api` folder. A new violation is a test failure, not a review comment - extend those suites rather than writing a new guard.
