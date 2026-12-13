# `@keres/charon`

Offline-first synchronization engine: optimistic concurrency control, a per-scope operation
log, conflict classification with details for review screens, pull cursors and history
compaction. Hexagonal by construction — the engine speaks only ports (storage, transport,
policy, ids, clocks), so it runs over any database and any network.

**Zero runtime dependencies.** `zod` appears only as an optional peer of the opt-in
`@keres/charon/codec/zod` helper. The core imports no Node APIs, no database driver, no HTTP
client and no framework: the same code runs in browsers, React Native and servers.

## Install

```sh
npm install @keres/charon
# plus one adapter for your database:
npm install @keres/charon-drizzle-postgres   # or -sqlite / -mysql
```

The adapters are published in lockstep at matching versions; each pins the matching
`@keres/charon` version as a peer.

## Entry points

| Subpath | Contents |
| --- | --- |
| `@keres/charon` | Protocol types, registry, core algorithms (conflict rules, compaction planner, backoff, pull masking), ports, the default JSON wire codec. |
| `@keres/charon/client` | The client engine: push/pull cycles, pull apply, conflict coordinator, scheduler. |
| `@keres/charon/server` | The server services: push/pull, operation log, idempotency, history compaction, conflict details. |
| `@keres/charon/adapters/memory` | In-memory reference adapters (server log, entity store, client database) for tests, toys and examples. |
| `@keres/charon/adapters/http` | Optional fetch-based HTTP transport. |
| `@keres/charon/codec/zod` | Opt-in zod-backed wire codec helper (`createZodWireCodec`). Requires the optional `zod` peer. |
| `@keres/charon/testing` | Conformance suites and the convergence harness (`ReferenceSyncServer`, devices, seeded fuzz) for adapter and host tests. |

## Adopting it in a host

1. Create the tables (reference DDL below) and install one adapter package.
2. Declare your entity tables and build the adapter in one composition file.
3. Register entities with `createEntityRegistry` and implement one server handler per entity
   (the generic mechanics in `createEntityMechanics` cover plain CRUD + OCC).
4. Use `defaultJsonWireCodec` with the HTTP transport, or write a codec (the zod helper or a
   small field mapping) when your server must keep an existing wire.
5. Wire `createClientSyncEngine` on devices and `createServerSyncService` on the server.

A complete, runnable minimal host lives in [`examples/todo`](examples/todo): two devices, one
entity, the in-memory adapters, about 150 lines of host code.

## Reference DDL

The host owns every table and migration; the adapters declare no table. The shapes below are
the columns the ports read and write (Postgres flavour; SQLite and MySQL equivalents are in
the adapter READMEs).

Server operation log — one row per accepted operation, versioned per scope:

```sql
CREATE TABLE operation_logs (
  id                    TEXT PRIMARY KEY,
  story_id              TEXT NOT NULL,          -- the scope id column (name is the host's choice)
  user_id               TEXT NOT NULL,
  operation_version     INTEGER NOT NULL,       -- scope-local sequence, assigned by the adapter
  operation_type        TEXT NOT NULL,          -- 'create' | 'update' | 'delete'
  entity_type           TEXT NOT NULL,
  entity_id             TEXT NOT NULL,
  payload               JSONB NOT NULL,         -- sanitized payload the handler logged
  entity_version        INTEGER,                -- entity version after the operation
  client_operation_id   TEXT,                   -- idempotency key from the pushing client
  created_at            TIMESTAMPTZ NOT NULL,
  UNIQUE (story_id, operation_version),
  UNIQUE (story_id, client_operation_id)
);
CREATE INDEX operation_logs_scope_version ON operation_logs (story_id, operation_version);
```

Scope counter — the adapter increments this row to mint scope-local versions; an append for a
scope with no row is refused (`ScopeNotFoundError`):

```sql
CREATE TABLE stories (          -- the host's scope table; these two columns are what sync needs
  id                    TEXT PRIMARY KEY,
  last_operation_log    INTEGER NOT NULL DEFAULT 0
);
```

Checkpoints — optional, one row per scope holding the engine's cursor fields:

```sql
CREATE TABLE sync_checkpoints (
  scope_id              TEXT PRIMARY KEY,
  last_operation_version INTEGER NOT NULL DEFAULT 0,
  last_public_version   INTEGER NOT NULL DEFAULT 0
);
```

Client-side tables (the host's local database) hold three things: the operation journal
(locally recorded operations with `is_synced`, `server_operation_version` and
`conflict_state` columns), per-scope sync state (`lastServerSyncedLog` cursor, extras cursor,
the user's role), and pending conflicts (entity, local operation ids, server values and
version, reason, message). `@keres/charon/adapters/memory` implements the same shapes in memory
for tests and toys.

Entity tables follow the engine's conventions: `id`, the scope column (`storyId` by default),
`version` (OCC, bumped by the store on every guarded write), `isDeleted` / `deletedAt`
(tombstones), `createdAt` / `updatedAt`.

## Licence

MPL-2.0. See `LICENSE`.
