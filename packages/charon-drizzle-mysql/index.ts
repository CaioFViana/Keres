import type {
  AppliedOperationResult,
  CheckpointPort,
  EntityStore,
  LocalOperation,
  OperationLogPort,
  RemoteOperationRecord,
  Row,
  ScopeId,
  UnitOfWork,
} from '@keres/charon';
import { StaleVersionError } from '@keres/charon';
import { and, asc, desc, eq, getTableColumns, inArray, isNull, max, ne, sql } from 'drizzle-orm';
import type { MySqlColumn, MySqlTable } from 'drizzle-orm/mysql-core';
import { createServerOperationLog } from './serverOperationLog';
import {
  affectedRows,
  asDatabase,
  columnKey,
  parsePayload,
  type RawJournalRow,
  type TransactionRunner,
} from './internal';
import {
  SYNC_DRIZZLE_DIALECT,
  type MysqlCheckpointConfig,
  type MysqlEntityConfig,
  type MysqlOperationLogConfig,
  type MysqlScopeConfig,
  type MysqlSyncAdapter,
  type MysqlSyncAdapterConfig,
  type MysqlSyncDatabase,
} from './config';

export { SYNC_DRIZZLE_DIALECT } from './config';
export type {
  MysqlSyncDatabase,
  MysqlOperationLogColumns,
  MysqlOperationLogConfig,
  MysqlScopeConfig,
  MysqlCheckpointConfig,
  MysqlEntityConfig,
  EntityColumnNames,
  MysqlSyncAdapterConfig,
  MysqlSyncAdapter,
} from './config';

/**
 * MySQL/MariaDB Drizzle adapter for `@keres/charon` (Phase 6: replaces the Phase 1 scaffold).
 *
 * The host owns the driver (`mysql2`) and declares every table: the entity tables, the operation
 * journal and (optionally) the scope/cursor columns. The adapter never defines a table, never
 * creates a connection and never imports a driver. Only `drizzle-orm` (a peer) and `@keres/charon`
 * are imported at runtime.
 *
 * Dialect notes versus the SQLite/Postgres siblings: MySQL has no `RETURNING`, so guarded writes
 * read the affected-row count from the statement result (falling back to a read-back), and the
 * scope counter increment is an `UPDATE ... counter = counter + 1` followed by a select inside
 * the same transaction (the row lock makes it atomic per scope).
 */

/**
 * Rows a guarded MySQL update actually changed. The mysql2 promise driver returns
 * `[ResultSetHeader, ...]`; other bindings may differ, so unknown shapes yield `undefined` and
 * the caller falls back to a read-back check.
 */
/** Whether a driver error reports a duplicate primary key, unwrapping driver-side causes. */
function isDuplicateKeyError(error: unknown): boolean {
  let current: unknown = error;
  while (current !== null && typeof current === 'object') {
    const record = current as Record<string, unknown>;
    if (record.code === 'ER_DUP_ENTRY' || record.errno === 1062) return true;
    if (typeof record.message === 'string' && /duplicate/i.test(record.message)) return true;
    if (typeof record.sqlMessage === 'string' && /duplicate/i.test(record.sqlMessage)) {
      return true;
    }
    current = record.cause;
  }
  return typeof current === 'string' && /duplicate/i.test(current);
}

/**
 * The generic entity store over a host table. Id, scope, OCC version and tombstone columns are
 * the conventions every synchronized table shares, so the host only names the table.
 */
