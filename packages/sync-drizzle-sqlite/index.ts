import type {
  AppliedOperationResult,
  CheckpointPort,
  EntityStore,
  LocalOperation,
  OperationLogPort,
  RemoteOperationRecord,
  Row,
  ScopeId,
  TransactionPort,
  UnitOfWork,
} from '@keres/sync';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNull,
  max,
  ne,
  sql,
} from 'drizzle-orm';
import type { BaseSQLiteDatabase, SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';

/**
 * SQLite Drizzle adapter for `@keres/sync`.
 *
 * The host owns the driver and declares every table: the entity tables, the operation journal and
 * (optionally) the scope/cursor columns. The adapter never defines a table, never creates a
 * connection and never imports a driver, so the same code runs over `expo-sqlite`, `better-sqlite3`
 * or any other SQLite Drizzle binding.
 *
 * Only `drizzle-orm` (a peer) and `@keres/sync` types are imported at runtime.
 */

export const SYNC_DRIZZLE_DIALECT = 'sqlite' as const;

/** The Drizzle handle the host already owns. Its driver is deliberately erased. */
export type SqliteSyncDatabase = BaseSQLiteDatabase<
  'sync' | 'async',
  unknown,
  Record<string, unknown>
>;

/** The column map for the host's operation journal. */
export interface SqliteOperationLogColumns {
  readonly id: SQLiteColumn;
  readonly scopeId: SQLiteColumn;
  readonly userId: SQLiteColumn;
  readonly operationVersion: SQLiteColumn;
  readonly operationType: SQLiteColumn;
  readonly entityType: SQLiteColumn;
  readonly entityId: SQLiteColumn;
  readonly payload: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly isSynced: SQLiteColumn;
  readonly serverOperationVersion: SQLiteColumn;
  readonly conflictState: SQLiteColumn;
}

export interface SqliteOperationLogConfig {
  readonly table: SQLiteTable;
  readonly columns: SqliteOperationLogColumns;
}

/** The scope row that holds the per-scope local operation counter. */
export interface SqliteScopeConfig {
  readonly table: SQLiteTable;
  readonly id: SQLiteColumn;
  readonly lastOperationVersion: SQLiteColumn;
}

/** A checkpoint row: one scope key plus the columns that make up its cursor. */
export interface SqliteCheckpointConfig {
  readonly table: SQLiteTable;
  readonly key: SQLiteColumn;
  readonly fields: Record<string, SQLiteColumn>;
}

/** Per-entity metadata the generic methods cannot infer from the table. */
export interface SqliteEntityConfig {
  /** Columns that identify a duplicate row (duplicate fold). */
  readonly naturalKey?: readonly string[];
}

export interface SqliteSyncAdapterConfig {
  /** The host's Drizzle handle. The adapter never creates a connection. */
  readonly db: unknown;
  /** Host-declared entity tables, keyed by logical entity name. */
  readonly tables: Record<string, SQLiteTable>;
  /** Host-declared journal table and its columns. */
  readonly operationLog: SqliteOperationLogConfig;
  /** Optional per-entity metadata. */
  readonly entities?: Record<string, SqliteEntityConfig>;
  /** Optional scope table, used to keep the local version counter. */
  readonly scope?: SqliteScopeConfig;
  /** Optional checkpoints table. */
  readonly checkpoints?: SqliteCheckpointConfig;
}

export interface SqliteSyncAdapter {
  readonly dialect: typeof SYNC_DRIZZLE_DIALECT;
  entityStore(name: string): EntityStore;
  readonly operationLog: OperationLogPort;
  readonly checkpoints: CheckpointPort<Record<string, unknown>> | undefined;
  readonly transaction: TransactionPort;
}

/** A journal row as SQLite gives it back, before it is normalized into `LocalOperation`. */
type RawJournalRow = Record<string, unknown>;

type TransactionRunner = <T>(fn: (uow: UnitOfWork) => Promise<T>) => Promise<T>;

function asDatabase(db: unknown): SqliteSyncDatabase {
  return db as SqliteSyncDatabase;
}

function parsePayload(raw: unknown): Row | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Row) : null;
  } catch {
    return null;
  }
}

/**
 * The generic entity store. The table definition supplies everything entity-specific: the id, the
 * scope, the OCC version and the tombstone columns are the same shape on every synchronized table
 * on the client, so the host only names the table.
 */
