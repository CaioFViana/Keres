import type {
  AppliedLogEntry,
  AppliedOperationResult,
  CheckpointPort,
  CompactableOperation,
  EntityStore,
  LocalOperation,
  OperationLogPort,
  RemoteOperationRecord,
  Row,
  ScopeId,
  ServerLogEntry,
  ServerLogRecord,
  ServerOperationLogPort,
  TransactionPort,
  UnitOfWork,
} from '@keres/charon';
import { ScopeNotFoundError, StaleVersionError } from '@keres/charon';
import { and, asc, desc, eq, getTableColumns, inArray, isNull, max, ne, sql } from 'drizzle-orm';
import type { BaseSQLiteDatabase, SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';

/**
 * SQLite Drizzle adapter for `@keres/charon`.
 *
 * The host owns the driver and declares every table: the entity tables, the operation journal and
 * (optionally) the scope/cursor columns. The adapter never defines a table, never creates a
 * connection and never imports a driver, so the same code runs over `expo-sqlite`, `better-sqlite3`
 * or any other SQLite Drizzle binding.
 *
 * Only `drizzle-orm` (a peer) and `@keres/charon` types are imported at runtime.
 */

export const SYNC_DRIZZLE_DIALECT = 'sqlite' as const;

/** The Drizzle handle the host already owns. Its driver is deliberately erased. */
export type SqliteSyncDatabase = BaseSQLiteDatabase<
  'sync' | 'async',
  unknown,
  Record<string, unknown>
>;

/**
 * The column map for the host's operation journal.
 *
 * The first block is shared by both journal ports. The client columns (`isSynced`,
 * `serverOperationVersion`, `conflictState`) are required only by the client `OperationLogPort`;
 * the server columns (`entityVersion`, `clientOperationId`) only by `ServerOperationLogPort`.
 * A host that serves one side (the API server's log has no sync flags) omits the other's.
 */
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
  readonly isSynced?: SQLiteColumn;
  readonly serverOperationVersion?: SQLiteColumn;
  readonly conflictState?: SQLiteColumn;
  readonly entityVersion?: SQLiteColumn;
  readonly clientOperationId?: SQLiteColumn;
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
  readonly serverOperationLog: ServerOperationLogPort;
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
  // A `json`-mode column (and every Postgres `jsonb`) already hands back the parsed object.
  if (raw && typeof raw === 'object') return raw as Row;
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
  const versionColumn = columns.version!;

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
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      // One guarded statement: the loser of a race based on the same version matches no row
      // instead of overwriting the winner (a read-check-write would let both through).
      const updated = (await runner
        .update(table)
        .set({ ...changes, version: expectedVersion + 1 } as never)
        .where(and(eq(idColumn, id), eq(versionColumn, expectedVersion)))
        .returning({ id: idColumn })) as unknown as Array<{ id: string }>;
      if (updated.length > 0) return { version: expectedVersion + 1 };
      const current = await read(id, uow);
      if (!current) return { version: expectedVersion + 1 };
      throw new StaleVersionError(id, expectedVersion, Number(current.version));
    },

    async softDelete(
      id: string,
      expectedVersion: number | undefined,
      at: string,
      uow?: UnitOfWork,
    ): Promise<void> {
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      const conditions = [eq(idColumn, id), eq(deletedColumn, false)];
      if (expectedVersion !== undefined) {
        conditions.push(eq(versionColumn, expectedVersion));
      }
      const updated = (await runner
        .update(table)
        .set({
          isDeleted: true,
          deletedAt: new Date(at),
          ...(expectedVersion !== undefined ? { version: expectedVersion + 1 } : {}),
        } as never)
        .where(and(...conditions))
        .returning({ id: idColumn })) as unknown as Array<{ id: string }>;
      if (updated.length > 0) return;
      const current = await read(id, uow);
      if (!current || current.isDeleted === true) return;
      if (expectedVersion !== undefined) {
        throw new StaleVersionError(id, expectedVersion, Number(current.version));
      }
      await write(id, { isDeleted: true, deletedAt: new Date(at) }, uow);
    },

    async findLiveTwin(scopeId: ScopeId, row: Row, uow?: UnitOfWork): Promise<Row | undefined> {
      const naturalKey = config?.naturalKey;
      if (!naturalKey?.length) return undefined;
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      const conditions = naturalKey.map((name) => {
        const value = row[name];
        return value === null || value === undefined
          ? isNull(columns[name]!)
          : eq(columns[name]!, value);
      });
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
  db: SqliteSyncDatabase,
  config: SqliteOperationLogConfig,
  scope: SqliteScopeConfig | undefined,
  transaction: TransactionRunner,
): OperationLogPort {
  const { table, columns } = config;

  const requireColumn = <T>(column: T | undefined, name: string): T => {
    if (!column) {
      throw new Error(
        `SqliteSyncAdapter: operationLog column '${name}' is not configured; the client journal port needs it.`,
      );
    }
    return column;
  };
  let checkedClientColumns:
    | {
        isSynced: SQLiteColumn;
        serverOperationVersion: SQLiteColumn;
        conflictState: SQLiteColumn;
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
            [columnKey(table, clientColumns().isSynced)]: true,
            [columnKey(table, clientColumns().serverOperationVersion)]:
              record.serverOperationVersion,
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

/**
 * The server journal port over the same host table. Appends take the next per-scope version from
 * the scope counter (read-modify-write inside the caller's transaction, which the host serializes
 * per scope) and reject with `ScopeNotFoundError` when the scope row is absent.
 */
function createServerOperationLog(
  db: SqliteSyncDatabase,
  config: SqliteOperationLogConfig,
  scope: SqliteScopeConfig | undefined,
  transaction: TransactionRunner,
): ServerOperationLogPort {
  const { table, columns } = config;

  const payloadValue = (payload: Row): Row | string =>
    // A `json`-mode payload column takes the object; a text column takes its JSON form.
    columns.payload.dataType === 'json' ? payload : JSON.stringify(payload);

  const toRecord = (raw: RawJournalRow): ServerLogRecord => ({
    id: String(raw.id),
    scopeId: String(raw.storyId),
    userId: String(raw.userId),
    operationVersion: Number(raw.operationVersion),
    operationType: raw.operationType as ServerLogRecord['operationType'],
    entityType: String(raw.entityType),
    entityId: String(raw.entityId),
    payload: parsePayload(raw.payload) ?? {},
    entityVersion:
      raw.entityVersion === null || raw.entityVersion === undefined
        ? null
        : Number(raw.entityVersion),
    clientOperationId:
      raw.clientOperationId === null || raw.clientOperationId === undefined
        ? null
        : String(raw.clientOperationId),
    createdAt: new Date(raw.createdAt as string | number),
  });

  const toApplied = (raw: RawJournalRow): AppliedLogEntry => {
    const record = toRecord(raw);
    return {
      id: record.id,
      operationVersion: record.operationVersion,
      entityType: record.entityType,
      entityId: record.entityId,
      entityVersion: record.entityVersion,
    };
  };

  const requireServerColumn = <T>(column: T | undefined, name: string): T => {
    if (!column) {
      throw new Error(
        `SqliteSyncAdapter: operationLog column '${name}' is not configured; the server journal port needs it.`,
      );
    }
    return column;
  };

  const readRows = async (
    runner: SqliteSyncDatabase,
    where: unknown,
    options?: { limit?: number; columns?: Record<string, SQLiteColumn> },
  ): Promise<RawJournalRow[]> => {
    const query = options?.columns
      ? runner.select(options.columns).from(table)
      : runner.select().from(table);
    const withWhere = query.where(where as never);
    const limited = options?.limit === undefined ? withWhere : withWhere.limit(options.limit);
    return (await limited) as unknown as RawJournalRow[];
  };

  const appendIn = async (
    runner: SqliteSyncDatabase,
    entry: ServerLogEntry,
  ): Promise<AppliedLogEntry> => {
    let version: number;
    if (scope) {
      // Atomic increment: safe even when the caller holds no per-scope lock.
      const updated = (await runner
        .update(scope.table)
        .set({
          [columnKey(scope.table, scope.lastOperationVersion)]:
            sql`${scope.lastOperationVersion} + 1`,
        } as never)
        .where(eq(scope.id, entry.scopeId))
        .returning({ value: scope.lastOperationVersion })) as unknown as Array<{
        value: number;
      }>;
      if (!updated[0]) throw new ScopeNotFoundError(entry.scopeId);
      version = Number(updated[0].value);
    } else {
      const rows = (await runner
        .select({ value: max(columns.operationVersion) })
        .from(table)
        .where(eq(columns.scopeId, entry.scopeId))) as unknown as Array<{
        value: number | null;
      }>;
      version = Number(rows[0]?.value ?? 0) + 1;
    }

    const values: Record<string, unknown> = {
      [columnKey(table, columns.id)]: entry.id,
      [columnKey(table, columns.scopeId)]: entry.scopeId,
      [columnKey(table, columns.userId)]: entry.userId,
      [columnKey(table, columns.operationVersion)]: version,
      [columnKey(table, columns.operationType)]: entry.operationType,
      [columnKey(table, columns.entityType)]: entry.entityType,
      [columnKey(table, columns.entityId)]: entry.entityId,
      [columnKey(table, columns.payload)]: payloadValue(entry.payload),
      [columnKey(table, columns.createdAt)]: entry.operationTime
        ? new Date(entry.operationTime)
        : new Date(),
    };
    if (columns.entityVersion) {
      values[columnKey(table, columns.entityVersion)] = entry.entityVersion ?? null;
    }
    if (columns.clientOperationId) {
      values[columnKey(table, columns.clientOperationId)] = entry.clientOperationId ?? null;
    }
    await runner.insert(table).values(values as never);
    return {
      id: entry.id,
      operationVersion: version,
      entityType: entry.entityType,
      entityId: entry.entityId,
      entityVersion: entry.entityVersion ?? null,
    };
  };

  return {
    appendApplied(entry, uow) {
      if (uow) return appendIn(uow as unknown as SqliteSyncDatabase, entry);
      return transaction((unit) => appendIn(unit as unknown as SqliteSyncDatabase, entry));
    },

    async findIdempotent(scopeId, clientOperationId, uow) {
      const clientOperationIdColumn = requireServerColumn(
        columns.clientOperationId,
        'clientOperationId',
      );
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      const rows = await readRows(
        runner,
        and(eq(columns.scopeId, scopeId), eq(clientOperationIdColumn, clientOperationId)),
        { limit: 1 },
      );
      return rows[0] ? toApplied(rows[0]) : undefined;
    },

    async readPage(input, uow) {
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      const conditions = [
        eq(columns.scopeId, input.scopeId),
        sql`${columns.operationVersion} > ${input.afterVersion}`,
      ];
      if (input.entityType) conditions.push(eq(columns.entityType, input.entityType));
      const visibility = input.visibility;
      if (visibility?.entityType && visibility.onlyUserId) {
        conditions.push(
          // sql`` keeps the OR a single condition for `and` to consume.
          sql`(${columns.entityType} <> ${visibility.entityType} OR ${columns.userId} = ${visibility.onlyUserId})`,
        );
      }
      const rows = (await runner
        .select()
        .from(table)
        .where(and(...conditions))
        .orderBy(asc(columns.operationVersion))
        .limit(input.limit)) as unknown as RawJournalRow[];
      const maxRows = (await runner
        .select({ value: max(columns.operationVersion) })
        .from(table)
        .where(eq(columns.scopeId, input.scopeId))) as unknown as Array<{
        value: number | null;
      }>;
      return {
        entries: rows.map(toRecord),
        maxVersion: Number(maxRows[0]?.value ?? 0),
      };
    },

    async maxVersion(scopeId, uow) {
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      const rows = (await runner
        .select({ value: max(columns.operationVersion) })
        .from(table)
        .where(eq(columns.scopeId, scopeId))) as unknown as Array<{ value: number | null }>;
      return Number(rows[0]?.value ?? 0);
    },

    async findFirstOperation(scopeId, entityType, entityId, operationType, uow) {
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      const rows = (await runner
        .select()
        .from(table)
        .where(
          and(
            eq(columns.scopeId, scopeId),
            eq(columns.entityType, entityType),
            eq(columns.entityId, entityId),
            eq(columns.operationType, operationType),
          ),
        )
        .orderBy(asc(columns.operationVersion))
        .limit(1)) as unknown as RawJournalRow[];
      return rows[0] ? toRecord(rows[0]) : undefined;
    },

    async listForEntity(scopeId, entityType, entityId, uow) {
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      const rows = (await runner
        .select()
        .from(table)
        .where(
          and(
            eq(columns.scopeId, scopeId),
            eq(columns.entityType, entityType),
            eq(columns.entityId, entityId),
          ),
        )
        .orderBy(asc(columns.operationVersion))) as unknown as RawJournalRow[];
      return rows.map(toRecord);
    },

    async maxVersionForEntity(scopeId, entityType, entityId, uow) {
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      const rows = (await runner
        .select({ value: max(columns.operationVersion) })
        .from(table)
        .where(
          and(
            eq(columns.scopeId, scopeId),
            eq(columns.entityType, entityType),
            eq(columns.entityId, entityId),
          ),
        )) as unknown as Array<{ value: number | null }>;
      return Number(rows[0]?.value ?? 0);
    },

    async listForCompaction(scopeId, uow) {
      const runner = (uow as SqliteSyncDatabase | undefined) ?? db;
      const rows = (await runner
        .select({
          id: columns.id,
          entityType: columns.entityType,
          entityId: columns.entityId,
          userId: columns.userId,
          operationType: columns.operationType,
          operationVersion: columns.operationVersion,
          createdAt: columns.createdAt,
        })
        .from(table)
        .where(eq(columns.scopeId, scopeId))
        .orderBy(asc(columns.operationVersion))) as unknown as Array<Record<string, unknown>>;
      return rows.map((row) => ({
        id: String(row.id),
        entityType: String(row.entityType),
        entityId: String(row.entityId),
        userId: String(row.userId),
        operationType: String(row.operationType),
        operationVersion: Number(row.operationVersion),
        createdAt: new Date(row.createdAt as string | number),
      })) satisfies CompactableOperation[];
    },

    async squash(input, uow) {
      const squashIn = async (runner: SqliteSyncDatabase): Promise<{ removed: number }> => {
        let removed = 0;
        for (const run of input.runs) {
          const kept = await readRows(runner, eq(columns.id, run.keepId), { limit: 1 });
          // Rewrite first, delete second: a crash in between leaves the merged row beside the
          // originals, and the next plan finishes the job idempotently.
          if (!kept[0]) continue;
          await runner
            .update(table)
            .set({ [columnKey(table, columns.payload)]: payloadValue(run.mergedPayload) } as never)
            .where(eq(columns.id, run.keepId));
          if (run.deleteIds.length > 0) {
            await runner.delete(table).where(inArray(columns.id, [...run.deleteIds]));
            removed += run.deleteIds.length;
          }
        }
        return { removed };
      };
      if (uow) return squashIn(uow as unknown as SqliteSyncDatabase);
      return transaction((unit) => squashIn(unit as unknown as SqliteSyncDatabase));
    },
  };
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
export function createSqliteSyncAdapter(config: SqliteSyncAdapterConfig): SqliteSyncAdapter {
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
        throw new Error(`SqliteSyncAdapter: entity '${name}' has no table.`);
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

export type SqliteSyncOperation = LocalOperation;
