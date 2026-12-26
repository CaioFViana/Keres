# `@keres/charon-drizzle-postgres`

PostgreSQL Drizzle adapter for [`@keres/charon`](../charon): the server operation log, the generic
entity store, the client journal port, checkpoints and transactions over host-declared tables.

The host declares every table, creates the Drizzle instance (over `pg` or any other Postgres
binding) and passes both in. This package declares no table, creates no connection and ships
no driver; `drizzle-orm` and `@keres/charon` are peers, pinned to the matching core version.

## Usage

```ts
import { createPostgresSyncAdapter } from '@keres/charon-drizzle-postgres';

const syncAdapter = createPostgresSyncAdapter({
  db, // the host's Drizzle Postgres handle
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
      payload: operationLogs.payload, // jsonb holds the object directly
      createdAt: operationLogs.createdAt,
      entityVersion: operationLogs.entityVersion, // server journal columns
      clientOperationId: operationLogs.clientOperationId,
    },
  },
  entities: { Character: { naturalKey: ['name'] } }, // optional duplicate-fold keys
  scope: { table: stories, id: stories.id, lastOperationVersion: stories.lastOperationLog },
});
```

`syncAdapter.entityStore(name)`, `.operationLog`, `.serverOperationLog`, `.checkpoints` and
`.transaction` are the ports the engines consume. Client journal columns may be added to the
same table when one host runs both sides.

## Dialect asymmetries (deliberate)

The three dialect packages share the core store and journals; they differ where the dialects
genuinely differ, and one asymmetry is structural:

- **Only SQLite ships a client database** (`createSqliteClientDatabase` in
  `@keres/charon-drizzle-sqlite`): clients run on-device over SQLite, while this package is
  server-side only. There is no Postgres client-database equivalent to supply - no client
  runs Postgres.

## Reference DDL (Postgres)

```sql
CREATE TABLE operation_logs (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  operation_version INTEGER NOT NULL,
  operation_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  payload JSONB NOT NULL,
  entity_version INTEGER,
  client_operation_id TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (scope_id, operation_version),
  UNIQUE (scope_id, client_operation_id)
);
CREATE INDEX operation_logs_scope_version ON operation_logs (scope_id, operation_version);
CREATE TABLE stories (
  id TEXT PRIMARY KEY,
  last_operation_log INTEGER NOT NULL DEFAULT 0
);
```

Entity tables follow the conventions in the `@keres/charon` README (`id`, `scopeId`,
`version`, `isDeleted`, `deletedAt`, timestamps).

## Licence

MPL-2.0. See `LICENSE`.
