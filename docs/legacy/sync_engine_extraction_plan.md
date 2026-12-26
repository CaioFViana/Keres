# Extracting the Sync Engine into a standalone library (`Keres Charon`)

**Status:** complete — phases 0–8 implemented (see the phase notes in §12).
**Scope:** turn the sync engine currently split across `apps/client` and `apps/api` into an
independent, publishable TypeScript library family (`@keres/charon` + per-dialect Drizzle adapters)
that any project can adopt for offline-first synchronization, with a database-agnostic core, an
entity registry that owns per-entity behaviour (including compaction), and a database swap that is
one composition file plus one entities folder.
**Companion documents:** [`charon-failure-modes.md`](../structure/charon-failure-modes.md) (behaviour
that must not regress), [`conflict_resolution_client_strategy.md`](../structure/conflict_resolution_client_strategy.md)
(current protocol), [`testing.md`](../structure/testing.md) (coverage floors), [`adding_an_entity.md`](../procedures/adding_an_entity.md)
(what a synced entity touches), [`file_structure.md`](../structure/file_structure.md) (naming and
placement rules).

---

## 1. What existed before the extraction (snapshot)

> Historical snapshot, recorded before the extraction began; sizes and homes below describe the
> pre-extraction state, not the current one. The engine now lives in `packages/charon*`.

The synchronization engine was not one module. It was a protocol split across six homes:

| Home | Size | What it owns |
| --- | --- | --- |
| `packages/shared/schemas/sync/SyncSchemas.ts` | 274 lines | The wire contract: operation union, conflict reasons, push/pull result shapes, batch ceilings. |
| `apps/client/src/services/sync/` | 5,915 lines / 29 files | Orchestrator, scheduler, push, pull, apply, conflict service, media, notifier, story transfer. |
| `apps/client/src/services/entity-sync-handlers/` | 1,145 lines / 43 files | Per-entity adapters that write pulled operations into local SQLite. |
| `apps/api/src/services/sync/` | 2,167 lines / 18 files | Push/pull coordinators, operation log, idempotency, compaction, favourite repair, realtime. |
| `apps/api/src/services/entity-sync-handlers/` | 5,575 lines / 48 files | `BaseSyncEntityHandler` (generic OCC/tombstone/natural-key contract) plus per-entity rules. |
| Drizzle schemas (`apps/*/src/db`) | — | `operation_logs`, `sync_conflicts`, `stories.lastOperationVersion`, entity tables. |

The protocol itself is already close to generic. `StoryUpdate` is an envelope with `entity`, `id`,
`type`, `version` (OCC base / post-version), `operationVersion`, `clientOperationId`, `operationId`,
`data`, `changes`, `operationTime`, `originatingUser`. Nothing in that shape mentions Keres except
the word "Story" and the set of entity names. The mechanisms — OCC equality, per-field conflict
classification, tombstones, dual cursors, idempotency, history compaction — are standard
offline-first machinery.

The generic parts are entangled with Keres in five ways:

1. **Persistence** is called directly through Drizzle (`db.query.*`, `eq`, `sql`, `CompatibleDb`)
   rather than through a port.
2. **Policy** (story roles, reader comments, tier limits, favourites visibility) lives inside the
   push/pull services.
3. **Entity semantics** (immutable fields, natural keys, fixed fields, sanitize rules, compaction
   tiers) are scattered across shared schemas, the API base handler, the client handler map and
   hardcoded lists such as `HEAVY_ENTITY_TYPES`.
4. **Wire vocabulary** (`StoryUpdate`, `storyId`, `Story`) is baked into the shared package.
5. **Composition** is Keres-specific: `appSyncEngine.ts` and `SyncService.ts` wire the engine to
   Keres stores, Axios, Expo timers and Elysia.

The extraction is therefore mostly about **separating mechanism from policy, giving entities a
single registration point, and pushing dialect differences into one adapter per database**, not
rewriting the algorithm.

### 1.1 Not every table is a sync entity

A sync engine only owns the rows that travel through push/pull. The repository already has four
different kinds of tables, and the extraction must keep them apart:

| Kind | Examples | Owned by | In the registry? |
| --- | --- | --- | --- |
| **Synced entities** | `Story`, `Chapter`, `Scene`, `Favorite`, `Comment`, relations, parts | The engine (apply/push/pull) | Yes — one definition each |
| **Engine tables** | server `operation_logs`; client `operation_logs`, `sync_conflicts`, sync checkpoints | The adapters | No — they are the engine's own storage |
| **Host-only tables** | `users`, `story_permissions`, `story_invitations`, `story_publications`, `servers`, `friendships`, `packs`, `server_payments`, `client_settings`, `editor_drafts` | The application, through its own routes/services | No — they never become operations |
| **Side-channel data on a pull** | the caller's `role`, the `publicFavorites` snapshot, `favoritesFingerprint`, `serverMaxOperationVersion` | The host's pull endpoint, mapped by the codec | No — extras, not operations |

Keres already models this distinction with `syncable: false` on `UserEntityHandler` and
`OperationLogEntityHandler`; `getStorySyncEntityTypes()` filters on it. Story **role** is the
clearest example of the fourth kind: it is not an entity, it is a column on the local `stories` row
(`myRole`) fed from the pull response's `role`, while `story_permissions` itself never travels as an
operation — the server reads it to authorize a push and to compute that `role`. The same is true of
the scope list itself: `getStoriesWithLastOperationVersionForUser` (`pullpreviews`) returns which
stories to sync, their last known version and the caller's role — host data that seeds the client,
not operations. It must keep working exactly like that after the move, so the library cannot assume
"every table is an entity" or "every piece of state a client needs is an operation".

---

## 2. Goals and non-goals

### Goals

- A standalone library family, **Keres Charon**, usable by any TypeScript project that needs
  offline-first synchronization.
- A database-agnostic core: SQLite, Postgres, MariaDB/MySQL or an in-memory store, through a narrow
  port. Drizzle continues to define and migrate tables in the host.
- Few or zero runtime dependencies in the core. Optional peers only in opt-in adapters.
- **Database swap at low complexity:** change one composition file (`chooseDB.ts`) and the
  per-dialect `entities/` folder; the engine, registry and handlers do not change.
- **No cross-dialect downloads:** a project using Postgres never installs the MariaDB driver, and
  vice versa.
- An **entity registry**: the host registers each synchronizable entity once, with its methods
  (store, schema, policy, conflict strategy, compaction rule); the engine consumes the registry for
  push, pull, apply and compaction.
- Compaction owned by the engine, configured per entity through the registry and the environment.
- A **default wire + default codec**, so a greenfield adopter writes no codec at all; a host with
  an existing API writes only a small, pure mapping when it needs one.
- Behaviour preserved: the existing protocol, conflict model, failure-mode coverage and
  convergence fuzz must survive.
- A migration that is always green: no big-bang move, no flag day.

### Non-goals

- Replacing Drizzle, or generating host migrations.
- A generic query builder / ORM.
- A single universal Drizzle adapter (see §14.1: the port is the unification point, not Drizzle).
- Moving Keres domain policy (stories, arcs, tiers, favourites, media) into the library.
- A CRDT rewrite. The engine stays state-based with OCC and per-field conflict review.
- Building a hosted sync service. The library ships the protocol and engines; the transport and
  storage remain the host's.

---

## 3. Frozen decisions

1. **Placement: `packages/charon`, package name `@keres/charon`, product name "Keres Charon".**
   A library with two consumers (client and API) belongs in `packages/`, like `@keres/shared`.
   `apps/` is for deployables.

2. **Keres Charon is an independent, publishable library family.**
   It is not merely an in-repo helper. It must be consumable outside the monorepo, so it must have
   no imports from `apps/*` or `@keres/shared`, no Keres vocabulary in its public API, and a
   publishable build artifact. It shipped source-consumed like `@keres/shared` during incubation
   and is now a built `dist` package with optional peers (`publishConfig`, no `private` field). §4 covers
   the mechanics and the repository changes this requires.

3. **License stays MPL-2.0**, matching the repository. The library is published under the same
   license; no relicensing is planned.

4. **Package name stays `@keres/charon`.** The npm scope may or may not be registered today; the
   plan uses `@keres/charon` and the `@keres/charon-drizzle-*` adapter names. If the scope cannot be
   claimed at publication time, publishing under another scope or as `keres-sync` is a manifest
   change only, not a symbol change.

5. **Zero runtime dependencies in the core.**
   `protocol/`, `core/`, `registry/`, `client/`, `server/` and `ports/` import nothing outside the
   package except TypeScript types. `zod` is an optional peer of the opt-in zod codec helper;
   `drizzle-orm` is a peer of the adapter packages, never of the core.

6. **The database abstraction is a narrow port, not a query builder.**
   The library never builds SQL and never introspects a table. The host implements
   `EntityStore`, `OperationLogPort` and `TransactionPort` through an adapter package. Drizzle
   remains the owner of table definitions and migrations.

7. **One adapter package per dialect, behind the same port.**
   `@keres/charon-drizzle-sqlite`, `@keres/charon-drizzle-postgres` and
   `@keres/charon-drizzle-mysql` (MySQL/MariaDB). Each is a separate package with its own
   `drizzle-orm` peer. None depends on a database driver; the host passes an existing Drizzle
   instance. A project installs only the adapter it uses, so it never downloads another dialect's
   code or driver. The port is what unifies the dialects; Drizzle is not forced to be universal.

8. **The swap is `chooseDB.ts` + `entities/`.**
   The host keeps one folder per dialect (`postgres/entities`, `sqlite/entities`, `maria/entities`)
   and one composition file that imports the chosen adapter and the chosen folder. The rest of the
   sync code imports only the resulting adapter. This is the acceptance criterion for database
   portability (§14.3).

9. **Mechanism moves; policy stays.**
   OCC, conflict classification, batching, cursors, idempotency, compaction and the push/pull/apply
   state machines become the library. Story roles, tier limits, favourite visibility,
   reader-comment rules, media reconciliation, board/sketch clones and route-path decisions remain
   in Keres as registry entries, ports and adapters.

10. **One core package, three public entry points.**
    `@keres/charon` (core + protocol + registry), `@keres/charon/client`, `@keres/charon/server`,
    `@keres/charon/testing`. The adapter family is separate packages (§6).

11. **A canonical wire and a default codec ship with the library.**
    Greenfield adopters use `defaultJsonWireCodec` and write no codec. Hosts with an existing wire
    (Keres v1) write a small, pure `WireCodecPort` mapping. The engine never depends on either
    (§9).

12. **Entities are registered once, with their methods.**
    `createEntityRegistry([...definitions])` is the single composition point. It replaces
    `ENTITY_TABLES`, `API_ENTITY_TABLES`, `registerClientSyncHandlers`,
    `assertStorySyncHandlerCoverage`, the per-entity policy scattered in `BaseSyncEntityHandler`, and
    the hardcoded compaction lists.

13. **Compaction is the engine's responsibility.**
    The planner *and* the execution loop live in `@keres/charon/server`, driven by each entity's
    registered `compaction` rule and by `CompactionOptions` loaded from environment/settings. The
    host configures numbers and the trigger; it does not implement compaction.

14. **`@keres/shared` may depend on `@keres/charon` (types only).**
    Keres Charon is the sync nucleus; the shared package can re-export and extend its generic
    protocol types. The dependency is one-way: `@keres/charon` never imports `@keres/shared`.

15. **The library owns no migrations and no tables.**
    It publishes the required table shapes (columns and invariants) and reference DDL. Hosts keep
    their Drizzle schemas and migration folders per dialect.

16. **The extraction is a strangler migration.**
    Each phase leaves the repository green (`bun run test:report`, `typecheck`, `lint`, `knip`) and
    preserves the coverage floors and the convergence fuzz. No big-bang move.

17. **No Keres vocabulary in the public API.**
    `entity`, `id`, `scopeId`, `payload`, `version`, `cursor` — not `story`, `Story`, `Chapter`.
    The package can be adopted by another project without a symbol change.

18. **Only registered entities are synchronized; not every table is an entity.**
    The registry is the complete list of synced entities. Engine tables (operation log, conflicts,
    checkpoints) are adapter-owned, and host-only tables (`users`, `story_permissions`,
    `story_invitations`, `story_publications`, …) never become operations. Keres maps its
    `syncable: false` handlers to "not registered"; `assertComplete` is fed
    `getStorySyncEntityTypes()`, never `Object.values(OperationLogEntityType)`. See §1.1.

19. **Side-channel data travels as typed extras, never as fake entities.**
    A pull may carry host data that is not an operation: Keres sends the caller's `role`, the
    `publicFavorites` snapshot and its `favoritesFingerprint`; the request echoes
    `lastPublicFavoriteVersion` and the client's favourites fingerprint. The engine types these as
    opaque `extras`, the codec maps them, and a host hook applies them (for Keres: persist `myRole`
    on the story row, import the favourites snapshot). The engine never interprets them.

20. **Local-only columns are declared and never overwritten by a payload.**
    Some columns exist only on one side: `myRole`, `lastServerSyncedLog`, `lastPublicFavoriteLog`,
    `favoriteBehavior`; Gallery's `localPath`, `uploadState`, `downloadState`, `thumbnailPath`. The
    entity definition declares them (`protectedFields`), the engine merges them with the protocol's
    immutable fields, and the default apply path drops them from incoming `data`/`changes` — today's
    `PROTECTED_FIELDS`/`PROTECTED_BY_ENTITY` behaviour, made explicit and shared.