function createEntityStore(
  db: MysqlSyncDatabase,
  table: MySqlTable,
  config: MysqlEntityConfig | undefined,
): EntityStore {
  const columns = getTableColumns(table) as Record<string, MySqlColumn>;
  const idKey = config?.columns?.id ?? 'id';
  const scopeKey = config?.columns?.scopeId ?? 'scopeId';
  const versionKey = config?.columns?.version ?? 'version';
  const isDeletedKey = config?.columns?.isDeleted ?? 'isDeleted';
  const deletedAtKey = config?.columns?.deletedAt ?? 'deletedAt';
  const idColumn = columns[idKey]!;
  const deletedColumn = columns[isDeletedKey]!;
  const scopeColumn = columns[scopeKey]!;
  const versionColumn = columns[versionKey]!;

  const read = async (id: string, uow?: UnitOfWork): Promise<Row | undefined> => {
    const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
    const rows = (await runner
      .select()
      .from(table)
      .where(eq(idColumn, id))
      .limit(1)) as unknown as Row[];
    return rows[0];
  };

  const write = async (id: string, changes: Row, uow?: UnitOfWork): Promise<void> => {
    const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
    await runner
      .update(table)
      .set(changes as never)
      .where(eq(idColumn, id));
  };

  return {
    get: read,

    async insert(row: Row, uow?: UnitOfWork): Promise<void> {
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
      await runner.insert(table).values(row as never);
    },

    async update(
      id: string,
      expectedVersion: number,
      changes: Row,
      uow?: UnitOfWork,
    ): Promise<{ version: number }> {
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
      // One guarded statement: the loser of a race based on the same version matches no row
      // instead of overwriting the winner (a read-check-write would let both through).
      const result = await runner
        .update(table)
        .set({ ...changes, [versionKey]: expectedVersion + 1 } as never)
        .where(and(eq(idColumn, id), eq(versionColumn, expectedVersion)));
      const affected = affectedRows(result);
      if (affected !== undefined) {
        if (affected > 0) return { version: expectedVersion + 1 };
      } else {
        const written = await read(id, uow);
        if (written && Number(written[versionKey]) === expectedVersion + 1) {
          return { version: expectedVersion + 1 };
        }
      }
      const current = await read(id, uow);
      if (!current) return { version: expectedVersion + 1 };
      throw new StaleVersionError(id, expectedVersion, Number(current[versionKey]));
    },

    async softDelete(
      id: string,
      expectedVersion: number | undefined,
      at: string,
      uow?: UnitOfWork,
    ): Promise<void> {
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
      const conditions = [eq(idColumn, id), eq(deletedColumn, false)];
      if (expectedVersion !== undefined) {
        conditions.push(eq(versionColumn, expectedVersion));
      }
      const result = await runner
        .update(table)
        .set({
          [isDeletedKey]: true,
          [deletedAtKey]: new Date(at),
          ...(expectedVersion !== undefined ? { [versionKey]: expectedVersion + 1 } : {}),
        } as never)
        .where(and(...conditions));
      const affected = affectedRows(result);
      if (affected !== undefined ? affected > 0 : false) return;
      const current = await read(id, uow);
      if (!current || current[isDeletedKey] === true) return;
      if (expectedVersion !== undefined) {
        if (Number(current[versionKey]) === expectedVersion + 1 && current[isDeletedKey] === true)
          return;
        throw new StaleVersionError(id, expectedVersion, Number(current[versionKey]));
      }
      await write(id, { [isDeletedKey]: true, [deletedAtKey]: new Date(at) }, uow);
    },

    async findLiveTwin(scopeId: ScopeId, row: Row, uow?: UnitOfWork): Promise<Row | undefined> {
      const naturalKey = config?.naturalKey;
      if (!naturalKey?.length) return undefined;
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
      const conditions = naturalKey.map((name) => {
        const value = row[name];
        return value === null || value === undefined
          ? isNull(columns[name]!)
          : eq(columns[name]!, value);
      });
      conditions.push(eq(scopeColumn, scopeId));
      conditions.push(eq(deletedColumn, false));
      conditions.push(ne(idColumn, String(row[idKey])));
      const rows = (await runner
        .select()
        .from(table)
        .where(and(...conditions))
        .limit(1)) as unknown as Row[];
      return rows[0];
    },

    async count(scopeIds: ScopeId[], uow?: UnitOfWork): Promise<number> {
      if (scopeIds.length === 0) return 0;
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
      const rows = (await runner
        .select({ value: sql<number>`count(*)` })
        .from(table)
        .where(and(inArray(scopeColumn, scopeIds), eq(deletedColumn, false)))) as unknown as Array<{
        value: number;
      }>;
      return Number(rows[0]!.value);
    },

    async findDeleted(scopeId?: ScopeId, uow?: UnitOfWork): Promise<Row[]> {
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
      const where =
        scopeId === undefined
          ? eq(deletedColumn, true)
          : and(eq(deletedColumn, true), eq(scopeColumn, scopeId));
      const rows = (await runner.select().from(table).where(where)) as unknown as Row[];
      return rows;
    },
  } satisfies EntityStore;
}

