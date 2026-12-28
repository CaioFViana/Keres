import type {
  ClientDatabasePort,
  ConflictStorePort,
  LocalOperation,
  LocalOperationRow,
  RemoteOperationWrite,
  Row,
  ScopeFingerprint,
  ScopeSyncState,
  UnitOfWork,
} from '@keres/charon';
import { count, eq, getTableColumns, inArray, isNull, max, and } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { createSqliteConflictStore, type SqliteConflictAccess } from './conflictStore';
import type { SqliteClientDatabaseConfig, SqliteSyncAdapter, SqliteSyncDatabase } from './config';
import { asDatabase, columnKey, type TransactionRunner } from './internal';

/**
 * The shipped client database: the journal through the adapter's operation log port, the
 * scope state over the declared state row, entities over the declared tables (with the
 * configured column names), and conflicts through the conflict store beside it. One object
 * implements both client ports; the host wires it into the engine and the coordinator.
 */

const DATE_FIELDS: ReadonlySet<string> = new Set(['createdAt', 'updatedAt', 'deletedAt']);

let fallbackCounter = 0;
const defaultNewId = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `op-${Date.now()}-${++fallbackCounter}`;

export interface SqliteClientDatabaseDeps {
  readonly adapter: SqliteSyncAdapter;
  readonly transaction: TransactionRunner;
}