21. **The host declares tables and drivers; the library only type-imports dialect types.**
    Tables (with `jsonb`, native enums, indexes, generated columns) and the connection live in the
    host and in its `chooseDB.ts`. Adapter packages import runtime query operators from
    `drizzle-orm` root and dialect types with `import type` only; they never declare a table, create
    a connection or ship a driver. A shared schema kit (`apps/api/src/db/schema/columns.ts`) stays
    a host choice, not a library one. See §14.1.

**Resolved in the final review (2026-12-09):**

- The MySQL/MariaDB adapter is **`@keres/charon-drizzle-mysql`**, documented as "MySQL/MariaDB".
- **Entity codegen is deferred.** The three `entities/` folders start hand-written; a generator from
  a logical model can be added later, but it is not part of this effort and not a blocker.
- The core and the three adapter packages **release in lockstep** for the first release, so each
  adapter pins the matching `@keres/charon` version.
- **Compaction keeps today's behaviour:** trigger `after-push` with a one-hour throttle. The host
  may override both through settings, but the default is unchanged.

---

## 4. Independence and distribution: can the repository support it?

**Yes.** The repository already has the primitives:

- Root `package.json` declares `workspaces: ["apps/*", "packages/*"]`, so every `packages/charon*`
  package is installed, linked and resolved with no root change.
- `@keres/shared` proves the "workspace package consumed as TypeScript source" model works for
  Bun, Jest (client), Vitest (API) and Metro (React Native): its `main` is `index.ts`, and the
  apps import `@keres/shared` directly.
- The move tooling (`scripts/move-files.ts`) and the architecture tests can rewrite imports and
  enforce the dependency rule.

What is **not** automatic is registration in the repository's hardcoded lists. Adding the sync
family requires these edits (all in phase 1):

| File | Change | Why |
| --- | --- | --- |
| `scripts/lib/packages.ts` | Add `sync`, `charon-drizzle-sqlite`, `charon-drizzle-postgres`, `charon-drizzle-mysql` before `client` and `api`. | `PACKAGES` is a hardcoded, dependency-ordered list used by `run-all`, `release-check` and `test-report`. |
| `knip.json` | Add a workspace entry for each sync package with its entry points and project globs. | Knip's workspaces are explicit. |
| `scripts/test-report.ts` | Add the sync projects and ratchet entries. | The report's project list is hardcoded. |
| `scripts/coverage-thresholds.json` | Add `sync`, `syncClient`, `syncServer`, `syncSqlite`, `syncPostgres`, `syncMysql` entries. | Coverage floors are the single source of truth per workspace. |
| `.github/workflows/ci.yml` | Add the sync packages to the `verify` matrix. | CI runs `typecheck`, `lint` and `test:coverage` per package via `--only <name>`. |
| `.github/workflows/release.yml` / `dev-build.yml` | Add the sync packages to `verify-package`. | Releases verify each package the same way. |
| `packages/charon*/vitest.config.ts` | Coverage include/exclude per package. | Each package has its own test runner. |
| `packages/charon*/package.json` | `typecheck`, `lint`, `test`, `test:coverage`, `build` scripts. | `release-check` expects them on every package. |

`scripts/verify-single-versions.ts` discovers workspaces automatically and only inspects `zod`,
`drizzle-orm`, `elysia`, `typescript` and `react`. The adapter packages declare `drizzle-orm` as a
**peer**, not a dependency, so they do not create a private copy; confirm the lockfile after the
first install.

### 4.1 Workspace mode vs distribution mode

`@keres/shared` is `private: true` and consumed as source. Keres Charon needs that same zero-friction
development loop **and** a published artifact. The plan uses one manifest with two modes:

- **Workspace mode (now):** `main: "index.ts"`, `types: "index.ts"`, `exports` pointing at source
  subpaths. Bun, Jest, Vitest and Metro resolve it exactly like `@keres/shared`. No build step, no
  stale `dist`, no extra aliases.
- **Distribution mode (first release):** `bun run build` emits `dist/` (ESM + `.d.ts`) with `tsc`
  (zero bundler dependency), and `files`/`publishConfig` point the published manifest at `dist`.
  `npm pack --dry-run` is the release smoke test.

`publishConfig` can override `main`, `types` and `exports` for npm and pnpm, but support for
overriding `exports` varies across package managers. Phase 8 validates this with `npm pack`. If it
proves unreliable, the release script writes the published `package.json` from a template; the
source manifest stays untouched.

```json
{
  "name": "@keres/charon",
  "version": "0.1.0",
  "description": "Offline-first synchronization engine: OCC, operation log, conflict review, cursors and compaction.",
  "license": "MPL-2.0",
  "private": true,
  "main": "index.ts",
  "types": "index.ts",
  "sideEffects": false,
  "exports": {
    ".": "./index.ts",
    "./client": "./client/index.ts",
    "./server": "./server/index.ts",
    "./testing": "./testing/index.ts",
    "./codec/zod": "./codec/zod/index.ts"
  },
  "files": ["dist", "README.md", "LICENSE"],
  "publishConfig": {
    "access": "public",
    "main": "./dist/index.js",
    "types": "./dist/index.d.ts",
    "exports": {
      ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" },
      "./client": { "types": "./dist/client/index.d.ts", "import": "./dist/client/index.js" },
      "./server": { "types": "./dist/server/index.d.ts", "import": "./dist/server/index.js" },
      "./testing": { "types": "./dist/testing/index.d.ts", "import": "./dist/testing/index.js" },
      "./codec/zod": { "types": "./dist/codec/zod/index.d.ts", "import": "./dist/codec/zod/index.js" }
    }
  },
  "dependencies": {},
  "peerDependencies": {
    "zod": ">=4 <5"
  },
  "peerDependenciesMeta": {
    "zod": { "optional": true }
  },
  "scripts": {
    "build": "tsc -p tsconfig.build.json",
    "typecheck": "tsc --noEmit -p tsconfig.json",
    "lint": "biome lint --error-on-warnings .",
    "test": "vitest run",
    "test:coverage": "vitest run --coverage"
  }
}
```

Adapter manifest shape:

```json
{
  "name": "@keres/charon-drizzle-postgres",
  "version": "0.1.0",
  "license": "MPL-2.0",
  "main": "index.ts",
  "types": "index.ts",
  "exports": { ".": "./index.ts" },
  "dependencies": {},
  "peerDependencies": {
    "@keres/charon": "0.1.0",
    "drizzle-orm": ">=0.44 <2"
  }
}
```

The adapter pins the exact core version because the family releases in lockstep (`workspace:*`
during development, the matching version at publish time).

No `pg`, `mysql2` or `@libsql/client` in any adapter manifest: the host creates the Drizzle
instance and passes it in. Installing the Postgres adapter cannot pull MariaDB code, and installing
the MariaDB adapter cannot pull `pg`.

### 4.2 Runtime-agnostic rules

- **No `node:` imports** in `protocol/`, `core/`, `registry/`, `ports/`, `client/`, `server/`.
  Optional adapters may use them; the core may not.
- **No `process.env`** in the core. Configuration is passed to the factories. Adapters and hosts
  may read env.
- **No framework types** (React, Expo, Elysia, Drizzle, Zod) in the core. Hosts adapt.
- **Web-standard APIs only** where a runtime capability is needed: `AbortSignal`, `fetch` in the
  optional HTTP adapter, `TextEncoder`/`Uint8Array` if needed. Timers, clocks and IDs are ports.
- **ESM-first**, `sideEffects: false`, subpath exports so a host imports only what it uses.
- **Semver** for the library, and a **separate protocol version** (`SYNC_PROTOCOL_VERSION`) for the
  wire, as the repository already does for story format.

### 4.3 What an external adopter sees

A new project adopts Keres Charon by:

1. Creating its operation-log, conflict and checkpoint tables (reference DDL).
2. Installing one adapter package (`@keres/charon-drizzle-postgres`, `-sqlite` or `-mysql`).
3. Implementing the adapter bindings in a `chooseDB.ts`-style composition file, or using the
   optional Drizzle helpers.
4. Registering its entities with `createEntityRegistry`.
5. Using `defaultJsonWireCodec` + the optional HTTP transport, or writing a small codec.
6. Calling `createClientSyncEngine` and/or `createServerSyncService`.

The in-memory adapter and a `packages/charon/examples/todo` example are the acceptance test: the
example must fit in roughly 150 lines of host code, and a greenfield adopter must not write a
codec.

---

## 5. Target architecture (hexagonal / ports & adapters)

```
┌─────────────────────────────────────────────────────────────────────┐
│ Host composition roots                                              │
│  apps/client/src/services/sync/appSyncEngine.ts                     │
│  apps/api/src/services/sync/SyncService.ts                          │
│  apps/api/src/db/chooseDB.ts  ← the only dialect-aware file          │
│  (register entities, wire Keres policy + chosen adapter)            │
└───────────────┬─────────────────────────────────────────────────────┘
                │ depends on
┌───────────────▼─────────────────────────────────────────────────────┐
│ @keres/charon                                                        │
│                                                                     │
│  protocol/   pure wire types, conflict reasons, result shapes,      │
│              batch ceilings, cursor types                           │
│  core/       pure domain: OCC rules, conflict classification,       │
│              field contest/merge, compaction planner, backoff math, │
│              operation log invariants, ordering                     │
│  registry/   EntityDefinition, createEntityRegistry, coverage guard │
│  ports/      interfaces the engine needs (driven side)              │
│  client/     application use cases: Engine, Scheduler, Push, Pull,  │
│              Apply, ConflictCoordinator, Checkpoints                │
│  server/     application use cases: PushService, PullService,       │
│              OperationLogService, Idempotency, HistoryCompaction   │
│  codec/      default JSON codec, codec helpers, zod helper          │
│  testing/    fakes, device simulator, convergence + contract suites │
│                                                                     │
│  Dependency rule: core ← registry ← client/server ← ports.          │
│  No imports from apps/*, @keres/shared, drizzle, zod, http, fs.     │
└───────────────┬─────────────────────────────────────────────────────┘
                │ implemented by
┌───────────────▼─────────────────────────────────────────────────────┐
│ Adapter packages (one per dialect, same port)                       │
│  @keres/charon-drizzle-sqlite     expo-sqlite / libsql / better-sqlite │
│  @keres/charon-drizzle-postgres   node-postgres / postgres-js         │
│  @keres/charon-drizzle-mysql      MySQL / MariaDB                     │
│                                                                     │
│  Each package: peer drizzle-orm, peer @keres/charon, no DB driver.     │
└───────────────┬─────────────────────────────────────────────────────┘
                │ used by
┌───────────────▼─────────────────────────────────────────────────────┐
│ Host data folders                                                   │
│  apps/api/src/db/postgres/entities + client + migrations            │
│  apps/api/src/db/sqlite/entities   + client + migrations            │
│  apps/api/src/db/maria/entities    + client + migrations            │
│  apps/api/src/db/chooseDB.ts       ← swap = edit this file          │
└─────────────────────────────────────────────────────────────────────┘
```

The dependency rule is the architectural test: **nothing under `packages/charon` may import an app,
the shared package, a database driver or a framework.** `core/` additionally may not import
`client/`, `server/`, `ports/` or `registry/`.

---

## 6. Package layout

```
packages/
├── sync/                               # @keres/charon — core, zero runtime deps
│   ├── package.json
│   ├── tsconfig.json / tsconfig.build.json
│   ├── vitest.config.ts
│   ├── index.ts
│   ├── protocol/
│   ├── core/
│   ├── registry/
│   ├── ports/
│   ├── client/
│   ├── server/
│   ├── codec/
│   │   ├── defaultJsonWireCodec.ts
│   │   ├── defineWireCodec.ts
│   │   └── zod/
│   ├── testing/
│   └── examples/todo/
├── charon-drizzle-sqlite/                # @keres/charon-drizzle-sqlite
├── charon-drizzle-postgres/              # @keres/charon-drizzle-postgres
└── charon-drizzle-mysql/                 # @keres/charon-drizzle-mysql (MySQL/MariaDB)
```

Core layout:

```
packages/charon/
├── protocol/
│   ├── SyncOperation.ts        # create/update/delete envelope, generics
│   ├── SyncResults.ts          # push result, applied op, conflict, pull page
│   ├── SyncConflictReason.ts   # core reasons + host extension point
│   ├── SyncCursors.ts          # opaque cursor types and validation
│   └── limits.ts               # batch ceilings, defaults
├── core/
│   ├── occ.ts
│   ├── conflict.ts
│   ├── compaction.ts           # pure squash planner (no DB)
│   ├── backoff.ts
│   ├── operationLogRules.ts
│   ├── ordering.ts
│   └── errors.ts
├── registry/
│   ├── EntityDefinition.ts
│   ├── EntityRegistry.ts
│   └── compactionRules.ts
├── ports/
│   ├── EntityStore.ts
│   ├── OperationLogPort.ts
│   ├── ServerOperationLogPort.ts
│   ├── TransactionPort.ts
│   ├── PolicyPort.ts
│   ├── TransportPort.ts
│   ├── ClockPort.ts / IdPort.ts / TimerPort.ts
│   ├── EventPort.ts / LoggerPort.ts / NotifierPort.ts
│   ├── CheckpointPort.ts
│   ├── WireCodecPort.ts
│   └── MediaPort.ts
├── client/
│   ├── ClientSyncEngine.ts
│   ├── Scheduler.ts
│   ├── Push.ts / Pull.ts / Apply.ts
│   ├── ConflictCoordinator.ts
│   ├── Checkpoints.ts
│   └── createClientSyncEngine.ts
├── server/
│   ├── ServerSyncService.ts
│   ├── PushService.ts / PullService.ts
│   ├── OperationLogService.ts / Idempotency.ts
│   ├── HistoryCompaction.ts
│   ├── EntityHandler.ts
│   └── createServerSyncService.ts
└── codec/
    ├── defaultJsonWireCodec.ts
    ├── defineWireCodec.ts
    ├── contractTests.ts
    └── zod/
```