/**
 * The journal port over the host's table. Reads project the row into `LocalOperation`; writes
 * update only the columns the port names, so host-only columns are left alone.
 */
function createOperationLog(
  db: MysqlSyncDatabase,
  config: MysqlOperationLogConfig,
  scope: MysqlScopeConfig | undefined,
  transaction: TransactionRunner,
): OperationLogPort {
  const { table, columns } = config;

  const requireColumn = <T>(column: T | undefined, name: string): T => {
    if (!column) {
      throw new Error(
        `MysqlSyncAdapter: operationLog column '${name}' is not configured; the client journal port needs it.`,
      );
    }
    return column;
  };
  let checkedClientColumns:
    | {
        isSynced: MySqlColumn;
        serverOperationVersion: MySqlColumn;
        conflictState: MySqlColumn;
      }
    | undefined;
  const clientColumns = () =>
    (checkedClientColumns ??= {
      isSynced: requireColumn(columns.isSynced, 'isSynced'),
      serverOperationVersion: requireColumn(
        columns.serverOperationVersion,
        'serverOperationVersion',
      ),
      conflictState: requireColumn(columns.conflictState, 'conflictState'),
    });

  // Rows come back keyed by the host's JS column names, which need not be the port's.
  const journalKeys = {
    id: columnKey(table, columns.id),
    scopeId: columnKey(table, columns.scopeId),
    userId: columnKey(table, columns.userId),
    operationVersion: columnKey(table, columns.operationVersion),
    operationType: columnKey(table, columns.operationType),
    entityType: columnKey(table, columns.entityType),
    entityId: columnKey(table, columns.entityId),
    payload: columnKey(table, columns.payload),
    createdAt: columnKey(table, columns.createdAt),
  };
  const toLocal = (raw: RawJournalRow): LocalOperation => ({
    id: String(raw[journalKeys.id]),
    scopeId: String(raw[journalKeys.scopeId]),
    userId: String(raw[journalKeys.userId]),
    operationVersion: Number(raw[journalKeys.operationVersion]),
    operationType: raw[journalKeys.operationType] as LocalOperation['operationType'],
    entityType: String(raw[journalKeys.entityType]),
    entityId: String(raw[journalKeys.entityId]),
    payload: parsePayload(raw[journalKeys.payload]),
    createdAt: new Date(raw[journalKeys.createdAt] as string | number),
    isSynced:
      raw[columnKey(table, clientColumns().isSynced)] === true ||
      raw[columnKey(table, clientColumns().isSynced)] === 1,
    serverOperationVersion:
      raw[columnKey(table, clientColumns().serverOperationVersion)] === null ||
      raw[columnKey(table, clientColumns().serverOperationVersion)] === undefined
        ? null
        : Number(raw[columnKey(table, clientColumns().serverOperationVersion)]),
    conflictState: (raw[columnKey(table, clientColumns().conflictState)] ??
      null) as LocalOperation['conflictState'],
  });

  const select = async (where: unknown, order?: unknown[]): Promise<LocalOperation[]> => {
    const query = db
      .select()
      .from(table)
      .where(where as never);
    const rows = (await (order
      ? query.orderBy(...(order as never[]))
      : query)) as unknown as RawJournalRow[];
    return rows.map(toLocal);
  };

  const nextVersion = async (scopeId: ScopeId, uow?: UnitOfWork): Promise<number> => {
    const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
    if (scope) {
      const rows = (await runner
        .select({ value: scope.lastOperationVersion })
        .from(scope.table)
        .where(eq(scope.id, scopeId))
        .limit(1)) as unknown as Array<{ value: number }>;
      return Number(rows[0]?.value ?? 0) + 1;
    }
    const rows = (await runner
      .select({ value: max(columns.operationVersion) })
      .from(table)
      .where(eq(columns.scopeId, scopeId))) as unknown as Array<{ value: number | null }>;
    return Number(rows[0]?.value ?? 0) + 1;
  };

  return {
    readPushable: (scopeId) =>
      select(
        and(
          eq(columns.scopeId, scopeId),
          eq(clientColumns().isSynced, false),
          isNull(clientColumns().conflictState),
        ),
        [asc(columns.operationVersion), asc(columns.id)],
      ),

    readPendingForEntity: (scopeId, entity, entityId) =>
      select(
        and(
          eq(columns.scopeId, scopeId),
          eq(columns.entityType, entity),
          eq(columns.entityId, entityId),
          eq(clientColumns().isSynced, false),
        ),
        [asc(columns.operationVersion), asc(columns.id)],
      ),

    async readById(id) {
      const rows = await select(eq(columns.id, id));
      return rows[0];
    },

    async hasServerEcho(scopeId, serverOperationVersion, entity, entityId) {
      const rows = await select(
        and(
          eq(columns.scopeId, scopeId),
          eq(clientColumns().serverOperationVersion, serverOperationVersion),
          eq(clientColumns().isSynced, true),
          eq(columns.entityType, entity),
          eq(columns.entityId, entityId),
        ),
      );
      return rows.length > 0;
    },

    readSyncedSince: (scopeId, afterServerVersion) =>
      select(
        and(
          eq(columns.scopeId, scopeId),
          eq(clientColumns().isSynced, true),
          isNull(clientColumns().conflictState),
          sql`${clientColumns().serverOperationVersion} > ${afterServerVersion}`,
        ),
      ),

    async maxServerVersionForEntity(scopeId, entity, entityId) {
      const rows = (await db
        .select({ value: max(clientColumns().serverOperationVersion) })
        .from(table)
        .where(
          and(
            eq(columns.scopeId, scopeId),
            eq(columns.entityType, entity),
            eq(columns.entityId, entityId),
            eq(clientColumns().isSynced, true),
          ),
        )) as unknown as Array<{ value: number | null }>;
      return Number(rows[0]?.value ?? 0);
    },

    async markApplied(ids, result: AppliedOperationResult) {
      if (ids.length === 0) return;
      await db
        .update(table)
        .set({
          isSynced: true,
          serverOperationVersion: result.operationVersion,
        } as never)
        .where(inArray(columns.id, [...ids]));
    },

    async markBatchApplied(ids, firstServerVersion) {
      for (const [index, id] of ids.entries()) {
        await db
          .update(table)
          .set({ isSynced: true, serverOperationVersion: firstServerVersion + index } as never)
          .where(eq(columns.id, id));
      }
    },

    async setConflictState(id, state) {
      await db
        .update(table)
        .set({ conflictState: state } as never)
        .where(eq(columns.id, id));
    },

    async markAbandoned(ids) {
      if (ids.length === 0) return;
      await db
        .update(table)
        .set({ conflictState: 'abandoned', isSynced: true } as never)
        .where(inArray(columns.id, [...ids]));
    },

    async setPayload(id, payload) {
      await db
        .update(table)
        .set({ payload: JSON.stringify(payload) } as never)
        .where(eq(columns.id, id));
    },

    nextLocalVersion: nextVersion,

    async appendRemote(record: RemoteOperationRecord, uow?: UnitOfWork) {
      const write = async (runner: MysqlSyncDatabase) => {
        const version = await nextVersion(record.scopeId, uow);
        try {
          await runner.insert(table).values({
            [columnKey(table, columns.id)]: record.id,
            [columnKey(table, columns.scopeId)]: record.scopeId,
            [columnKey(table, columns.userId)]: record.userId,
            [columnKey(table, columns.operationVersion)]: version,
            [columnKey(table, columns.operationType)]: record.operationType,
            [columnKey(table, columns.entityType)]: record.entityType,
            [columnKey(table, columns.entityId)]: record.entityId,
            [columnKey(table, columns.payload)]: JSON.stringify(record.payload),
            [columnKey(table, columns.createdAt)]: record.operationTime
              ? new Date(record.operationTime)
              : new Date(),
            [columnKey(table, clientColumns().isSynced)]: true,
            [columnKey(table, clientColumns().serverOperationVersion)]:
              record.serverOperationVersion,
          } as never);
        } catch (error) {
          // MySQL has no ON CONFLICT DO NOTHING; a duplicate primary key is the same signal.
          // Drizzle wraps the driver error, so the duplicate report sits on the cause chain.
          if (!isDuplicateKeyError(error)) {
            throw error;
          }
        }
        if (scope) {
          await runner
            .update(scope.table)
            .set({ [columnKey(scope.table, scope.lastOperationVersion)]: version } as never)
            .where(eq(scope.id, record.scopeId));
        }
      };
      if (uow) {
        await write(uow as unknown as MysqlSyncDatabase);
        return;
      }
      await transaction((unit) => write(unit as unknown as MysqlSyncDatabase));
    },

    async trimSynced(scopeId, keep) {
      const rows = (await db
        .select({ id: columns.id })
        .from(table)
        .where(
          and(
            eq(columns.scopeId, scopeId),
            eq(clientColumns().isSynced, true),
            isNull(clientColumns().conflictState),
          ),
        )
        .orderBy(desc(columns.operationVersion))) as unknown as Array<{ id: string }>;
      const stale = rows.slice(keep);
      if (stale.length === 0) return;
      await db.delete(table).where(
        inArray(
          columns.id,
          stale.map((row) => row.id),
        ),
      );
    },
  };
}

