# `@keres/charon-drizzle-mysql`

MySQL/MariaDB Drizzle adapter for [`@keres/charon`](../charon): the server operation log, the
generic entity store, the client journal port, checkpoints and transactions over
host-declared tables.

The host declares every table, creates the Drizzle instance (over `mysql2` or any other
MySQL binding) and passes both in. This package declares no table, creates no connection and
ships no driver; `drizzle-orm` and `@keres/charon` are peers, pinned to the matching core
version. MySQL has no `RETURNING`, so guarded writes read the affected-row count and the
scope counter advances inside the caller's transaction.

## Dialect asymmetries (deliberate)

The three dialect packages share the core store and journals; they differ where the dialects
genuinely differ, and one asymmetry is structural:

- **Only SQLite ships a client database** (`createSqliteClientDatabase` in
  `@keres/charon-drizzle-sqlite`): clients run on-device over SQLite, while this package is
  server-side only. There is no MySQL client-database equivalent to supply - no client runs
  MySQL. MySQL also differs in spelling: conflict inserts try-and-swallow the duplicate-key
  error, and booleans read back as `1`.

## Usage

```ts
import { createMysqlSyncAdapter } from '@keres/charon-drizzle-mysql';

const syncAdapter = createMysqlSyncAdapter({
  db, // the host's Drizzle MySQL handle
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
      payload: operationLogs.payload, // json holds the object directly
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

## Reference DDL (MySQL)

```sql
CREATE TABLE operation_logs (
  id VARCHAR(191) PRIMARY KEY,
  scope_id VARCHAR(191) NOT NULL,
  user_id VARCHAR(191) NOT NULL,
  operation_version INT NOT NULL,
  operation_type VARCHAR(32) NOT NULL,
  entity_type VARCHAR(191) NOT NULL,
  entity_id VARCHAR(191) NOT NULL,
  payload JSON,
  entity_version INT NULL,
  client_operation_id VARCHAR(191) NULL,
  created_at DATETIME(3) NOT NULL,
  UNIQUE KEY operation_logs_scope_version (scope_id, operation_version),
  UNIQUE KEY operation_logs_scope_client_op (scope_id, client_operation_id)
);
CREATE TABLE stories (
  id VARCHAR(191) PRIMARY KEY,
  last_operation_log INT NOT NULL DEFAULT 0
);
```

Entity tables follow the conventions in the `@keres/charon` README (`id`, `scopeId`,
`version`, `isDeleted`, `deletedAt`, timestamps).

## Licence

MPL-2.0. See `LICENSE`.
