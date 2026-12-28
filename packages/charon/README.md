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
5. Wire one `ClientSyncEngine` per device and one `ServerSyncService` on the server.

A complete, runnable minimal host lives in [`examples/todo`](examples/todo): two devices, one
entity, the in-memory adapters. It shows the whole wiring surface: bind the database,
activate the scope, then `syncScopeNow(scopeId)` per cycle.

## Roles

A scope's policy port resolves the caller's role (`owner`, `writer`, `reader`, or host-defined
strings). Roles guard writes, not reads: **any member role — including `reader` — may pull**,
so a read-only collaborator always receives updates. Pushes are where the role bites: a
`reader`'s mutations are refused as `unauthorized`, unless the entity handler opts in per
operation (comments, reactions) by returning `allowsReaderWrite: true` for its policy
context. Any other role the host defines may push, and is refused only by handler policy. The role a pull carries back is persisted
on the device (`myRole`) and surfaced through the `scope_role_changed` event, so the host UI
can disable editing affordances without re-asking the server.

Hosts that need finer roles opt in through `resolveCapabilities` on the policy port: per-entity
`read` grants (`all`/`own`/`none`/id allowlist) narrow every pull page — main and extras —
inside the log query, and per-entity `write: false` refuses pushes as `permission_revoked`,
which the client settles by discarding the local operations rather than resending them.
Capabilities are re-resolved inside the push transaction, so a downgrade landing mid-batch
still stops the write; conflicts never echo a row the caller's grants hide. Absent capabilities,
the legacy role rule above governs unchanged. The `epoch` field bumps on every grant change:
clients that track it can reconcile newly visible rows (whose operations their cursor already
skipped) and purge newly hidden ones — both stay host policy, delivered through pull extras.

## Security contract

The engine authenticates nobody. Everything it trusts arrives through ports, and the host
owns the edge around it:

- **Authenticated principals only.** The `userId` and `scopeId` a host passes to push/pull must
  come from its own authenticated session, never from the request body. The wire's
  `originatingUser` field is client-supplied and ignored on the server; the operation log
  records the authenticated `userId` the host passed in. Authenticate before calling the
  engine (401/403 at your HTTP layer), serve over TLS, and rate-limit per principal yourself.
- **Batch and page ceilings.** The server refuses a push batch over `maxBatchSize` (default
  `MAX_SYNC_BATCH_SIZE`) whole, with `PushBatchTooLargeError` before any write, and caps pull
  pages at `batchSize`. HTTP body-size limits remain the host's.
- **Handler obligations.** `belongsToScope` is required — a handler without it is refused
  fail-closed, and rows of other scopes are never echoed in conflicts. Handlers validate
  payloads themselves (the engine validates envelopes, not entity fields), stamp the scope
  column from the write context rather than the payload, and `sanitizePayloadForLog` must
  never relay client-supplied identity: force the acting user's id server-side wherever a
  payload names its author.
- **Visibility is per entity type or row set, never per field.** Pull visibility rules hide every
  row of a named entity type, restrict a type to the reader's own rows, or allowlist specific
  rows; there is no per-field redaction on pull. A field a scope member must not see must never
  enter the operation log — sanitize at write time. The same narrowing suppresses conflict
  snapshots (`serverEntity`, `changedFields`) for rows the caller cannot read.
- **Revocation is prospective.** Losing a role (`readRole` → `null`) stops future push and
  pull; data already pulled onto a device stays there. Wiping local state on account or scope
  switches is the host's job, and client sync state is keyed by scope only — isolate the local
  database per account on shared devices.

## Column names

Entity tables follow four conventions — an id, a scope link, an OCC `version` and an
`isDeleted` tombstone — but the JS key of each is the host's choice. The Drizzle adapters
default to `id` / `scopeId` / `version` / `isDeleted` / `deletedAt` and accept per-entity
overrides (`entities: { Todo: { columns: { scopeId: 'storyId', version: 'rev' } } }`); the
client engine takes the same host name through its `scopeColumnName` option, which it uses
when stripping the scope column from wire payloads and writing it into applied creates.
Operation-log and scope-counter columns are always declared as Drizzle column objects, so
their names were never the library's to choose.

## Extras beyond operations

Pulls may carry host data beside the operations — a role read, a public snapshot, a roster
fingerprint that lets the server skip re-sending rows the client already holds. The pull plan
can also carry visibility rules restricting named entity types to the reader's own rows,
applied in the log query before the page limit. The engine
treats extras as opaque: the host shapes them (`buildRequestExtras`), reads them back
(`readRoleFromExtras`, `importPullExtras`) and decides when a fingerprint is worth computing
(`extrasFingerprint`). The second pull cursor that tracks the extras stream is persisted as
the scope state's `extrasCursor`; what the stream contains is entirely the host's affair.

## Reference DDL

The host owns every table and migration; the adapters declare no table. The shapes below are
the columns the ports read and write (Postgres flavour; SQLite and MySQL equivalents are in
the adapter READMEs).

Server operation log — one row per accepted operation, versioned per scope:

```sql
CREATE TABLE operation_logs (
  id                    TEXT PRIMARY KEY,
  scope_id              TEXT NOT NULL,          -- the scope id column (name is the host's choice)
  user_id               TEXT NOT NULL,
  operation_version     INTEGER NOT NULL,       -- scope-local sequence, assigned by the adapter
  operation_type        TEXT NOT NULL,          -- 'create' | 'update' | 'delete'
  entity_type           TEXT NOT NULL,
  entity_id             TEXT NOT NULL,
  payload               JSONB NOT NULL,         -- sanitized payload the handler logged
  entity_version        INTEGER,                -- entity version after the operation
  client_operation_id   TEXT,                   -- idempotency key from the pushing client
  created_at            TIMESTAMPTZ NOT NULL,
  UNIQUE (scope_id, operation_version),
  UNIQUE (scope_id, client_operation_id)
);
CREATE INDEX operation_logs_scope_version ON operation_logs (scope_id, operation_version);
```

Scope counter — the adapter increments this row to mint scope-local versions; an append for a
scope with no row is refused (`ScopeNotFoundError`):

```sql
CREATE TABLE scopes (           -- the host's scope table; these two columns are what sync needs
  id                    TEXT PRIMARY KEY,
  last_operation_log    INTEGER NOT NULL DEFAULT 0
);
```

Checkpoints — optional, one row per scope holding the engine's cursor fields:

```sql
CREATE TABLE sync_checkpoints (
  scope_id              TEXT PRIMARY KEY,
  last_operation_version INTEGER NOT NULL DEFAULT 0,
  extras_cursor         INTEGER NOT NULL DEFAULT 0
);
```

Client-side tables (the host's local database) hold three things: the operation journal
(locally recorded operations with `is_synced`, `server_operation_version` and
`conflict_state` columns), per-scope sync state (`lastServerSyncedLog` cursor, extras cursor,
the user's role), and pending conflicts (entity, local operation ids, server values and
version, reason, message). `@keres/charon/adapters/memory` implements the same shapes in memory
for tests and toys.

Entity tables follow the engine's conventions: `id`, the scope column (`scopeId` by default),
`version` (OCC, bumped by the store on every guarded write), `isDeleted` / `deletedAt`
(tombstones), `createdAt` / `updatedAt`.

## Licence

MPL-2.0. See `LICENSE`.