function createCheckpoints(
  db: MysqlSyncDatabase,
  config: MysqlCheckpointConfig,
): CheckpointPort<Record<string, unknown>> {
  const fieldNames = Object.keys(config.fields);
  return {
    async read(scopeId) {
      const rows = (await db
        .select()
        .from(config.table)
        .where(eq(config.key, scopeId))
        .limit(1)) as unknown as Array<Record<string, unknown>>;
      const row = rows[0];
      if (!row) return null;
      return Object.fromEntries(fieldNames.map((name) => [name, row[name]]));
    },

    async write(scopeId, cursor, uow?: UnitOfWork) {
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
      const changes = Object.fromEntries(
        fieldNames.filter((name) => name in cursor).map((name) => [name, cursor[name]]),
      );
      await runner
        .update(config.table)
        .set(changes as never)
        .where(eq(config.key, scopeId));
    },
  };
}

/**
 * Builds the adapter over a host-owned Drizzle handle. Nothing is executed at construction time.
 */
export function createMysqlSyncAdapter(config: MysqlSyncAdapterConfig): MysqlSyncAdapter {
  return createMysqlSyncAdapterWithDatabase(config.db, config);
}

/** Variant for hosts that keep the database outside the config object. */
export function createMysqlSyncAdapterWithDatabase(
  database: unknown,
  config: MysqlSyncAdapterConfig,
): MysqlSyncAdapter {
  const db = asDatabase(database);
  const transaction: TransactionRunner = async (fn) => {
    const result = await db.transaction(async (tx) => {
      return fn(tx as unknown as UnitOfWork);
    });
    return result as never;
  };

  const operationLog = createOperationLog(db, config.operationLog, config.scope, transaction);
  const serverOperationLog = createServerOperationLog(
    db,
    config.operationLog,
    config.scope,
    transaction,
  );

  return {
    dialect: SYNC_DRIZZLE_DIALECT,
    entityStore: (name) => {
      const table = config.tables[name];
      if (!table) {
        throw new Error(`MysqlSyncAdapter: entity '${name}' has no table.`);
      }
      return createEntityStore(db, table, config.entities?.[name]);
    },
    operationLog,
    serverOperationLog,
    checkpoints: config.checkpoints ? createCheckpoints(db, config.checkpoints) : undefined,
    transaction: {
      run: <T>(fn: (uow: UnitOfWork) => Promise<T>): Promise<T> => transaction(fn),
    },
  };
}

export type MysqlSyncOperation = LocalOperation;