function createEntityStore(
  db: SqliteSyncDatabase,
  table: SQLiteTable,
  config: SqliteEntityConfig | undefined,
): EntityStore {
  const columns = getTableColumns(table) as Record<string, SQLiteColumn>;
  const idColumn = columns.id!;
  const deletedColumn = columns.isDeleted!;
  const scopeColumn = columns.storyId!;

  const read = async (id: string, uow?: UnitOfWork): Promise<Row | undefined> => {
    const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
    const rows = (await runner
      .select()
      .from(table)
      .where(eq(idColumn, id))
      .limit(1)) as unknown as Row[];
    return rows[0];
  };

  const write = async (id: string, changes: Row, uow?: UnitOfWork): Promise<void> => {
    const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
    await runner
      .update(table)
      .set(changes as never)
      .where(eq(idColumn, id));
  };

  return {
    get: read,

    async insert(row: Row, uow?: UnitOfWork): Promise<void> {
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      await runner.insert(table).values(row as never);
    },

    async update(
      id: string,
      expectedVersion: number,
      changes: Row,
      uow?: UnitOfWork,
    ): Promise<{ version: number }> {
      const current = await read(id, uow);
      if (current && Number(current.version) !== expectedVersion) {
        throw staleVersion(id, expectedVersion, Number(current.version));
      }
      await write(id, { ...changes, version: expectedVersion + 1 }, uow);
      return { version: expectedVersion + 1 };
    },

    async softDelete(
      id: string,
      expectedVersion: number | undefined,
      at: string,
      uow?: UnitOfWork,
    ): Promise<void> {
      const current = await read(id, uow);
      if (!current) return;
      if (current.isDeleted === true) return;
      const actual = Number(current.version);
      if (expectedVersion !== undefined && actual !== expectedVersion) {
        throw staleVersion(id, expectedVersion, actual);
      }
      await write(
        id,
        {
          isDeleted: true,
          deletedAt: new Date(at),
          ...(expectedVersion !== undefined ? { version: expectedVersion + 1 } : {}),
        },
        uow,
      );
    },

    async findLiveTwin(scopeId: ScopeId, row: Row, uow?: UnitOfWork): Promise<Row | undefined> {
      const naturalKey = config?.naturalKey;
      if (!naturalKey?.length) return undefined;
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      const conditions = naturalKey.map((name) => eq(columns[name]!, row[name]));
      conditions.push(eq(scopeColumn, scopeId));
      conditions.push(eq(deletedColumn, false));
      conditions.push(ne(idColumn, String(row.id)));
      const rows = (await runner
        .select()
        .from(table)
        .where(and(...conditions))
        .limit(1)) as unknown as Row[];
      return rows[0];
    },

    async count(scopeIds: ScopeId[], uow?: UnitOfWork): Promise<number> {
      if (scopeIds.length === 0) return 0;
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      const rows = (await runner
        .select({ value: sql<number>`count(*)` })
        .from(table)
        .where(and(inArray(scopeColumn, scopeIds), eq(deletedColumn, false)))) as unknown as Array<{
        value: number;
      }>;
      return Number(rows[0]!.value);
    },

    async findDeleted(scopeId?: ScopeId, uow?: UnitOfWork): Promise<Row[]> {
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      const where =
        scopeId === undefined
          ? eq(deletedColumn, true)
          : and(eq(deletedColumn, true), eq(scopeColumn, scopeId));
      const rows = (await runner
        .select()
        .from(table)
        .where(where)) as unknown as Row[];
      return rows;
    },
  } satisfies EntityStore;
}


function staleVersion(id: string, expectedVersion: number, actualVersion: number): Error {
  const error = new Error(
    `Stale version for row '${id}': expected ${expectedVersion}, found ${actualVersion}.`,
  ) as Error & { name: string };
  error.name = 'StaleVersionError';
  return error;
}

/**
 * The journal port over the host's table. Reads project the row into `LocalOperation`; writes
 * update only the columns the port names, so host-only columns are left alone.
 */