Adapter package layout (identical shape for each dialect):

```
packages/charon-drizzle-postgres/
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── index.ts
├── createPostgresSyncAdapter.ts
├── entityStore.ts
├── operationLog.ts
├── serverOperationLog.ts
├── checkpoints.ts
└── test/
    └── contract.test.ts        # runs the shared conformance suite
```

---

## 7. The entity registry

This is the centre of the design and the answer to "register the entities with their methods on the
way in".

Today the same entity is described in several places: the client table map, the API table map, the
client handler map, the API handler subclass, the compaction tier list, and special cases such as
`Favorite` author partitioning. The registry makes the entity the unit of composition:

```ts
type EntityName = string;
type ScopeId = string;
type Row = Record<string, unknown>;

interface SyncEntityDefinition<TRow extends Row = Row> {
  readonly name: EntityName;

  /** Persistence methods for this entity, supplied by the chosen dialect adapter. */
  readonly store: EntityStore<TRow>;

  /** Validation, immutable fields, natural key, fixed fields, log payload. */
  readonly schema: EntitySchemaMethods;

  /** Entity-specific authorization and mutation rules. */
  readonly policy?: EntityPolicyMethods;

  /** How this entity's history compacts. Absent = library default. */
  readonly compaction?: CompactionRule;

  /** Optional conflict strategy for entities that need a richer merge than field compare. */
  readonly conflict?: ConflictStrategy;

  /** Which plan ceiling a create/restore counts against, if the host enforces one. */
  readonly limits?: { scope: 'scope' | 'entity' | 'comment' | 'none' };

  /**
   * Local-only columns the engine must never overwrite from a payload
   * (`myRole`, `lastServerSyncedLog`, Gallery transfer state...). Merged with the
   * protocol's immutable fields by the default apply path.
   */
  readonly protectedFields?: readonly string[];
}

interface CompactionRule {
  /** Named tier (`normal`, `heavy`, host-defined). Drives age + retention defaults. */
  readonly tier?: string;
  /** Only squash updates strictly older than this. */
  readonly olderThanMs?: number;
  /** The newest N updates per entity are never squashed. */
  readonly keepRecent?: number;
  /** Never squash this entity at all (`create`/`delete` are always protected). */
  readonly squashing?: 'updates-only' | 'none';
  /**
   * Partition key: a run never crosses rows with different values.
   * `Favorite` uses `['userId']`; most entities use the scope id implicitly.
   */
  readonly partitionBy?: readonly string[];
}

interface EntityRegistry {
  get(name: EntityName): SyncEntityDefinition;
  list(): readonly SyncEntityDefinition[];
  /** Startup guard: every entity the app expects is registered, no duplicate names. */
  assertComplete(expected: readonly EntityName[]): void;
}
```

`createEntityRegistry([...])` validates names, freezes the definitions and exposes typed lookup.
The client and the server each build a registry from their own adapters, but the *shape* is shared.

The registry is the exhaustive list of **synced** entities. `assertComplete` is called with the
host's `syncable` set (Keres: `getStorySyncEntityTypes()`), not with every enum member, so `User`
and `OperationLog` — presentation-only handlers with `syncable: false` — are correctly absent.
Engine tables (`operation_logs`, `sync_conflicts`, checkpoints) and host-only tables
(`story_permissions`, `story_invitations`, `users`, …) are never registered.

What the registry replaces:

| Today | After |
| --- | --- |
| `apps/client/src/db/entityTableRegistry.ts` (`ENTITY_TABLES`) | `adapter.entityStore(name)` |
| `apps/api/src/services/entity-sync-handlers/ApiEntityTableRegistry.ts` | `adapter.entityStore(name)` |
| `registerClientSyncHandlers.ts` + `assertStorySyncHandlerCoverage` | `createEntityRegistry(...)` + `assertComplete(...)` |
| `BaseSyncEntityHandler` policy methods | `registry.get(name).policy` |
| `HEAVY_ENTITY_TYPES` in `SyncHistoryCompaction.ts` | `compaction: { tier: 'heavy' }` on the entity |
| `Favorite` author-partition special case | `compaction: { partitionBy: ['userId'] }` |
| per-entity sanitize / natural key | `registry.get(name).schema` |

Keres registration sketch (dialect-neutral; the store comes from `chooseDB.ts`):

```ts
const registry = createEntityRegistry([
  defineEntity({
    name: 'ScenePage',
    store: adapter.entityStore('ScenePage'),
    schema: scenePageSchema,
    compaction: { tier: 'heavy' },
  }),
  defineEntity({
    name: 'Chapter',
    store: adapter.entityStore('Chapter'),
    schema: chapterSchema,
  }),
  defineEntity({
    name: 'Favorite',
    store: adapter.entityStore('Favorite'),
    schema: favoriteSchema,
    compaction: { partitionBy: ['userId'] },
  }),
  // ...
]);
```

The library ships `defineEntity` as an identity helper with type inference; it does not know the
entity names. The same registry file works with Postgres, SQLite or MariaDB because it names
logical entities, not Drizzle tables.

---

## 8. The ports

The port set is deliberately small. Each interface is expressed in domain language, contains no
SQL, no HTTP and no framework type. A host implements it once per database/driver.

### 8.1 Persistence ports

```ts
/** Opaque handle for the current transaction; adapters decide what it really is. */
interface UnitOfWork { readonly __uow: unique symbol }

interface TransactionPort {
  run<T>(fn: (uow: UnitOfWork) => Promise<T>): Promise<T>;
}

interface EntityStore<TRow extends Row = Row> {
  get(id: string, uow?: UnitOfWork): Promise<TRow | undefined>;

  /** Insert a new row. Must reject if the id already exists. */
  insert(row: TRow, uow?: UnitOfWork): Promise<void>;

  /**
   * Apply a partial update guarded by OCC. Returns the new version.
   * Must reject with `StaleVersionError` when the stored version is not `expected`.
   */
  update(
    id: string,
    expectedVersion: number,
    changes: Row,
    uow?: UnitOfWork,
  ): Promise<{ version: number }>;

  /** Soft-delete guarded by OCC. Idempotent on an already-deleted row. */
  softDelete(
    id: string,
    expectedVersion: number | undefined,
    at: string,
    uow?: UnitOfWork,
  ): Promise<void>;

  /** The live row of another id that shares the entity's natural key (duplicate fold). */
  findLiveTwin(scopeId: ScopeId, row: TRow, uow?: UnitOfWork): Promise<TRow | undefined>;

  count(scopeIds: ScopeId[], uow?: UnitOfWork): Promise<number>;

  findDeleted(scopeId?: ScopeId, uow?: UnitOfWork): Promise<TRow[]>;
}
```

```ts
interface PendingOperation {
  id: string;
  scopeId: ScopeId;
  entity: EntityName;
  entityId: string;
  type: 'create' | 'update' | 'delete';
  operationVersion: number;
  serverOperationVersion?: number;
  clientOperationId: string;
  operationTime: string;
  payload: Row;
  baseVersion?: number;
  conflictState: 'none' | 'pending' | 'resolved';
  state: 'pending' | 'applied' | 'conflicted';
}

interface OperationLogPort {
  nextLocalVersion(scopeId: ScopeId, uow?: UnitOfWork): Promise<number>;
  append(op: PendingOperation, uow?: UnitOfWork): Promise<void>;
  readPushable(scopeId: ScopeId, limit: number): Promise<PendingOperation[]>;
  readPendingForEntity(scopeId: ScopeId, entity: EntityName, entityId: string): Promise<PendingOperation[]>;
  markApplied(ids: string[], result: { operationId?: string; operationVersion: number; entityVersion?: number }): Promise<void>;
  markConflicted(ids: string[], reason: string): Promise<void>;
  rebase(id: string, nextVersion: number): Promise<void>;
  findByClientOperationId(scopeId: ScopeId, clientOperationId: string): Promise<PendingOperation | undefined>;
  maxServerVersion(scopeId: ScopeId): Promise<number>;
  trimSynced(scopeId: ScopeId, keep: number): Promise<void>;
  listForCompaction(scopeId: ScopeId): Promise<CompactableOperation[]>;
}

interface ServerOperationLogPort {
  appendApplied(entry: ServerLogEntry, uow?: UnitOfWork): Promise<AppliedLogEntry>;
  findIdempotent(scopeId: ScopeId, clientOperationId: string, uow?: UnitOfWork): Promise<AppliedLogEntry | undefined>;
  readPage(input: {
    scopeId: ScopeId;
    afterVersion: number;
    limit: number;
    visibility?: unknown;      // adapter-owned filter (favourites, soft-deleted entities)
  }): Promise<{ entries: ServerLogEntry[]; maxVersion: number }>;
  maxVersion(scopeId: ScopeId): Promise<number>;
  squash(input: { scopeId: ScopeId; runs: UpdateSquashRun[] }): Promise<{ removed: number }>;
  listForCompaction(scopeId: ScopeId): Promise<CompactableOperation[]>;
}
```

### 8.2 Entity methods (inside the registry)

```ts
interface EntitySchemaMethods {
  validateCreate(data: Row): Row;
  validateUpdate(changes: Row): Row;
  readonly immutableFields: ReadonlySet<string>;
  readonly naturalKey: readonly string[];
  readonly fixedFields: readonly string[];
  sanitizeForLog(op: SyncOperation, actingUserId: string): Row;
  createPayloadMatches(existing: Row, incoming: Row): boolean;
}

interface EntityPolicyMethods {
  allowsReaderWrite(context: OperationContext): boolean;
  assertOperationAllowed(context: OperationContext): void | Promise<void>;
  assertMutationAllowed(context: MutationContext): void | Promise<void>;
  prepareDelete(context: MutationContext, op: DeleteOperation): DeleteOperation;
  assertPlanRoom?(context: MutationContext): void | Promise<void>;
}

interface ConflictStrategy {
  clone?(row: Row): Row;
  merge?(local: Row, server: Row, contestedFields: string[]): Row;
  canAutoMerge?(context: ConflictContext): boolean;
}
```

The scope-level policy — who the user is in the scope, their role, whether the scope exists — is a
separate port because it is not per entity:

```ts
interface PolicyPort {
  resolveScope(scopeId: ScopeId): Promise<{ ownerUserId: string } | null>;
  readRole(userId: string, scopeId: ScopeId): Promise<Role | null>;
}
```

### 8.3 Transport and runtime ports

```ts
interface PushRequest {
  scopeId: ScopeId;
  operations: SyncOperation[];
  clientId: string;
  protocolVersion: number;
  signal?: AbortSignal;
}

interface PushResponse {
  processed: number;
  maxOperationVersion: number;
  applied: AppliedOperation[];
  conflicts: SyncConflict[];
}

interface PullRequest<TExtras = unknown> {
  scopeId: ScopeId;
  cursor: SyncCursor;
  limit: number;
  clientId: string;
  protocolVersion: number;
  signal?: AbortSignal;
  /** Host query data, opaque to the engine. Keres: favourites cursor + roster fingerprint. */
  extras?: TExtras;
}

interface PullResponse<TExtras = unknown> {
  operations: SyncOperation[];
  maxOperationVersion: number;
  nextCursor: SyncCursor;
  hasMore: boolean;
  /** Host data that is not an operation. Keres: `role`, `publicFavorites`, `favoritesFingerprint`. */
  extras?: TExtras;
}

interface TransportPort {
  push(request: PushRequest): Promise<PushResponse>;
  pull(request: PullRequest): Promise<PullResponse>;
  subscribe?(scopeId: ScopeId, onChange: () => void): () => void;
}

/**
 * Applied by the host on the pages of a pull, before or after the operations.
 * The engine never looks inside `extras`; it only guarantees they are not lost.
 */
interface PullExtrasPort<TExtras = unknown> {
  apply(context: { scopeId: ScopeId; extras: TExtras }): Promise<void>;
}

interface WireCodecPort {
  encodeOperation(op: SyncOperation): unknown;
  decodeOperation(raw: unknown): SyncOperation;
  encodePush(body: PushRequest): unknown;
  decodePush(raw: unknown): PushResponse;
  encodePull(body: PullRequest): unknown;
  decodePull(raw: unknown): PullResponse;
  /** Maps host `extras` in both directions; identity for the canonical wire. */
  encodePullExtras?(extras: unknown): unknown;
  decodePullExtras?(raw: unknown): unknown;
}
```

Keres supplies the fourth kind of state through `extras`, not through an entity:

```ts
type KeresPullRequestExtras = {
  lastPublicFavoriteVersion?: number;
  favorites?: { count: number; maxVersion: number };
};

type KeresPullResponseExtras = {
  role: 'owner' | 'writer' | 'reader';
  publicFavorites: FavoriteRow[];
  favoritesFingerprint?: { count: number; maxVersion: number };
};

const extrasPort: PullExtrasPort<KeresPullResponseExtras> = {
  async apply({ scopeId, extras }) {
    // `myRole` is a local-only column; the payload never carries it (decision 20).
    await stories.setMyRole(scopeId, extras.role);
    if (extras.publicFavorites.length) {
      await importPublicFavorites(scopeId, extras.publicFavorites);
    }
  },
};
```