export function createSqliteClientDatabaseWithAdapter(
  deps: SqliteClientDatabaseDeps,
  config: SqliteClientDatabaseConfig,
): ClientDatabasePort & ConflictStorePort {
  const { adapter, transaction } = deps;
  const db = asDatabase(config.db) as SqliteSyncDatabase;
  const journal = adapter.operationLog;
  const newId = config.newId ?? defaultNewId;

  const conflictAccess: SqliteConflictAccess = createSqliteConflictStore({
    db,
    conflicts: config.conflicts,
    operationLog: config.operationLog,
    journal,
    scope: config.scope,
    scopeState: config.scopeState,
    newId,
    transaction,
  });

  const toRow = (operation: LocalOperation): LocalOperationRow =>
    ({
      id: operation.id,
      scopeId: operation.scopeId,
      userId: operation.userId,
      operationVersion: operation.operationVersion,
      operationType: operation.operationType,
      entityType: operation.entityType,
      entityId: operation.entityId,
      payload: JSON.stringify(operation.payload),
      createdAt: operation.createdAt,
      isSynced: operation.isSynced,
      serverOperationVersion: operation.serverOperationVersion,
      conflictState: operation.conflictState,
      ...(config.scopeColumnName ? { [config.scopeColumnName]: operation.scopeId } : {}),
    }) as LocalOperationRow;

  // --- Scope state ---

  const state = config.scopeState;
  const stateKey = columnKey(state.table, state.key);
  const stateVersionKey = state.version ? columnKey(state.table, state.version) : undefined;
  const stateFieldKeys = {
    lastServerSyncedLog: columnKey(state.table, state.fields.lastServerSyncedLog),
    extrasCursor: columnKey(state.table, state.fields.extrasCursor),
    myRole: state.fields.myRole ? columnKey(state.table, state.fields.myRole) : undefined,
  };
  const stateExtraKeys = Object.fromEntries(
    Object.entries(state.extraFields ?? {}).map(([name, column]) => [
      name,
      columnKey(state.table, column),
    ]),
  );
  const stateWritableKeys = Object.fromEntries(
    Object.entries(state.writableFields ?? {}).map(([name, column]) => [
      name,
      columnKey(state.table, column),
    ]),
  );

  const numberOrNull = (value: unknown): number | null =>
    value === null || value === undefined ? null : Number(value);

  const readScopeState = async (scopeId: string): Promise<Record<string, unknown> | undefined> => {
    const rows = (await db
      .select()
      .from(state.table)
      .where(eq(state.key, scopeId))
      .limit(1)) as unknown as Array<Record<string, unknown>>;
    return rows[0];
  };

  // --- Entities ---

  const entityColumnsOf = (entityType: string): Record<string, unknown> => {
    const table = config.tables[entityType];
    return table ? (getTableColumns(table) as unknown as Record<string, unknown>) : {};
  };
  const scopeKeyOf = (entityType: string): string =>
    config.entities?.[entityType]?.columns?.scopeId ?? 'scopeId';
  const idKeyOf = (entityType: string): string =>
    config.entities?.[entityType]?.columns?.id ?? 'id';
  const idColumnOf = (entityType: string) => {
    const table = config.tables[entityType] as SQLiteTable | undefined;
    return table ? (entityColumnsOf(entityType)[idKeyOf(entityType)] as never) : undefined;
  };

  const database: ClientDatabasePort = {
    async scope(scopeId) {
      const row = await readScopeState(scopeId);
      if (!row) return undefined;
      const extras = Object.fromEntries(
        Object.entries(stateExtraKeys).map(([name, key]) => [name, row[key]]),
      );
      return {
        ...extras,
        id: String(row[stateKey]),
        version: stateVersionKey ? Number(row[stateVersionKey] ?? 1) : 1,
        lastServerSyncedLog: numberOrNull(row[stateFieldKeys.lastServerSyncedLog]),
        extrasCursor: numberOrNull(row[stateFieldKeys.extrasCursor]),
        ...(stateFieldKeys.myRole
          ? { myRole: (row[stateFieldKeys.myRole] ?? null) as string | null }
          : {}),
      } as ScopeSyncState;
    },

    async writeScopeSyncState(scopeId, values) {
      const changes: Record<string, unknown> = {};
      if (values.lastServerSyncedLog !== undefined) {
        changes[stateFieldKeys.lastServerSyncedLog] = values.lastServerSyncedLog;
      }
      if (values.extrasCursor !== undefined) {
        changes[stateFieldKeys.extrasCursor] = values.extrasCursor;
      }
      if (values.myRole !== undefined && stateFieldKeys.myRole) {
        changes[stateFieldKeys.myRole] = values.myRole;
      }
      for (const [name, key] of Object.entries(stateWritableKeys)) {
        if (values[name] !== undefined) changes[key] = values[name];
      }
      if (Object.keys(changes).length === 0) return;
      await db
        .update(state.table)
        .set(changes as never)
        .where(eq(state.key, scopeId));
    },

    async readPushable(scopeId) {
      return (await journal.readPushable(scopeId)).map(toRow);
    },

    async readPendingForEntity(scopeId, entityType, entityId) {
      return (await journal.readPendingForEntity(scopeId, entityType, entityId)).map(toRow);
    },

    async readById(id) {
      const operation = await journal.readById(id);
      return operation ? toRow(operation) : undefined;
    },

    async readIncorporatedOperations(scopeId, afterServerVersion) {
      return (await journal.readSyncedSince(scopeId, afterServerVersion)).map(toRow);
    },

    hasServerEcho(scopeId, serverOperationVersion, entityType, entityId) {
      return journal.hasServerEcho(scopeId, serverOperationVersion, entityType, entityId);
    },

    maxServerVersionForEntity(scopeId, entityType, entityId) {
      return journal.maxServerVersionForEntity(scopeId, entityType, entityId);
    },

    markApplied(id, serverOperationVersion) {
      return journal.markApplied([id], { operationVersion: serverOperationVersion });
    },

    markBatchApplied(ids, firstServerVersion) {
      return journal.markBatchApplied(ids, firstServerVersion);
    },

    setConflictState(id, state) {
      return journal.setConflictState(id, state);
    },

    markAbandoned(ids) {
      return journal.markAbandoned(ids);
    },

    setPayload(id, payload) {
      return journal.setPayload(id, payload as Row);
    },

    appendRemote(operation: RemoteOperationWrite, tx?: unknown) {
      return journal.appendRemote(
        {
          id: operation.id ?? newId(),
          scopeId: operation.scopeId,
          userId: operation.userId,
          operationType: operation.operationType as 'create' | 'update' | 'delete',
          entityType: operation.entityType,
          entityId: operation.entityId,
          payload: operation.payload as Row,
          operationTime: operation.operationTime,
          serverOperationVersion: operation.serverOperationVersion,
        },
        tx as UnitOfWork | undefined,
      );
    },

    async trim(scopeId) {
      if (config.trim) {
        await config.trim(scopeId);
        return;
      }
      await journal.trimSynced(scopeId, config.keepSyncedOperations ?? 500);
    },

    transaction(run) {
      return adapter.transaction.run((uow) => run(uow));
    },

    entityExists(entityType) {
      return config.tables[entityType] !== undefined;
    },

    entityHasScopeColumn(entityType) {
      return scopeKeyOf(entityType) in entityColumnsOf(entityType);
    },

    entityColumns(entityType, values) {
      const table = config.tables[entityType];
      if (!table) return {};
      const columns = entityColumnsOf(entityType);
      const protectedFields = new Set(config.entities?.[entityType]?.protectedFields ?? []);
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(values)) {
        if (value === undefined || protectedFields.has(key) || !(key in columns)) continue;
        out[key] =
          DATE_FIELDS.has(key) && value !== null && !(value instanceof Date)
            ? new Date(value as string)
            : value;
      }
      return out;
    },

    async readEntity(entityType, id, tx?: unknown) {
      const table = config.tables[entityType];
      const idColumn = idColumnOf(entityType);
      if (!table || !idColumn) return undefined;
      const runner = (tx as SqliteSyncDatabase | undefined) ?? db;
      const rows = (await runner
        .select()
        .from(table)
        .where(eq(idColumn, id))
        .limit(1)) as unknown as Array<Record<string, unknown>>;
      return rows[0];
    },

    async writeEntityFields(entityType, id, fields, tx?: unknown) {
      const table = config.tables[entityType];
      const idColumn = idColumnOf(entityType);
      if (!table || !idColumn) return;
      const runner = (tx as SqliteSyncDatabase | undefined) ?? db;
      await runner
        .update(table)
        .set(fields as never)
        .where(eq(idColumn, id));
    },

    async scopeFingerprint(scopeId): Promise<ScopeFingerprint> {
      const extrasType = config.extrasEntityType;
      if (!extrasType) return { count: 0, maxVersion: 0 };
      const table = config.tables[extrasType];
      if (!table) return { count: 0, maxVersion: 0 };
      const columns = entityColumnsOf(extrasType);
      const scopeColumn = columns[scopeKeyOf(extrasType)] as never;
      const versionKey = config.entities?.[extrasType]?.columns?.version ?? 'version';
      const versionColumn = columns[versionKey] as never;
      const selection = versionColumn
        ? { count: count(), maxVersion: max(versionColumn) }
        : { count: count() };
      const rows = (await db
        .select(selection as never)
        .from(table)
        .where(scopeColumn ? eq(scopeColumn, scopeId) : undefined)) as unknown as Array<{
        count: number;
        maxVersion: number | null;
      }>;
      return {
        count: Number(rows[0]?.count ?? 0),
        maxVersion: Number(rows[0]?.maxVersion ?? 0),
      };
    },

    readPendingConflicts: conflictAccess.readPendingConflicts,
    detachLandedOperation: conflictAccess.detachLandedOperation,
    raiseConflictsServerVersion: conflictAccess.raiseConflictsServerVersion,

    async anyOperationPending(ids) {
      if (ids.length === 0) return false;
      const { columns } = config.operationLog;
      if (!columns.isSynced || !columns.conflictState) {
        throw new Error(
          "SqliteClientDatabase: operationLog columns 'isSynced'/'conflictState' are not configured.",
        );
      }
      const rows = (await db
        .select({ id: columns.id })
        .from(config.operationLog.table)
        .where(
          and(
            inArray(columns.id, [...ids]),
            eq(columns.isSynced, false),
            isNull(columns.conflictState),
          ),
        )) as unknown as Array<{ id: string }>;
      return rows.length > 0;
    },
  };

  return {
    ...database,
    getById: conflictAccess.getById,
    findPending: conflictAccess.findPending,
    listPending: conflictAccess.listPending,
    countPending: conflictAccess.countPending,
    insert: conflictAccess.insert,
    update: conflictAccess.update,
    appendLocalOperation: conflictAccess.appendLocalOperation,
  };
}