function createOperationLog(
  db: SqliteSyncDatabase,
  config: SqliteOperationLogConfig,
  scope: SqliteScopeConfig | undefined,
  transaction: TransactionRunner,
): OperationLogPort {
  const { table, columns } = config;

  const toLocal = (raw: RawJournalRow): LocalOperation => ({
    id: String(raw.id),
    storyId: String(raw.storyId),
    userId: String(raw.userId),
    operationVersion: Number(raw.operationVersion),
    operationType: raw.operationType as LocalOperation['operationType'],
    entityType: String(raw.entityType),
    entityId: String(raw.entityId),
    payload: parsePayload(raw.payload),
    createdAt: new Date(raw.createdAt as string | number),
    isSynced: raw.isSynced === true,
    serverOperationVersion:
      raw.serverOperationVersion === null || raw.serverOperationVersion === undefined
        ? null
        : Number(raw.serverOperationVersion),
    conflictState: (raw.conflictState ?? null) as LocalOperation['conflictState'],
  });

  const select = async (where: unknown, order?: unknown[]): Promise<LocalOperation[]> => {
    const query = db.select().from(table).where(where as never);
    const rows = (await (order ? query.orderBy(...(order as never[])) : query)) as unknown as
      RawJournalRow[];
    return rows.map(toLocal);
  };

  const nextVersion = async (scopeId: ScopeId, uow?: UnitOfWork): Promise<number> => {
    const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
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
          eq(columns.isSynced, false),
          isNull(columns.conflictState),
        ),
        [asc(columns.operationVersion), asc(columns.id)],
      ),

    readPendingForEntity: (scopeId, entity, entityId) =>
      select(
        and(
          eq(columns.scopeId, scopeId),
          eq(columns.entityType, entity),
          eq(columns.entityId, entityId),
          eq(columns.isSynced, false),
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
          eq(columns.serverOperationVersion, serverOperationVersion),
          eq(columns.isSynced, true),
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
          eq(columns.isSynced, true),
          isNull(columns.conflictState),
          sql`${columns.serverOperationVersion} > ${afterServerVersion}`,
        ),
      ),

    async maxServerVersionForEntity(scopeId, entity, entityId) {
      const rows = (await db
        .select({ value: max(columns.serverOperationVersion) })
        .from(table)
        .where(
          and(
            eq(columns.scopeId, scopeId),
            eq(columns.entityType, entity),
            eq(columns.entityId, entityId),
            eq(columns.isSynced, true),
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
      const write = async (runner: SqliteSyncDatabase) => {
        const version = await nextVersion(record.scopeId, uow);
        await runner
          .insert(table)
          .values({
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
            [columnKey(table, columns.isSynced)]: true,
            [columnKey(table, columns.serverOperationVersion)]: record.serverOperationVersion,
          } as never)
          .onConflictDoNothing();
        if (scope) {
          await runner
            .update(scope.table)
            .set({ [columnKey(scope.table, scope.lastOperationVersion)]: version } as never)
            .where(eq(scope.id, record.scopeId));
        }
      };
      if (uow) {
        await write(uow as unknown as SqliteSyncDatabase);
        return;
      }
      await transaction((unit) => write(unit as unknown as SqliteSyncDatabase));
    },

    async trimSynced(scopeId, keep) {
      const rows = (await db
        .select({ id: columns.id })
        .from(table)
        .where(
          and(
            eq(columns.scopeId, scopeId),
            eq(columns.isSynced, true),
            isNull(columns.conflictState),
          ),
        )
        .orderBy(desc(columns.operationVersion))) as unknown as Array<{ id: string }>;
      const stale = rows.slice(keep);
      if (stale.length === 0) return;
      await db
        .delete(table)
        .where(inArray(columns.id, stale.map((row) => row.id)));
    },
  };
}

/**
 * Drizzle names a column in a value object by its JavaScript key (`storyId`), not by the database
 * name (`story_id`). The table's column map already has that key, so we look it up rather than
 * relying on the table object being enumerable.
 */
function columnKey(table: SQLiteTable, column: SQLiteColumn): string {
  for (const [key, value] of Object.entries(getTableColumns(table))) {
    if (value === column) return key;
  }
  return column.name;
}

function createCheckpoints(
  db: SqliteSyncDatabase,
  config: SqliteCheckpointConfig,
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
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      const changes = Object.fromEntries(
        fieldNames
          .filter((name) => name in cursor)
          .map((name) => [name, cursor[name]]),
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
export function createSqliteSyncAdapter(
  config: SqliteSyncAdapterConfig,
): SqliteSyncAdapter {
  return createSqliteSyncAdapterWithDatabase(config.db, config);
}

/** Variant for hosts that keep the database outside the config object. */
export function createSqliteSyncAdapterWithDatabase(
  database: unknown,
  config: SqliteSyncAdapterConfig,
): SqliteSyncAdapter {
  const db = asDatabase(database);
  const transaction: TransactionRunner = async (fn) => {
    const result = await db.transaction(async (tx) => {
      return fn(tx as unknown as UnitOfWork);
    });
    return result as never;
  };

  const operationLog = createOperationLog(db, config.operationLog, config.scope, transaction);

  return {
    dialect: SYNC_DRIZZLE_DIALECT,
    entityStore: (name) => {
      const table = config.tables[name];
      if (!table) {
        throw new Error(`SqliteSyncAdapter: entity '${name}' has no table.`);
      }
      return createEntityStore(db, table, config.entities?.[name]);
    },
    operationLog,
    checkpoints: config.checkpoints
      ? createCheckpoints(db, config.checkpoints)
      : undefined,
    transaction: {
      run: <T>(fn: (uow: UnitOfWork) => Promise<T>): Promise<T> => transaction(fn),
    },
  };
}

export type SqliteSyncOperation = LocalOperation;