Runtime ports are intentionally trivial and injectable so tests are deterministic:

```ts
interface ClockPort { now(): number; isoNow(): string }
interface IdPort { next(): string }
interface TimerPort {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
interface EventPort { emit(event: string, payload?: unknown): void }
interface LoggerPort { debug(msg: string, meta?: unknown): void; info(...): void; warn(...): void; error(...): void }
interface NotifierPort { /* optional UI callbacks; no-op by default */ }
interface CheckpointPort {
  read(scopeId: ScopeId): Promise<SyncCursor | null>;
  write(scopeId: ScopeId, cursor: SyncCursor, uow?: UnitOfWork): Promise<void>;
}
/** Which scopes to sync. Host data, not an operation: Keres maps `pullpreviews` here. */
interface ScopeDirectoryPort<TMeta = unknown> {
  list(): Promise<Array<{ scopeId: ScopeId; meta?: TMeta }>>;
}
```

`MediaPort` is a post-cycle hook, not a protocol concern:

```ts
interface MediaPort {
  reconcile(context: { scopeId: ScopeId; signal: AbortSignal }): Promise<boolean>;
}
```

---

## 9. The protocol question and codec complexity

This is the elaboration requested for decision 11: how much work is a codec for an adopter?

### 9.1 Two layers that are easy to confuse

- **The engine's internal vocabulary**, which is generic: `SyncOperation`, `scopeId`, `entity`,
  `id`, `payload`, `cursor`.
- **The bytes on the network**. Keres today uses protocol v1: `StoryUpdate`, `storyId` in the URL,
  `X-Keres-Sync-Protocol` headers, the exact `SyncConflictSchema` payload deployed clients
  understand.

A `WireCodecPort` maps between the two. It is **pure and stateless**: no HTTP, no retries, no auth,
no database. That is what keeps it small.

### 9.2 Option A (Keres v1 behind a codec) vs Option B (generic wire)

| Dimension | A: generic engine + Keres v1 codec | B: generic wire |
| --- | --- | --- |
| Public library API | Generic | Generic |
| Deployed wire | Identical to today; no bump | New contract |
| External adopter | Uses the default codec (Tier 0) or writes one | Uses the default wire |
| Migration risk | Very low | High: protocol bump, dual serving |
| Old/new app interop | Unchanged | Transition window required |
| Test surface | Golden fixtures prove byte parity | Two wire versions + codec |
| Naming layers | Two: generic inside, Keres-shaped on the wire | One |

### 9.3 How much work is a codec, really?

The library ships a **canonical wire** and a **default codec**, so the common case is zero work.
The tiers:

| Tier | Situation | Effort | What you write |
| --- | --- | --- | --- |
| **0 — none** | Greenfield project, or a project willing to use the canonical wire. | **0 lines** | `codec: defaultJsonWireCodec`. |
| **1 — field aliases** | Your wire uses different field names (`recordId` instead of `id`, `kind` instead of `type`). | **10–30 lines** | Two pure functions passed to `defineWireCodec`. |
| **2 — envelope/result mapping** | Your wire has a different operation union, result envelope or conflict payload (Keres v1 is here). | **40–120 lines** | `encodeOperation` / `decodeOperation` / `encodePush` / `decodePush`, plus the same for pull and conflicts. |
| **3 — different transport/protocol** | Your server speaks a different protocol (deltas, GraphQL, RPC, websockets-only). | **0–80 lines of codec** | Often an identity codec plus a custom `TransportPort` (100–200 lines). |

A Tier 2 codec is mechanical: every field is copied or renamed, and TypeScript catches omissions.
It has no I/O, no async, no state and no framework. It is tested with golden fixtures in
milliseconds. The expensive part of an integration is the **transport** (auth, headers, retries,
abort, pagination), which the host must write regardless, and which the optional HTTP adapter
reduces.

#### Tier 0 — the default codec

```ts
import { createClientSyncEngine, defaultJsonWireCodec } from '@keres/charon/client';

const engine = createClientSyncEngine({
  // ...
  codec: defaultJsonWireCodec,
});
```

The canonical wire is the `SyncOperation` shape itself:

```json
{
  "entity": "Chapter",
  "id": "01J...",
  "type": "update",
  "version": 7,
  "operationTime": "2026-12-09T12:00:00.000Z",
  "clientOperationId": "01J...",
  "changes": { "version": 7, "title": "New title" }
}
```

Any project can implement this contract in ~30 lines of server code. No codec is needed.

#### Tier 1/2 — `defineWireCodec`

```ts
import { defineWireCodec } from '@keres/charon/client';
import type { StoryUpdate, SyncPushResult } from '@keres/shared';

export const keresV1Codec = defineWireCodec<StoryUpdate, SyncPushResult>({
  encodeOperation: (op) => {
    const base = {
      entity: op.entity,
      id: op.id,
      type: op.type,
      version: op.version,
      operationVersion: op.operationVersion,
      operationTime: op.operationTime,
      originatingUser: op.originatingUser,
      clientOperationId: op.clientOperationId,
      operationId: op.operationId,
    };
    if (op.type === 'create') return { ...base, data: op.payload };
    if (op.type === 'update') return { ...base, changes: op.payload };
    return { ...base, data: op.payload };
  },

  decodeOperation: (raw) => {
    const value = raw as StoryUpdate;
    return {
      entity: value.entity,
      id: value.id!,
      type: value.type,
      version: value.version,
      operationVersion: value.operationVersion,
      operationTime: value.operationTime,
      originatingUser: value.originatingUser,
      clientOperationId: value.clientOperationId,
      operationId: value.operationId,
      payload:
        value.type === 'update' ? value.changes : value.data ?? {},
    };
  },

  encodePush: (request) => request.operations.map((op) => keresV1Codec.encodeOperation(op)),
  decodePush: (raw) => decodeSyncPushResult(raw as SyncPushResult),
  encodePull: (request) => ({
    query: {
      lastOperationVersion: request.cursor,
      lastPublicFavoriteVersion: request.extras?.lastPublicFavoriteVersion,
      favoritesCount: request.extras?.favorites?.count,
      favoritesMaxVersion: request.extras?.favorites?.maxVersion,
    },
  }),
  decodePull: (raw) => {
    const body = raw as SyncPullResult;
    return {
      operations: body.updates.map(keresV1Codec.decodeOperation),
      maxOperationVersion: body.serverMaxOperationVersion,
      nextCursor: body.serverMaxOperationVersion,
      hasMore: body.updates.length > 0,
      extras: {
        role: body.role,
        publicFavorites: body.publicFavorites,
        favoritesFingerprint: body.favoritesFingerprint,
      },
    };
  },
  // Conflicts are symmetric to push results.
});
```

The Keres v1 codec is expected to be **~80–120 lines of mapping plus ~100–150 lines of tests**.
Most of it is field copying; the rest is the conflict payload (`changedFields`,
`entityOperationVersion`, `serverEntity`, `ownEntity`, `attemptedChanges`), which already exists as
types in `@keres/shared`. The pull extras (`role`, `publicFavorites`, `favoritesFingerprint`) and
the second cursor (`lastPublicFavoriteVersion`) ride in `extras` and add a handful of lines. The
engine still clamps `nextCursor` to the last operation it actually applied; the codec only reports
what the server sent (§11).

#### Tier 2 with Zod

Keres already has zod schemas. The optional helper reduces the decode side to validation plus
mapping:

```ts
import { createZodWireCodec } from '@keres/charon/codec/zod';
import { StoryUpdateSchema, SyncPushResultSchema } from '@keres/shared';

export const keresV1Codec = createZodWireCodec({
  operation: StoryUpdateSchema,
  pushResult: SyncPushResultSchema,
  toOperation: (wire) => ({ /* field mapping */ }),
  fromOperation: (op) => ({ /* field mapping */ }),
});
```

This is ~20 lines of wiring and the same field mapping. It is not required; it simply reuses the
validation the host already has.

#### When not to write a codec

If the host's server can expose the canonical wire, use `defaultJsonWireCodec` and the optional
HTTP transport. If the host's server cannot change, write a Tier 2 codec. If the host's protocol is
fundamentally different (deltas, CRDT, no OCC), the engine may not be the right fit; that is out of
scope.

### 9.4 Recommendation

**Ship both.** The library exports a canonical wire + `defaultJsonWireCodec`; Keres uses a Keres v1
codec for backward compatibility. A greenfield adopter writes no codec. Keres writes one small,
pure module and keeps its deployed clients working.

Later, publish the generic wire as **v2** and serve it alongside v1. The wire is a port, so both
coexist; there is no flag day. This gives independence without putting the installed base at risk.

---

## 10. Compaction owned by the engine

The current implementation has three Keres-specific pieces inside the algorithm:

- `HEAVY_ENTITY_TYPES = ['Scene', 'Sketch', 'Board', 'LocationMap', 'Song']`;
- the `Favorite` special case that refuses to squash across authors;
- the trigger (`shouldCompactStoryNow`, a process-memory throttle) wired into `SyncPushService`.

After the move, the engine owns the algorithm and the execution; the registry supplies the policy,
and the environment supplies the numbers.

### 10.1 What moves

| Current | New home |
| --- | --- |
| `planUpdateSquash`, `mergeRunPayloads`, `recordedAt` | `packages/charon/core/compaction.ts` (pure) |
| `compactStoryUpdateHistory` DB loop | `packages/charon/server/HistoryCompaction.ts` |
| `HEAVY_ENTITY_TYPES` + `defaultCompactionPolicy` | host registry entries + `CompactionOptions` |
| `Favorite` author partition | `compaction.partitionBy: ['userId']` |
| `shouldCompactStoryNow` | engine throttle, configured by the host |
| `SyncPushService` call site | `ServerSyncService` after push, best-effort |
| `env.SYNC_SQUASH_*` | `compactionOptionsFromEnv(env)` in the host |

### 10.2 How the engine decides

```ts
interface CompactionOptions {
  readonly defaultRule: { olderThanMs: number; keepRecent: number };
  readonly tiers: Record<string, { olderThanMs: number; keepRecent: number }>;
  readonly throttleMs: number;
  readonly trigger: 'after-push' | 'manual';
}
```

For each operation row the engine looks up `registry.get(entityType).compaction`:

- `tier` selects an entry from `CompactionOptions.tiers` (or the default rule).
- `olderThanMs` / `keepRecent` override the tier.
- `partitionBy` prevents a run from crossing rows with different values (favourites by author).
- `squashing: 'none'` disables compaction for the entity.

Rules the engine always enforces, regardless of the entity:

- `create` rows are never squashed (idempotency record + full data for a fresh pull).
- `delete` rows are never squashed (structural; defines existence).
- A run never crosses an entity, a structural operation, or a `partitionBy` boundary.
- The run keeps its maximum `operationVersion`, so no cursor goes stale.
- The newest `keepRecent` updates per entity stay granular.
- Age uses the server-recorded time (ULID timestamp), falling back to `createdAt`.
- Rewrite the kept row **before** deleting the earlier rows, so an interruption only replays a
  convergent state; the next run finishes idempotently.

### 10.3 Configuration (same shape as today)

The host loads `CompactionOptions` from its environment/settings and passes it to the server
service. Nothing is hardcoded in the library:

```ts
export const compactionOptions: CompactionOptions = {
  defaultRule: {
    olderThanMs: env.SYNC_SQUASH_AGE_DAYS * DAY,
    keepRecent: env.SYNC_SQUASH_KEEP_RECENT,
  },
  tiers: {
    heavy: {
      olderThanMs: env.SYNC_SQUASH_HEAVY_AGE_HOURS * HOUR,
      keepRecent: env.SYNC_SQUASH_HEAVY_KEEP_RECENT,
    },
  },
  // Default unchanged from today: one compaction pass per scope per hour.
  throttleMs: env.SYNC_COMPACTION_THROTTLE_MINUTES
    ? env.SYNC_COMPACTION_THROTTLE_MINUTES * MINUTE
    : HOUR,
  // Default unchanged from today: best-effort after a successful push.
  trigger: env.SYNC_COMPACTION_TRIGGER ?? 'after-push', // 'after-push' | 'manual'
};
```

Keres keeps its existing `SYNC_SQUASH_AGE_DAYS`, `SYNC_SQUASH_KEEP_RECENT`,
`SYNC_SQUASH_HEAVY_AGE_HOURS` and `SYNC_SQUASH_HEAVY_KEEP_RECENT`, and adds optional
throttle/trigger settings. The defaults are exactly today's behaviour: `after-push` with a
one-hour throttle. The heavy tier is attached to `Scene`, `Sketch`, `Board`, `LocationMap` and
`Song` in their registry definitions. `Favorite` gets `partitionBy: ['userId']`. No entity name
appears in the library.

### 10.4 Trigger and scheduling

The engine exposes `compactScope(scopeId)` and `maybeCompactAfterPush(scopeId)`. With
`trigger: 'after-push'`, the server service calls the latter after a successful push, throttled.
With `trigger: 'manual'`, the host calls `compactScope` from a cron/job. Either way, the loop,
planner, partition rules and crash safety are in the library and tested against every adapter.

