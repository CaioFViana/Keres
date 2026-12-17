# `@keres/charon-drizzle-sqlite`

SQLite Drizzle adapter for [`@keres/charon`](../charon): the server operation log, the generic
entity store, the client journal port, checkpoints and transactions over host-declared tables.

The host declares every table, creates the Drizzle instance (over `better-sqlite3`,
`expo-sqlite`, libSQL or any other SQLite binding) and passes both in. This package declares
no table, creates no connection and ships no driver; `drizzle-orm` and `@keres/charon` are
peers, pinned to the matching core version.

## Usage

```ts
import { createSqliteSyncAdapter } from '@keres/charon-drizzle-sqlite';

const syncAdapter = createSqliteSyncAdapter({
  db, // the host's Drizzle SQLite handle
  tables: { Character: characters }, // host-declared entity tables, by logical name
  operationLog: {
    table: operationLogs,
    columns: {
      id: operationLogs.id,
      scopeId: operationLogs.scopeId,
      userId: operationLogs.userId,
      operationVersion: operationLogs.operationVersion,
      operationType: operationLogs.operationType,
      entityType: operationLogs.entityType,
      entityId: operationLogs.entityId,
      payload: operationLogs.payload, // text({ mode: 'json' }) holds the object directly
      createdAt: operationLogs.createdAt,
      isSynced: operationLogs.isSynced, // client journal columns
      serverOperationVersion: operationLogs.serverOperationVersion,
      conflictState: operationLogs.conflictState,
      entityVersion: operationLogs.entityVersion, // server journal columns
      clientOperationId: operationLogs.clientOperationId,
    },
  },
  entities: { Character: { naturalKey: ['name'] } }, // optional duplicate-fold keys
  scope: { table: stories, id: stories.id, lastOperationVersion: stories.lastOperationLog },
});
```

`syncAdapter.entityStore(name)`, `.operationLog`, `.serverOperationLog`, `.checkpoints` and
`.transaction` are the ports the engines consume.

## Dialect asymmetries (deliberate)

The three dialect packages share the core store and journals; they differ where the dialects
genuinely differ, and one asymmetry is structural:

- **Only SQLite ships a client database** (`createSqliteClientDatabase` and its config types):
  clients run on-device over SQLite, while the Postgres and MySQL packages are server-side
  only. There are no Postgres/MySQL client-database equivalents to supply - no client runs
  them. A host that needs the client ports over another dialect composes them from
  `ClientDatabasePort`/`ConflictStorePort` itself.
- Guarded writes use `RETURNING` (as in Postgres), the counter increment is atomic, and
  booleans read back as `true`/`false`.

## Reference DDL (SQLite)

```sql
CREATE TABLE operation_logs (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  operation_version INTEGER NOT NULL,
  operation_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  payload TEXT,                       -- JSON; mode 'json' when declared through Drizzle
  created_at INTEGER NOT NULL,        -- timestamp_ms
  is_synced INTEGER NOT NULL DEFAULT 0,
  server_operation_version INTEGER,
  conflict_state TEXT,
  entity_version INTEGER,
  client_operation_id TEXT,
  UNIQUE (scope_id, operation_version)
);
CREATE TABLE stories (
  id TEXT PRIMARY KEY,
  last_operation_log INTEGER NOT NULL DEFAULT 0
);
```

Entity tables follow the conventions in the `@keres/charon` README (`id`, `scope_id`,
`version`, `is_deleted`, `deleted_at`, timestamps).

## Licence

MPL-2.0. See `LICENSE`.