---

## 11. Behaviour that must survive the move

This section is the regression contract. Every item is already covered by
`charon-failure-modes.md` and the existing suites.

- **OCC is equality on the entity version.** An update requires `changes.version`; a missing base is
  `validation`, never last-write-wins. The write itself is guarded by `WHERE version = base` so a
  concurrent transaction cannot slip between the read and the write.
- **Push is non-atomic per operation.** Response has `applied[]` and `conflicts[]`; one bad
  operation never fails the batch. Batch ceiling 200, up to 50 rounds.
- **Idempotency is `(scopeId, clientOperationId)`.** A retried operation returns the recorded
  result; a resent create compares payloads.
- **Pull uses a server-issued, monotonic cursor,** pages of 500, advances only to the last actually
  applied operation, and caps at 20 pages per cycle. Visibility filtering happens in SQL, before
  the limit, so invisible rows cannot stall the cursor.
- **Tombstones travel with their content** so a delete and a later restore converge on every
  device.
- **Conflicts are per entity, not per operation.** Local operations stay parked
  (`conflictState`), are never resent or discarded while pending. `changedFields` and
  `entityOperationVersion` let the client distinguish a stale base from a real same-field clash.
- **Duplicate fold.** A create/edit that matches a live row's natural key is refused as
  `duplicate` with the twin; the client folds its row into it.
- **Two independent counters.** Dense local `operationVersion` and server
  `serverOperationVersion`; they must never be mixed.
- **Not every table is an entity.** `User` and `OperationLog` are presentation-only
  (`syncable: false`); `story_permissions`, `story_invitations`, `story_publications`, `servers`,
  `friendships`, `packs`, payments and settings never become operations. The registry's
  `assertComplete` is checked against the syncable set only.
- **Role and public favourites are side-channel data.** The pull response's `role`,
  `publicFavorites` and `favoritesFingerprint` are carried as typed `extras`, applied by the host
  (role into `stories.myRole`, snapshot into the local favourites), and never enter the operation
  log. The favourites cursor (`lastPublicFavoriteVersion`) is a second, independent cursor that
  also travels in `extras`. The list of scopes to sync (`pullpreviews` with its per-story role and
  last version) comes from `ScopeDirectoryPort`, also host data.
- **Local-only columns survive every apply.** `myRole`, `lastServerSyncedLog`,
  `lastPublicFavoriteLog`, `favoriteBehavior` and Gallery's transfer state
  (`localPath`, `uploadState`, `downloadState`, `thumbnailPath`) are declared as protected and
  dropped from incoming `data`/`changes`.
- **Compaction squashes only old updates, never creates or deletes, never across an entity, a
  structural operation or a partition boundary, keeps the run's max version, and rewrites before
  deleting.**
- **Determinism.** Clock, ids and timers are injected; tests do not sleep.
- **Coverage floors.** Client sync core 95.7%, client handlers 97%, API sync core 97%, API
  handlers 96.2%; every new synced entity is modelled in the convergence fuzz.

---

## 12. Migration plan (phased, always green)

Every phase must pass `bun run check` before it closes. Each phase also ends with
`bun run test:report`, `bun run typecheck`, `bun run lint` and `bun run knip` passing, and
with the coverage report at or above the floors.

### Phase 0 — freeze the contract

- Add a checklist derived from `charon-failure-modes.md`.
- Add characterization tests only where a behaviour is currently implicit (operation ordering,
  cursor advance on partial failure, squash crash safety, duplicate fold).
- Record golden wire fixtures: a push body, a pull page (including `role`, `publicFavorites` and
  `favoritesFingerprint`), a conflict payload, a duplicate payload.
- **Exit:** all 55 failure modes map to at least one existing or new test.

### Phase 1 — scaffold the package family and move the pure core

- Create `packages/charon` and the three adapter packages with manifests, tsconfigs, vitest configs,
  zero dependencies, and the architecture test.
- Register every package everywhere listed in §4 (PACKAGES, knip, test-report, coverage thresholds,
  CI matrices, release scripts).
- Add the source-mode manifest and the `dist` build; verify `npm pack --dry-run`.
- Move pure modules with no behaviour change:
  - protocol types from `SyncSchemas.ts` (generic names, Keres codec kept in `@keres/shared`);
  - `syncPure.ts` helpers;
  - conflict rules from `packages/shared/rules/syncConflict.ts`;
  - `planUpdateSquash` / `mergeRunPayloads` from `SyncHistoryCompaction.ts`;
  - scheduler backoff math and compaction timing.
- Add `defaultJsonWireCodec`, `defineWireCodec` and the codec contract-test helper.
- Leave re-export shims at the old paths so no call site changes yet.
- **Exit:** package tests pass; apps still import the shims; `knip` sees no orphans; `npm pack`
  contains only `dist`/README/LICENSE.

### Phase 2 — entity registry and ports on the client

- Define `EntityDefinition`, `EntityRegistry`, `EntityStore`, `OperationLogPort`,
  `CheckpointPort`, `TransportPort` and runtime ports.
- Build the client registry from the existing table map and handler map; delete
  `ENTITY_TABLES`/`registerClientSyncHandlers` duplication. Register only the syncable set, and move
  today's `PROTECTED_FIELDS`/`PROTECTED_BY_ENTITY` into each definition's `protectedFields`.
- Refactor `SyncPush`, `SyncPull`, `SyncPullApply`, `SyncScheduler` and `SyncEngineService` to take
  the registry + ports, including the `PullExtrasPort` that applies `role` and the public
  favourites snapshot.
- Implement `@keres/charon-drizzle-sqlite` and use it from the client's `chooseDB`-style file.
- **Exit:** no `drizzle-orm` import remains under the modules that will move; client sync suites
  pass; coverage floors unchanged.

### Phase 3 — registry and ports on the API, plus the dialect split

- Refactor `SyncPushService`, `SyncPullService`, `SyncService`, `SyncOperationLogService`,
  `SyncPushIdempotency` and `BaseSyncEntityHandler` to depend on the registry,
  `ServerOperationLogPort` and `PolicyPort`.
- Move generic OCC/tombstone/lookup mechanics from `BaseSyncEntityHandler` into the package's
  `server/EntityHandler.ts`.
- Implement `@keres/charon-drizzle-postgres` and `@keres/charon-drizzle-sqlite`.
- Restructure the API's database folder into `postgres/entities`, `sqlite/entities` and a single `chooseDB.ts`. The rest of the sync code imports `syncAdapter`
  only.
- **Exit:** API sync suites and integration suites (`postgres` and `sqlite`) pass; the swap is
  proven by pointing `chooseDB.ts` at another folder in a test; coverage floor unchanged.

Delivered shape (accepted deviation from the folder restructure above, 2026-12-11): the API kept
its single dialect-parameterized schema kit (`db/schema/columns.ts`, one logical definition per
table) instead of splitting into `postgres/entities` and `sqlite/entities` — the alternative §14.1
and §14.3 explicitly allow. `db/chooseDB.ts` is the only dialect-aware sync file: it binds the
adapter selected by `DATABASE_DRIVER` to the shared tables, and `test/db/chooseDB.test.ts` proves
both selections build. The mechanics move is likewise partial by design: `BaseSyncEntityHandler`
delegates OCC/tombstone/lookup/count mechanics to `server/EntityHandler.ts`, while host policy
(plain legacy count when an entity declares no tombstone column, `findDeleted` display mapping)
stays in the handler. The host-side driver isolation in §14.2 was not part of this phase and is
still pending (see §14.2). Revisit the folder split if a third dialect (MySQL/MariaDB) or a
Postgres-only DDL feature makes the shared kit a cast (§14.1).

### Phase 4 — move the client engine

- Move `SyncEngineService`, `SyncScheduler`, `SyncPush`, `SyncPull`, `SyncPullApply`,
  `ConflictCoordinator` and checkpoint handling into `packages/charon/client`.
- `apps/client/src/services/sync/appSyncEngine.ts` becomes a pure composition root: Axios
  transport, auth token provider, Expo timers, Keres registry, notifier, media adapter.
- `SyncConflictService` splits: generic conflict record/fold/raise logic moves; board/sketch
  clones, route-path decisions and app events stay as `ConflictStrategy` entries and adapters.
- **Exit:** client tests import `@keres/charon/client`; the old modules are thin re-exports or gone.

Started 2026-12-11 (first slice): `SyncScheduler` moved to `packages/charon/client/Scheduler.ts`
as a generic scheduler (readiness by `scopeId`; error classification, logger, timers, clock and
retry delay injected through options, with platform defaults looked up at call time), and the
per-scope operation-log mutex moved to `packages/charon/client/OpLogMutex.ts`. The client keeps
thin shims (`services/sync/SyncScheduler.ts` binds the Keres `storyId` readiness, axios
abort/offline classification and app logger; `utils/sync/opLogMutex.ts` re-exports), and
`SyncEngineService` now constructs the package scheduler directly. Package tests live in
`packages/charon/test/scheduler.test.ts` and `opLogMutex.test.ts`; the existing client suites keep
passing through the shims.

Second slice (2026-12-11): the phase 6 codec work was pulled forward. `keresWireCodec.ts` maps
the generic vocabulary to and from the deployed v1 wire (operations, push body/result, pull
query/page with `extras`), and `syncTransport.ts` implements `TransportPort` over the app's
Axios client. `SyncPush` and `SyncPull` now go through `SyncContext.transport` (falling back to
a transport built over `context.client()`, so hand-built test contexts keep working), the engine
supplies the real transport, and `PushRequest`/`PullRequest` gained the optional `signal` the
sketch in §8.3 already had. Operation validation stays client-side by design: push still checks
built operations with `safeParseStoryUpdate` before sending, so a corrupt local operation is
quarantined instead of poisoning the batch with a 422. Golden byte-parity fixtures for this
codec belong to phase 6; the deployed JSON is unchanged because the transport builds the same
URLs and bodies as the direct calls did.

Third slice (2026-12-11): `SyncPush`, `SyncPull`, `SyncPullApply`, the conflict logic and the
engine moved to `packages/charon/client` (`Push.ts`, `Pull.ts`, `PullApply.ts`,
`ConflictCoordinator.ts`, `ClientSyncEngine.ts`) behind new ports: `ClientDatabasePort` (the
dialect-free local database, transactions opaque), `ClientEntityHandler`,
`ConflictRecorderPort`/`ConflictStorePort`, `ClientSyncContext` (scope, database, transport,
conflicts, notifier, events, abort signal, logger) and the engine's session port
(`createSession` per target, activation/bind/success hooks, error classification, media hook,
pull-extras import). Pure helpers moved to core (`arranged.ts`, `conflictSnapshot.ts`,
`isFoldableDuplicate`, `PushRefusals.ts`, `heldScopeSaveReport`). Host hooks carry the
Keres-specific mechanics: operation validation, the duplicate fold, route path folds/landing,
remote-operation preparation (protected columns, rank protocol), batch publication (UI events),
the scope-entity guard, arranged maps, and pull extras (favourites cursor/fingerprint, public
snapshot import, role read). The app keeps thin shims (`SyncPush.ts`, `SyncPull.ts`,
`SyncPullApply.ts`, `SyncConflictService.ts` over `conflictStore.ts`, `SyncEngineService.ts`,
`heldStorySave.ts`) that bind the Keres adapters in `clientSyncAdapters.ts`; `appSyncEngine.ts`
stays the composition root that supplies the Keres dependencies. Coverage (closed
2026-12-11): the interim exclusion was removed the same day. Package suites over in-memory
fakes (`packages/charon/test/fakes.ts`, `pull.test.ts`, `pullApply.test.ts`, `push.test.ts`,
`conflictCoordinator.test.ts`, `clientSyncEngine.test.ts`) now run the moved modules inside
the package, so `test:coverage` measures them against the sync floors (97/97/90) instead of
borrowing the client's numbers. The client's Jest suites keep running through the shims as
the app-level regression net.

Remaining in the app by design: `SyncMedia.ts` (the media adapter behind the engine's media
hook), `StoryTransfer.ts` (previews/download/upload behind the engine's transfer hooks), and
the duplicate/route-path folds (`duplicateFold.ts`, `routePathDecision.ts`) as conflict
strategies reached only through the hooks above.

Phase 4 exit audit (2026-12-11): the engine, scheduler, push, pull, pull-apply and conflict
coordination live in `packages/charon/client` behind ports; the app modules are thin shims
binding the Keres adapters, and `appSyncEngine.ts` is the composition root. The exit
criterion holds through the shim layer: the client suites exercise `@keres/charon/client`
code via the re-exporting shims rather than by direct imports, and deleting the shims is
phase 8 work. Package coverage closes above the sync floors with no exclusion (292 tests;
lines 98.8%, functions 97.4%, branches 93.5%), and the focused client suites (engine, push,
pull, apply, conflicts, held save — 481 tests) pass through the shims.

### Phase 5 — move the server engine and compaction

- Move `SyncService`, `SyncPushService`, `SyncPullService`, `SyncOperationLogService`,
  `SyncPushIdempotency`, `pushEnvelope` and `HistoryCompaction` into `packages/charon/server`.
- Compaction becomes registry-driven; Keres supplies `CompactionOptions` and per-entity rules.
- Keep `ApiEntityTableRegistry`, every concrete `*SyncHandler`, `publicFavoriteRepair`,
  `arrangedRanks`, `RealtimeSessionService` and the Elysia route in `apps/api`.
- **Exit:** API unit + integration suites pass; compaction tests run against in-memory, Postgres
  and SQLite; `HEAVY_ENTITY_TYPES` and the `Favorite` special case are gone from the algorithm.

Delivered (2026-12-11): `packages/charon/server` now holds the whole server engine -
`HistoryCompaction` (with the planner's `partitionBy` generalizing the old favourites-by-author
rule), `OperationLogService`, `PushIdempotency`, `PushEnvelope`, `ConflictDetails`,
`PullService`, `PushService` (behind `ServerEntityHandlerPort` and host policy hooks for plan
room, gallery quota, twins, NSFW, arranged renumbering, media GC, audit and tiers) and the
`ServerSyncService` facade. The API keeps every concrete handler, the registry, the policy
port, the scope directory, `publicFavoriteRepair`, `arrangedRanks` and the realtime service;
`SyncService` is now the composition root that wires them and translates scope errors back to
HTTP. `HEAVY_ENTITY_TYPES` left the algorithm: the heavy tier is registry data
(`heavyCompactionEntityNames` in `apiEntityRegistry`), and favourites partition by `userId`
through their registry rule. Deviations from the sketch above: the server pull extras port
(`prepare` returning a paging plan, then `apply`) is defined here, because the sketched
`PullExtrasPort` is the client-side apply port; the push policies arrive as hooks plus an
error classifier instead of one fat policy port; the facade's `appendOperation` uses the
package operation log directly while the host's public append keeps its error wording; the
compaction throttle instance stays host-owned (`pushPolicy`) and is injected; and the
in-memory compaction surface is a fake `ServerOperationLogPort` in the package tests, since
`adapters/memory` itself is still Phase 6. Exit evidence: compaction integration green on
SQLite and Postgres, package suites over the moved modules green inside the sync floors, and
`bun run check`, `bun run typecheck` and `bun run lint` green. `bun run test:report` still
fails on items this phase did not touch: the two Drizzle adapter packages (untouched since
Phase 4) miss their coverage floors standalone here, and two timeout flakes under full-report
load (client `server.test`, API `chooseDB`) pass in isolation and with an adequate timeout.

### Phase 6 — codec and optional adapters

- Add the Keres v1 `WireCodec` in both apps. Confirm the deployed JSON is byte-identical (golden
  fixtures from phase 0). Map the pull `extras` (`role`, `publicFavorites`,
  `favoritesFingerprint`, `lastPublicFavoriteVersion`) and apply them through `PullExtrasPort`.
- Add `adapters/memory`, the optional HTTP transport, and the zod codec helper.
- Validate the three Drizzle adapters with the shared conformance suite.
- **Exit:** a toy host works with the memory adapter; a greenfield host needs no codec;
  `@keres/charon` still has zero runtime dependencies.

Status after Phase 6 (2026-12-11): delivered in four slices. (1) Server-side Keres v1 codec
(`keresServerWireCodec.ts`) wired into both sync routes; golden operations pinned byte-identical
on both apps against the Phase 0 fixtures. (2) `adapters/memory` in `@keres/charon`
(`MemoryServerOperationLog`, `MemoryEntityStore`, `MemoryClientDatabase`) with a toy-host
push/pull cycle test over the generic engines. (3) `adapters/http` fetch transport and
`codec/zod` (`createZodWireCodec`, zod as an optional peer; the package's one sanctioned zod
import, exempted in the architecture test). `@keres/charon` still declares zero runtime
dependencies. (4) Shared conformance suite in `@keres/charon/testing` (`checkServerOperationLogConformance`,
`checkEntityStoreConformance`): green against the memory adapter and SQLite (better-sqlite3) and
against a real Postgres 16 (env-gated on `KERES_CHARON_CONFORMANCE_PG_URL`). The MySQL adapter,
still a Phase 1 scaffold, was implemented in this slice (full template parity with the SQLite and
Postgres adapters, MySQL idioms for no-`RETURNING` guarded writes); its conformance suite is
env-gated on `KERES_CHARON_CONFORMANCE_MYSQL_URL` and has not yet run against a live MySQL server
(no MySQL was reachable in the Phase 6 environment) — treat that one validation as pending.

### Phase 7 — testing package and convergence

- Move `referenceSyncServer`, `charonDevices`, the fuzz support and the convergence assertions into
  `packages/charon/testing`.
- Parameterise the fuzz over the registry + `EntityStore` + `OperationLogPort` so it runs against
  the in-memory adapter in the package and against the real adapters in the apps.
- Keep the Keres entity matrix (`charonFuzzWorld`, `charonFuzzNarrative`, `charonFuzzCollaboration`,
  `charonFuzzMedia`) in the apps, built on the generic harness.
- **Exit:** the same convergence scenarios pass against in-memory, SQLite and Postgres; every
  registered entity is covered by `assertComplete`.

Status after Phase 7 (2026-12-11): delivered. The generic harness lives in
`@keres/charon/testing`: `ReferenceSyncServer` (the shipped server services over any
`ServerOperationLogPort` + entity stores, with a generic handler factory, push hooks,
duplicate-twins classification and a registry `assertComplete` guard),
`ReferenceDevice`/`ConvergenceHarness` (real client engine pieces over a `ClientDatabasePort`,
with offline/failing-pull/lost-response toggles and a convergence assertion), and
`runConvergenceFuzz` (seeded, owner-partitioned edits, parameterised over entity specs). The
same scenarios pass against the memory adapters (package tests), against the SQLite adapter
(better-sqlite3, in `charon-drizzle-sqlite`), and against a real Postgres 16 (env-gated, in
`charon-drizzle-postgres`); the MySQL wiring is in place behind the same env gate and still
awaits a live MySQL run. The client app's service-driven harness is rewired onto the generic
server: devices still edit through the real entity services (`charonDevices`,
`charonFuzzWorld`/`Narrative`/`Collaboration`/`Media` unchanged in what they drive), but the
hand-rolled `referenceSyncServer` model is deleted — `ReferenceSyncBackend` now translates the
Keres wire onto the generic `ReferenceSyncServer` over the memory adapters, with the Keres
handler rules (natural keys, owner fields, arranged renumbering, scene-bound creates,
whole-row restore/delete payloads, blank modelled columns) as handler/hook configuration. The
client convergence suites (42 tests, including the 24-seed fuzz) pass against it.

### Phase 8 — publication readiness and documentation

- Remove `private: true`, validate `publishConfig` with `npm pack --dry-run`, and install the
  tarball into a scratch external project.
- Publish the core and the three adapters in lockstep, each adapter pinning the matching
  `@keres/charon` version.
- The `examples/todo` example must build and run from the packed tarball.
- Delete re-export shims and dead env plumbing.
- Update `file_structure.md`, `project_plan.md`, `conflict_resolution_client_strategy.md`,
  `charon-failure-modes.md`, `testing.md` and `adding_an_entity.md`.
- Update `knip.json`, `scripts/test-report.ts`, `scripts/lib/packages.ts`,
  `scripts/coverage-thresholds.json` and the CI matrices.
- **Exit:** `bun run test:report` includes the sync family; all floors met; `npm pack` and the
  external consumer example pass; no shims.

Status after Phase 8 (2026-12-11): delivered, with one recorded adaptation (MySQL's local
execution, below). `private: true` is
removed from the four manifests (`@keres/charon` 0.1.0 in lockstep, adapters pinning it as a peer);
`npm pack` does not apply `publishConfig`, so each package carries `prepack`/`postpack` hooks
(`scripts/pack-manifest.mjs`) that swap the source manifest for the publish one and restore the
original bytes afterwards. The four tarballs were installed into a clean scratch project: Node ESM
and bun import the core, the memory adapter and the SQLite adapter, and `examples/todo` runs from
the installed tarball under both runtimes. Relative imports inside `packages/charon` carry explicit
`.js` extensions so the built output also loads under strict Node ESM. The last pure re-export shim
(`SyncConflictDetails.ts` in the API) is deleted; what remains under `services/sync/` in the apps is
host binding/composition, not shims. READMEs of the four packages document the ports with reference
DDL; `file_structure.md`, `project_plan.md`, `testing.md`,
`conflict_resolution_client_strategy.md` and `adding_an_entity.md` are updated, and `knip.json`
registers the example. Coverage: the sync core meets its 97/97/90 floors after the harness and
zod-codec branch tests (98.83 lines / 97.16 functions / 91.57 branches), and the SQLite adapter
meets 95/95/90 (98.09 / 98.5 / 92.26). The Postgres and MySQL floors needed work: their Phase 3 values (95/95/90) were set before the
adapters existed, and both initially measured far below them (Postgres 68.57 / 58.2 / 62.94
against a real database) because the client-journal and checkpoint describes of the SQLite suite
had never been ported. An interim reset of the floors to measured-minus-margin was reverted the
same day and the original 95/95/90 restored; instead, the SQLite `adapter.test.ts` suite is now
ported to both adapters as real-database `adapter.test.ts` files (entity store, client journal,
checkpoints, transactions, server journal, misconfiguration guards), and both packages serialize
test files (`fileParallelism: false`) because every suite recreates the same tables on the one
test database. Postgres now measures 98.09 / 98.5 / 90.58 — all three original floors met. MySQL
initially could not run locally (the `mysql:8` image pull fails on Docker Hub DNS in this
environment; the GCR mirror works), but after the post-delivery corrections below it measures
97.04 / 98.55 / 93.33 against a live server — all three original floors met there too. The CI
`verify` job starts Postgres and MySQL services so the gated suites run there instead of measuring
skips. A full
`bun run test:report` needs the API test infrastructure (Postgres + SeaweedFS) and was not run
end-to-end in this environment; the sync family it includes was verified per package. Publishing
itself was not executed (no registry credentials here); note that without `private: true` a stray
`npm publish` in a package directory would now succeed — publishing stays a deliberate release act.

Post-delivery corrections (same day): the first CI run after this record exposed three defects the
local gates had missed, each fixed at the root and re-verified against the named job. The `.js`
extensions added to the sync source for strict Node ESM broke Jest and Metro resolution in every
consumer (468 client suites failed to load); the source is extensionless again and
`scripts/rewrite-dist-imports.mjs` now rewrites only the emitted `dist/` during the sync build —
the packed tarball still imports under strict Node ESM. The generic reference handler ignored the
push transaction (`ctx.database`) and wrote outside it: invisible on Postgres/SQLite, but on
MySQL's REPEATABLE READ the post-write read-back saw the pre-write snapshot and the journal was
logged with stale payloads; the handler now forwards the unit of work. The MySQL adapter's
duplicate-key tolerance read only `error.message`, but Drizzle wraps driver errors, so the
duplicate report sits on the cause chain — detection now walks it (`ER_DUP_ENTRY`/1062), MySQL
test URLs gained `allowPublicKeyRetrieval=true` for `caching_sha2_password`, and
`docker-compose.test.yml` grew a `mysql-test` service. Re-verification: client 909/909 suites
(9737 tests), charon-fuzz 24/24 seeds against the real API, e2e pages and online green, desktop
SQLite smoke green in Electron, MySQL adapter 57/57 against a live server.

Compatibility audit against `master` (same day): `master`'s tree is identical to the merge base
(verified by tree hash), so the pre-extraction system is exactly the code this branch diverged
from. Storage compatibility holds by diff: server migrations and table schemas, client migrations,
and the client `operationLogs` schema are unchanged, so databases created by the old client/server
open unchanged in the new code; the client entity registry still names the same 44 entities. Wire
compatibility holds by diff as well: `packages/shared/schemas/sync` is unchanged, so old clients
and new servers (and vice versa) exchange the same `StoryUpdate` shapes, and the golden codec
tests pin the server codec byte-identical to the client codec. Behavioral compatibility was run,
not inferred: all 35 of `master`'s sync integration files (457 tests) pass against the extracted
server over its HTTP routes, with the only overlay adjustment being the internal
`getChangedFieldsSinceVersion` call signature (the operation-log port is now an explicit
parameter instead of module-internal reach) — the deleted `SyncConflictDetails` shim path was the
same kind of internal-only change, with no external consumers. The client side is covered by the
909-suite run and the API fuzz against the real server; `master`'s client tests were not overlaid
because Phase 7 deliberately replaced their hand-rolled reference model with the generic harness.
Verdict: wire- and storage-compatible with the pre-extraction system, and a future merge carries
no `master`-side sync changes to reconcile.

### Final shape — how the engine works and how the apps configure it

The library is `@keres/charon` plus one Drizzle adapter package per dialect
(`charon-drizzle-sqlite` / `-postgres` / `-mysql`, the latter two new surface). The core has no
database and no HTTP: it speaks `SyncOperation` values through ports — `EntityStore`,
`OperationLogPort` (client journal), `ServerOperationLogPort`, `TransportPort`, `PolicyPort`,
`ScopeDirectoryPort`, `TransactionRunner`, `WireCodec`. `ClientSyncEngine` runs per-scope cycles:
push the local journal (validate each operation, fold duplicates and route paths, mark applied or
record conflicts), pull since the scope cursor (prepare each remote operation, apply through the
entity handlers, publish applied batches to the app), advance the extras cursors (favorites
fingerprint/public favorites), then reconcile media. `ServerSyncService` composes `PushService`
(per-operation transaction: policy and hooks, OCC-guarded write through the entity handler,
journal append with the scope-counter version, idempotent replay detection), `PullService`
(paged reads with visibility and host extras) and `OperationLogService` (sanitised payloads,
ULID ids). Storage is one adapter implementing the entity-store, journal and transaction ports
over the host's own tables; the wire is the default JSON identity unless a `WireCodec` (the zod
one in `@keres/charon/codec/zod`) maps it.

Configuration is composition, not subclassing. The client builds one `SyncEngineService`
(`apps/client/src/services/sync/appSyncEngine.ts`) from injected factories — entity handlers from
`registerClientSyncHandlers`, conflict service, notifier, event bus, token provider, HTTP client
factory, server service, story-transfer functions — bound with `bindDatabase` and activated per
story via `activateStory`; the Keres bindings (shared-schema validation, duplicate/route-path
folds, protected-field stripping, arranged writes) live in `clientSyncAdapters.ts` and are passed
as strategy options to the generic push/pull. The API builds one `SyncService`
(`apps/api/src/services/sync/SyncService.ts`): handlers from `registerApiSyncHandlers` over the
entity registry, the dialect-selected adapter via `chooseDB`/`apiSyncAdapter`, the policy and
scope-directory ports, push hooks for plan ceilings and natural-key twins, pull extras for
favorites; the sync routes decode/encode through `keresServerWireCodec`, gate on the announced
protocol version, and translate scope errors to 404/403. A new host adopts the same shape: pick an
adapter (memory for tests), register entities, wire policy/scope/transport, and reuse the
conformance and convergence suites in `@keres/charon/testing` to prove the wiring.

---

## 13. File-by-file mapping

### Client

| Current | New home |
| --- | --- |
| `SyncEngineService.ts` | `packages/charon/client/ClientSyncEngine.ts` |
| `SyncScheduler.ts` | `packages/charon/client/Scheduler.ts` + `core/backoff.ts` |
| `SyncPush.ts` | `packages/charon/client/Push.ts` |
| `SyncPull.ts` | `packages/charon/client/Pull.ts` |
| `SyncPullApply.ts` | `packages/charon/client/Apply.ts` |
| `syncPure.ts` | `packages/charon/core/` |
| `syncUtils.ts` (`recordLocalOperation`, trim, lock) | `packages/charon/client/` |
| `syncUtils.ts` (`assertStoryIsWritable/Owned`) | `apps/client` (policy adapter) |
| `SyncConflictService.ts` (generic half) | `packages/charon/client/ConflictCoordinator.ts` |
| `SyncConflictService.ts` (clones, route path, events) | registry `conflict` entries + `apps/client` adapters |
| `SyncMedia.ts` | `packages/charon/ports/MediaPort.ts` + `apps/client` adapter |
| `SyncNotifier.ts` / `syncEvents.ts` | `ports/NotifierPort.ts` + `apps/client` adapter |
| `SyncContext.ts` | replaced by constructor-injected ports + registry |
| `entityTableRegistry.ts` | folded into the client registry + SQLite adapter bindings |
| `registerClientSyncHandlers.ts` + handler map | folded into the client registry |
| `appSyncEngine.ts` | stays: composition root |
| `StoryTransfer.ts` | stays: Keres transfer, not generic sync |
| concrete `*ClientSyncHandler.ts` | stay: Keres entity methods used by registry entries |

### API

| Current | New home |
| --- | --- |
| `SyncService.ts` | `packages/charon/server/ServerSyncService.ts` (facade only) |
| `SyncPushService.ts` | `packages/charon/server/PushService.ts` |
| `SyncPullService.ts` | `packages/charon/server/PullService.ts` |
| `SyncOperationLogService.ts` | `packages/charon/server/OperationLogService.ts` + adapter |
| `SyncPushIdempotency.ts` / `pushEnvelope.ts` | `packages/charon/server/` |
| `SyncHistoryCompaction.ts` (planner) | `packages/charon/core/compaction.ts` |
| `SyncHistoryCompaction.ts` (DB loop, policy) | `packages/charon/server/HistoryCompaction.ts` + registry rules |
| `pushPolicy.ts` (throttle) | `packages/charon/server/HistoryCompaction.ts` (configurable) |
| `BaseSyncEntityHandler.ts` (generic mechanics) | `packages/charon/server/EntityHandler.ts` |
| `BaseSyncEntityHandler.ts` (Keres rules) | registry entries in `apps/api/src/services/entity-sync-handlers/` |
| `ApiEntityTableRegistry.ts` | folded into the API registry + adapter bindings |
| concrete `*SyncHandler.ts` | stay: Keres registry entries |
| `publicFavoriteRepair.ts`, `arrangedRanks.ts` | stay |
| `RealtimeSessionService.ts` | stays (optional transport bridge) |
| `sync.route.ts` | stays: Elysia/JWT/rate limit |
| `getReadRole` + `publicFavorites` snapshot + `favoritesFingerprint` | stays: produced as pull `extras`, mapped by the Keres v1 codec |
| `getStoriesWithLastOperationVersionForUser` (`pullpreviews`) | stays: implements `ScopeDirectoryPort` |
| `storyPermissionService` (push/pull authorization) | stays: implements `PolicyPort` |
| `story_permissions`, `story_invitations`, `story_publications`, `users` | stay: host-only tables, never registered as sync entities |
| `apps/api/src/db/schema` (dialect switch) | stays host code: either the shared `columns.ts` kit or `db/{postgres,sqlite,maria}/entities`, plus `db/chooseDB.ts` |

### Shared

| Current | New home |
| --- | --- |
| `schemas/sync/SyncSchemas.ts` (generic types) | `packages/charon/protocol/` |
| `schemas/sync/SyncSchemas.ts` (Keres zod schemas) | stays in `@keres/shared`, wraps the generic types |
| `rules/syncConflict.ts` | `packages/charon/core/conflict.ts` |
| `metadata/SyncProtocol.ts`, `ReleaseVersions.ts` | stay: Keres protocol gating |

Dependency direction after extraction: `@keres/shared → @keres/charon` (types only);
`@keres/charon` never imports `@keres/shared`. This is the one-way link accepted in decision 14.

---

## 14. Database portability: one composition file, native tables

This is the most important part of the revision. The requirement is:

> Change only `chooseDB.ts` and the `entities/` folder (`postgres/entities` → `maria/entities`),
> keep the rest of the code untouched, and do not download another dialect's libraries.

### 14.1 Why the adapter is per dialect while the schema can stay shared

Drizzle's dialects differ at the query-builder level:

| Concern | Postgres | SQLite | MySQL/MariaDB |
| --- | --- | --- | --- |
| Table type | `PgTable` | `SQLiteTable` | `MySqlTable` |
| Returning | `RETURNING *` | `RETURNING *` (recent SQLite) | no `UPDATE ... RETURNING` in MySQL; `affectedRows` + re-read |
| Upsert | `ON CONFLICT` | `ON CONFLICT` | `ON DUPLICATE KEY` |
| JSON | `jsonb` | text/JSON | JSON |
| Booleans | native | integer | tinyint |
| Timestamps | `timestamptz` | text/integer | datetime |
| Transactions | async | sync or async driver | async |
| Migrations | pg-kit | sqlite-kit | mysql-kit |

A single adapter that hides all of that becomes an ORM, and the leak shows up in the first
`RETURNING` or transaction difference. **The port is the unification point, not Drizzle.** Each
dialect gets a small adapter that implements the same port; the conformance suite proves they
behave identically.

**Two different unifications — only one is impossible.** The table above describes the *query*
layer. The *schema* layer is a separate question:

| Layer | Can it be shared? | Why |
| --- | --- | --- |
| Table definitions / DDL | **Yes — Keres already does it.** `apps/api/src/db/schema/columns.ts` picks `pgTable` or `sqliteTable` from `DATABASE_DRIVER`, and maps `jsonb`→`text({mode:'json'})`, native enum→text+union, `timestamptz`→`timestamp_ms`, boolean→integer. One logical schema, two migration folders (`drizzle/`, `drizzle-sqlite/`). | DDL is declarative; the column modes make the inferred JS types identical on both sides. |
| Query/adapter runtime | **No.** `RETURNING`, upsert syntax, `affectedRows`, transaction semantics and raw SQL differ. | Hence one adapter per dialect. |

So the plan does **not** forbid a shared schema, and it does not ask the library to own one. A host
may keep a single `entities/` folder with a dialect kit like `columns.ts`, or split into
`postgres/entities` / `maria/entities`; both still swap through `chooseDB.ts`. MySQL is where the
cast gets thin (no `RETURNING`, `datetime` precision, JSON and enum differences): if a third branch
starts to leak, use a `maria/entities` folder — the plan allows both shapes.

**Who declares what.** The library never declares a table and never imports a driver:

| Who | Imports at runtime | Declares |
| --- | --- | --- |
| Host (`apps/api`, `apps/client`) | `drizzle-orm/pg-core` (or sqlite/mysql), and `pg` / `mysql2` / `@libsql/client` inside its `client.ts` | every table — with `jsonb`, `pgEnum`, GIN/partial indexes, generated columns — the `db` instance, and `chooseDB.ts` |
| Adapter (`@keres/charon-drizzle-*`) | `drizzle-orm` root (`eq`, `and`, `sql`) plus `import type { PgTable }` | nothing: it receives the host's `db` and table map |
| Core (`@keres/charon`) | nothing external | nothing |

**JSONB, concretely.** `boards.content` is `json('content')`; on Postgres that is a real `jsonb`
column, with its operators and indexes, and on SQLite it is serialized text. The adapter passes the
JS object to `db.insert(...).values(row)` / `db.update(...).set(changes)` and gets a parsed object
back; it never converts JSON itself. The engine compares values structurally (the
`syncValuesMatch` semantics), so key order and `jsonb` normalization cannot create false conflicts.

**Type-only imports are the "header".** `import type { PgTable } from 'drizzle-orm/pg-core'` is
erased at compile time (`verbatimModuleSyntax` is on in `apps/api`), so the adapter needs no `.d.ts`
stub and no driver. A hand-written header cannot replace runtime builders (`pgTable`, `jsonb`),
which only the host needs. `drizzle-orm` is one package: `pg-core`, `sqlite-core` and `mysql-core`
are subpaths, not separate downloads. What isolation must actually prevent is the **driver**
(`pg`, `mysql2`, `@libsql/client`) and, on React Native, unused dialect code in the bundle — the
client is SQLite-only and never imports `pg-core`.

### 14.2 The adapter family

| Package | Drizzle entry point | Host driver (owned by the host) |
| --- | --- | --- |
| `@keres/charon-drizzle-sqlite` | `drizzle-orm/sqlite-core` | `expo-sqlite`, `@libsql/client`, `better-sqlite3` |
| `@keres/charon-drizzle-postgres` | `drizzle-orm/pg-core` | `pg`, `postgres` |
| `@keres/charon-drizzle-mysql` | `drizzle-orm/mysql-core` | `mysql2` (MySQL and MariaDB) |

Each package:

- peers on `drizzle-orm` and `@keres/charon`;
- accepts an existing Drizzle database instance (it never creates a connection);
- declares **no database driver**;
- exports the same factory shape (`create<Dialect>SyncAdapter`);
- passes the shared conformance suite.

Because the driver is the host's, installing the Postgres adapter cannot pull `mysql2`, and
installing the MySQL adapter cannot pull `pg`. Installing `@keres/charon` pulls neither. The adapter
itself imports no driver at all — only `drizzle-orm` runtime helpers and dialect types.

**Host-side isolation needs one more step.** Today `apps/api/src/db/index.ts` statically imports
`pg` and `@libsql/client` at the top, so a Postgres deployment still loads both drivers. After the
split, each driver import must live inside its own `postgres/client.ts` / `sqlite/client.ts` /
`maria/client.ts`, and `chooseDB.ts` must select one. A static `chooseDB.ts` that imports all three
clients would recreate the problem; either the deployment build aliases `chooseDB` to one
implementation, or `chooseDB.ts` uses a dynamic import for the chosen dialect. The library guarantee
is per adapter; the host guarantee is per build.

Status after Phase 3 (2026-12-11): still pending on the host side — `apps/api/src/db/index.ts`
still statically imports `pg` and `@libsql/client`, and `apps/api/src/db/chooseDB.ts` statically
imports both adapter packages. The library guarantee (per adapter) holds; the host guarantee (per
build) remains open follow-up work, not a Phase 3 exit criterion.

### 14.3 The `chooseDB.ts` pattern

Host structure:

```
apps/api/src/db/
├── chooseDB.ts              # the only dialect-aware file
├── postgres/
│   ├── client.ts            # creates the pg Drizzle instance
│   ├── entities/            # Drizzle pg tables
│   └── migrations/
├── sqlite/
│   ├── client.ts            # creates the libSQL/Drizzle instance
│   ├── entities/
│   └── migrations/
└── maria/
    ├── client.ts            # creates the mysql2/Drizzle instance
    ├── entities/
    └── migrations/
```

All of these folders are **host code**. The library never imports them. `tables:` is only a map
from logical entity name to whatever table object the host declared — so a `jsonb`, an enum or a
partial index is just the host's DDL, untouched by the adapter.

A host that already has one shared schema (Keres' `columns.ts`, which covers Postgres and SQLite
today) does not need three folders: it keeps one `entities/` and points `tables` at it. `chooseDB.ts`
still selects the adapter and the `db` instance. The folder split is for dialects whose column
builders diverge enough that the shared kit becomes a cast, which is the expected case for MySQL if
it is added later.

Keres exercised this option in Phase 3 (2026-12-11): one `db/schema/` kit parameterized by
`DATABASE_DRIVER`, with `chooseDB.ts` selecting only the adapter. The revisit trigger is the same
one named above — a dialect whose column builders diverge (expected for MySQL) or Postgres-only DDL
(GIN/partial indexes, generated columns) that the kit cannot express without casts.

Postgres `chooseDB.ts`:

```ts
import { createPostgresSyncAdapter } from '@keres/charon-drizzle-postgres';
import { db } from './postgres/client';
import * as entities from './postgres/entities';

export const syncAdapter = createPostgresSyncAdapter({
  db,
  /** Logical entity name -> Drizzle table. The adapter reads the conventional columns. */
  tables: {
    Chapter: entities.chapters,
    ScenePage: entities.scenePages,
    Favorite: entities.favorites,
    // ...
  },
  operationLog: entities.operationLog,
  conflicts: entities.syncConflicts,
  checkpoints: entities.syncCheckpoints,
});
```

MariaDB `chooseDB.ts` (the whole swap):

```ts
import { createMysqlSyncAdapter } from '@keres/charon-drizzle-mysql';
import { db } from './maria/client';
import * as entities from './maria/entities';

export const syncAdapter = createMysqlSyncAdapter({
  db,
  tables: {
    Chapter: entities.chapters,
    ScenePage: entities.scenePages,
    Favorite: entities.favorites,
    // ...
  },
  operationLog: entities.operationLog,
  conflicts: entities.syncConflicts,
  checkpoints: entities.syncCheckpoints,
});
```

Everything downstream imports `syncAdapter` and the logical entity names:

```ts
// apps/api/src/services/sync/syncRegistry.ts — dialect-neutral, never changes on a swap
import { createEntityRegistry, defineEntity } from '@keres/charon/server';
import { syncAdapter } from '@/db/chooseDB';
import { chapterSchema, scenePageSchema, favoriteSchema } from './entitySchemas';

export const syncRegistry = createEntityRegistry([
  defineEntity({ name: 'Chapter', store: syncAdapter.entityStore('Chapter'), schema: chapterSchema }),
  defineEntity({ name: 'ScenePage', store: syncAdapter.entityStore('ScenePage'), schema: scenePageSchema, compaction: { tier: 'heavy' } }),
  defineEntity({ name: 'Favorite', store: syncAdapter.entityStore('Favorite'), schema: favoriteSchema, compaction: { partitionBy: ['userId'] } }),
]);
```

The adapter resolves `tables[name]`, uses the conventional column names (`id`, `version`,
`scopeId`/`storyId`, `userId`, `isDeleted`, `deletedAt`, `createdAt`, `updatedAt`) and accepts a
per-entity override when a table deviates. The engine never sees a table object.

**Acceptance test:** a CI job runs the API sync suite with `chooseDB.ts` pointed at Postgres and
again with it pointed at SQLite, and the adapter contract suite runs against all three dialects. If
both pass, the swap is real, not aspirational.

### 14.4 Migrations

Migrations stay host-owned, one output folder per dialect (`drizzle/` + `drizzle.config.ts` for
Postgres, `drizzle-sqlite/` + `drizzle.sqlite.config.ts` for SQLite, a third pair for MySQL if
added), generated from whichever schema layout the host chose. `chooseDB.ts` (or the boot script)
selects the runner and the folder. The sync library publishes reference DDL for the operation log,
conflicts and checkpoints, but does not run migrations and does not generate the host's.

### 14.5 Conformance suite

`@keres/charon/testing` exports contract suites:

```ts
runEntityStoreContractTests({ name: 'postgres', createStore });
runOperationLogContractTests({ name: 'postgres', createLog });
runTransactionContractTests({ name: 'postgres', createTransaction });
```

Each adapter package runs them in its own test file, against a disposable database (Docker for
Postgres/MySQL, temp file or memory for SQLite). This is how three independent adapters stay
behaviourally identical without a universal query builder. It also catches the exact dialect
differences that made the previous unification attempt fail.

### 14.6 Deferred: optional codegen for the three entity folders

**Decision: not part of this effort.** The three `entities/` folders start hand-written. The plan
leaves room for a generator later if maintaining three copies becomes painful; it is not a
prerequisite and no phase depends on it. Any generator is **host tooling** (`scripts/`), emitting
host table files; it is not part of `@keres/charon` and does not define tables on the library's behalf.

Maintaining three Drizzle schemas is real work, so the future option is:

1. A dialect-neutral logical model (`db/model.ts`) describing tables and columns.
2. A small `scripts/generate-entities.ts` emitting `postgres/entities`, `sqlite/entities` and
   `maria/entities` with the dialect-specific column helpers.
3. Generated files are never edited by hand, matching the repository's existing generated-index
   convention.

This is optional and can be added after the adapter family is stable. The swap works without it;
the generator only reduces maintenance.

### 14.7 What the sync library does not solve

The port makes the **sync path** portable. The rest of the host application (queries, reports,
admin) still uses Drizzle directly and is the host's responsibility. The same `chooseDB.ts` pattern
can be extended to the host's repositories, but that is a separate refactor. The plan's guarantee
is: the sync engine, registry and handlers do not change when the dialect changes.

---

## 15. Testing strategy

- **Pure core:** unit tests for OCC, conflict classification, contested fields, compaction
  planning, backoff math, ordering and cursor validation. Target 100% on `core/`.
- **Registry:** duplicate names, missing entities (`assertComplete`), default rules and partition
  keys. `assertComplete` is fed the host's syncable set, so `User`/`OperationLog` and host-only
  tables are never expected.
- **Non-entity state:** a pull whose `extras` carry `role`/`publicFavorites`/`favoritesFingerprint`
  writes `stories.myRole` and imports the snapshot without creating an operation; a payload that
  tries to set `myRole`, `lastServerSyncedLog` or Gallery transfer state is dropped; the favourites
  cursor (`lastPublicFavoriteVersion`) round-trips independently of the operation cursor.
- **Port contract suites:** one shared suite per port, run against every adapter (in-memory,
  SQLite, Postgres, MySQL/MariaDB). This is the main defence against a leaky abstraction and the
  proof that the dialect swap is real.
- **Application use cases:** push/pull/apply/scheduler tests with fake ports and a fake clock. No
  real timers, no sleeps.
- **Compaction:** planner invariants (never creates/deletes, never crosses entity/partition,
  keeps max version), crash-safety (rewrite before delete, rerun), and policy selection by
  registry (heavy tier, favourite partition). Run against every adapter.
- **Codec:** golden fixtures for the canonical wire and the Keres v1 wire; contract tests for
  `encodeOperation`/`decodeOperation`/`encodePush`/`decodePush` and the pull pair with `extras`; a
  Tier 1 example in the docs.
- **Convergence fuzz:** the generic harness in `testing/` plus the Keres entity matrix. Every new
  synced entity is modelled; the fuzz asserts that N devices replaying the same operation set
  converge regardless of order, including conflicts, duplicates, tombstones and squash.
- **Failure-mode mapping:** every entry in `charon-failure-modes.md` points at a package test (core
  mechanism) or a host test (policy/entity rule).
- **Distribution smoke test:** `npm pack` → install the tarball in a scratch project (or
  `examples/todo`) → run a push/pull cycle with the memory adapter.
- **Coverage:** keep the existing floors per workspace and add floors for the sync family
  (proposal: core/registry 95%, client/server 90%, adapters 85%). Update `testing.md`,
  `scripts/coverage-thresholds.json` and `scripts/test-report.ts` in the same change.

---

## 16. Risks and open questions

### Risks

| Risk | Mitigation |
| --- | --- |
| The DB port grows into an ORM. | Keep it to ~10 domain operations; reject any method that exposes SQL concepts. Contract tests per adapter. |
| The three adapters drift. | Shared conformance suite run in each adapter package and in CI. |
| The dialect split duplicates entity schemas. | Start with explicit folders; codegen is deferred (§14.6) and can be added later only if the drift hurts. |
| The `chooseDB.ts` swap is not actually one file. | Acceptance test: CI runs the same suite against two dialects by changing only `chooseDB.ts` + folder. |
| Behaviour drifts during the move. | Strangler phases, re-export shims, golden wire fixtures, existing suites as acceptance tests. |
| Policy leaks into the library. | The registry and `PolicyPort` are the only seams; an architecture test forbids story/tier/favourite symbols under `packages/charon`. |
| The registry becomes a god object. | Each definition holds methods, not state; validation lives in `createEntityRegistry`; entity-specific code stays in the host. |
| A host registers a table that never syncs, or forgets a synced one. | `assertComplete` is fed the host's `syncable` set, not its table list; `syncable: false` and host-only tables have no definition and no port. |
| Pull `extras` grow into a second, undocumented protocol. | They are typed per host, mapped only by the codec, applied by one host hook, and covered by golden fixtures; the engine never reads them. |
| Timers/clocks make tests flaky. | Inject `ClockPort`, `TimerPort`, `IdPort`; no `Date.now()`/`setTimeout` in the package except in default adapters. |
| Coverage floors drop. | Treat the floors as a release gate; phase 4/5 acceptance includes `test:report`. |
| Publication breaks workspace consumers. | Source-mode manifest during incubation; `npm pack` smoke test; `publishConfig` validated in phase 8. |
| Package consumed as source breaks Metro/web. | Follow `@keres/shared` exactly: source entry points, no Node built-ins in core. |

### Open questions

Every question from the previous review is resolved in §3 (adapter naming, codegen, lockstep
release, compaction trigger). Two design points remain, and neither blocks phase 0:

1. **Generic wire v2 timing.** The recommendation is canonical wire + default codec now, Keres v1
   codec for compatibility, generic v2 after publication (§9.4). No current consumer needs v2
   earlier.
2. **Scheduler embeddings.** The default is a separate `client/Scheduler` that the engine can run
   without, for CLI/worker hosts. Confirm no Keres host wants the scheduler fused into the engine.

The deferred codegen (§14.6) is a future maintenance option, not an open decision.

---

## 17. Definition of done

- `packages/charon` exists with zero runtime dependencies and the `client`/`server`/`testing`
  entry points; the three adapter packages exist with `drizzle-orm` as a peer and no DB driver.
- `@keres/charon` contains no import of `apps/*`, `@keres/shared` (except as a consumer relation in
  the other direction), `drizzle-orm`, `zod`, HTTP, `fs` or timers (except in explicit adapter
  subpaths).
- The client and API sync engines run entirely through the registry and ports; the only direct
  Drizzle calls left in the sync path are inside adapter packages.
- Every synced entity is registered once and `assertComplete` guards coverage. Non-synced tables
  (`User`, `OperationLog`, `story_permissions`, `story_invitations`, `users`, …) are correctly
  absent, and the engine tables are adapter-owned.
- Role and public favourites still arrive on pull, are applied by the host, and never enter the
  operation log; local-only columns (`myRole`, `lastServerSyncedLog`, Gallery transfer state) are
  never overwritten by a payload.
- Compaction is planned and executed by the engine, configured per entity and by environment; no
  entity name is hardcoded in the algorithm. The default trigger is `after-push` with a one-hour
  throttle, unchanged from today and overridable by settings.
- The host owns every table definition, driver import and migration, including `jsonb`, enums and
  indexes; the adapter packages declare no table, create no connection, ship no driver and import
  dialect packages only as types.
- **The dialect swap is proven:** changing `chooseDB.ts` and the `entities/` folder, with no other
  change, runs the same sync suite against Postgres and SQLite (and the adapter contract suite
  against MySQL/MariaDB).
- Installing the Postgres adapter does not install the MySQL adapter or `mysql2`, and vice versa.
- The deployed wire is unchanged; golden fixtures match. A greenfield host needs no codec.
- Every failure mode in `charon-failure-modes.md` maps to a test that runs in CI.
- The convergence fuzz runs against the in-memory adapter and at least one real adapter, and every
  registered entity is modelled.
- Coverage floors are met, and the sync family has its own documented floors.
- A new host can adopt the library by registering entities and implementing the ports; the
  in-memory example is under ~150 lines.
- `npm pack` produces a clean artifact; an external scratch project installs it and runs a
  push/pull cycle.
- The core and the three adapter packages are published in lockstep, with each adapter pinning the
  matching `@keres/charon` version.
- The packages are registered in `scripts/lib/packages.ts`, `knip.json`,
  `scripts/test-report.ts`, `scripts/coverage-thresholds.json` and the CI matrices.
- Docs updated: `file_structure.md`, `project_plan.md`,
  `conflict_resolution_client_strategy.md`, `charon-failure-modes.md`, `testing.md`,
  `adding_an_entity.md`.

---

## 18. References

- Hexagonal architecture / ports and adapters, dependency rule:
  <https://generalistprogrammer.com/tutorials/hexagonal-architecture-complete-guide>
- Offline-first push/pull design (idempotent operations, server cursor, tombstones):
  <https://www.endurancesoftwares.com/blog/react-native-offline-first-sync-architecture-guide-2026>
- Sync-engine landscape (Replicache/Zero, ElectricSQL, PowerSync, Triplit):
  <https://dev.to/jasondevlab/electricsql-vs-powersync-vs-zero-vs-triplit-every-one-of-these-sync-engines-has-already-reinvented-3342>
- Node.js data-access libraries compared (Drizzle, Knex, MikroORM):
  <https://www.prisma.io/dataguide/database-tools/top-nodejs-orms-query-builders-and-database-libraries>
