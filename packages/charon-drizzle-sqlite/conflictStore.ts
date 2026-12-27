import type {
  ConflictInsert,
  ConflictPatch,
  ConflictRow,
  ConflictStorePort,
  OperationLogPort,
  PendingConflictRow,
} from '@keres/charon';
import { and, asc, count, eq, isNull, lt, or } from 'drizzle-orm';
import type { SqliteConflictsConfig, SqliteOperationLogConfig, SqliteScopeConfig } from './config';
import { columnKey, type RawJournalRow, type TransactionRunner } from './internal';
import type { SqliteSyncDatabase } from './config';
import type { SqliteScopeStateConfig } from './config';

/**
 * The conflict-store slice of the shipped client database: every pending-conflict query the
 * coordinator and the pull cycle need, plus the sequenced local-operation append a resolution
 * records through. Rows are keyed by the host's JS column names; the port fields are mapped
 * through the declared columns, so a host naming its scope column `storyId` works by config.
 */
export interface SqliteConflictDeps {
  readonly db: SqliteSyncDatabase;
  readonly conflicts: SqliteConflictsConfig;
  readonly operationLog: SqliteOperationLogConfig;
  /** The adapter journal, for sequencing locally appended operations. */
  readonly journal: OperationLogPort;
  readonly scope?: SqliteScopeConfig;
  readonly scopeState?: SqliteScopeStateConfig;
  readonly newId: () => string;
  readonly transaction: TransactionRunner;
}

/** The store plus the three pending-conflict reads the client database port also exposes. */
export interface SqliteConflictAccess extends ConflictStorePort {
  readPendingConflicts(
    scopeId: string,
    entityType?: string,
    entityId?: string,
  ): Promise<PendingConflictRow[]>;
  detachLandedOperation(scopeId: string, operationId: string): Promise<boolean>;
  raiseConflictsServerVersion(
    scopeId: string,
    entityType: string,
    entityId: string,
    version: number | null | undefined,
  ): Promise<void>;
}

const parseIds = (raw: string): string[] => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
};

export function createSqliteConflictStore(deps: SqliteConflictDeps): SqliteConflictAccess {
  const { db, conflicts, operationLog, journal, scope, scopeState, newId, transaction } = deps;
  const { table, columns } = conflicts;
  const key = {
    id: columnKey(table, columns.id),
    scopeId: columnKey(table, columns.scopeId),
    entityType: columnKey(table, columns.entityType),
    entityId: columnKey(table, columns.entityId),
    localOperationType: columnKey(table, columns.localOperationType),
    localOperationIds: columnKey(table, columns.localOperationIds),
    localValues: columnKey(table, columns.localValues),
    serverValues: columnKey(table, columns.serverValues),
    clientVersion: columnKey(table, columns.clientVersion),
    serverVersion: columnKey(table, columns.serverVersion),
    reason: columnKey(table, columns.reason),
    message: columnKey(table, columns.message),
    status: columnKey(table, columns.status),
    resolution: columns.resolution ? columnKey(table, columns.resolution) : undefined,
    detectedAt: columnKey(table, columns.detectedAt),
    resolvedAt: columns.resolvedAt ? columnKey(table, columns.resolvedAt) : undefined,
  };

  const toRow = (raw: RawJournalRow): ConflictRow =>
    ({
      id: String(raw[key.id]),
      scopeId: String(raw[key.scopeId]),
      entityType: String(raw[key.entityType]),
      entityId: String(raw[key.entityId]),
      reason: String(raw[key.reason]),
      localOperationType: String(raw[key.localOperationType]),
      localOperationIds: String(raw[key.localOperationIds]),
      localValues: String(raw[key.localValues]),
      serverValues: (raw[key.serverValues] ?? null) as string | null,
      clientVersion: (raw[key.clientVersion] ?? null) as number | null,
      serverVersion: (raw[key.serverVersion] ?? null) as number | null,
      message: (raw[key.message] ?? null) as string | null,
      status: String(raw[key.status]),
      resolution: key.resolution ? ((raw[key.resolution] ?? null) as string | null) : null,
      detectedAt: raw[key.detectedAt] as Date,
      resolvedAt: key.resolvedAt ? ((raw[key.resolvedAt] ?? null) as Date | null) : null,
    }) as ConflictRow;

  const toPending = (row: ConflictRow): PendingConflictRow => ({
    id: row.id,
    entityType: row.entityType,
    entityId: row.entityId,
    localOperationType: row.localOperationType,
    localOperationIds: row.localOperationIds,
    serverValues: row.serverValues,
    serverVersion: row.serverVersion,
    reason: row.reason,
    message: row.message,
  });

  const pendingWhere = (scopeId?: string) =>
    scopeId
      ? and(eq(columns.status, 'pending'), eq(columns.scopeId, scopeId))
      : eq(columns.status, 'pending');

  const selectRows = async (where: unknown, orderOldest = false): Promise<RawJournalRow[]> => {
    const query = db
      .select()
      .from(table)
      .where(where as never);
    const ordered = orderOldest ? query.orderBy(asc(columns.detectedAt)) : query;
    return (await ordered) as unknown as RawJournalRow[];
  };

  const requireJournalColumn = <T>(column: T | undefined, name: string): T => {
    if (!column) {
      throw new Error(
        `SqliteClientDatabase: operationLog column '${name}' is not configured; appending a local operation needs it.`,
      );
    }
    return column;
  };

  const localUserId = async (scopeId: string): Promise<string> => {
    if (!scopeState) return 'local_user';
    const rows = (await db
      .select()
      .from(scopeState.table)
      .where(eq(scopeState.key, scopeId))
      .limit(1)) as unknown as RawJournalRow[];
    const userId = rows[0]?.userId;
    return typeof userId === 'string' && userId ? userId : 'local_user';
  };

  return {
    async getById(id) {
      const rows = await selectRows(eq(columns.id, id));
      return rows[0] ? toRow(rows[0]) : undefined;
    },

    async findPending(scopeId, entityType, entityId) {
      const rows = await selectRows(
        and(
          eq(columns.scopeId, scopeId),
          eq(columns.entityType, entityType),
          eq(columns.entityId, entityId),
          eq(columns.status, 'pending'),
        ),
      );
      return rows[0] ? toRow(rows[0]) : undefined;
    },

    async listPending(scopeId) {
      return (await selectRows(pendingWhere(scopeId), true)).map(toRow);
    },

    async countPending(scopeId) {
      const rows = (await db
        .select({ value: count() })
        .from(table)
        .where(pendingWhere(scopeId) as never)) as unknown as Array<{ value: number }>;
      return Number(rows[0]?.value ?? 0);
    },

    async insert(row: ConflictInsert) {
      await db.insert(table).values({
        [key.id]: row.id,
        [key.scopeId]: row.scopeId,
        [key.entityType]: row.entityType,
        [key.entityId]: row.entityId,
        [key.reason]: row.reason,
        [key.localOperationType]: row.localOperationType,
        [key.localOperationIds]: row.localOperationIds,
        [key.localValues]: row.localValues,
        [key.serverValues]: row.serverValues,
        [key.clientVersion]: row.clientVersion,
        [key.serverVersion]: row.serverVersion,
        [key.message]: row.message,
        [key.status]: 'pending',
        ...(key.resolution ? { [key.resolution]: null } : {}),
        [key.detectedAt]: row.detectedAt,
        ...(key.resolvedAt ? { [key.resolvedAt]: null } : {}),
      } as never);
    },

    async update(id: string, patch: ConflictPatch) {
      const patchKeys: Record<string, string | undefined> = {
        status: key.status,
        resolution: key.resolution,
        resolvedAt: key.resolvedAt,
        reason: key.reason,
        localOperationType: key.localOperationType,
        localOperationIds: key.localOperationIds,
        localValues: key.localValues,
        serverValues: key.serverValues,
        clientVersion: key.clientVersion,
        serverVersion: key.serverVersion,
        message: key.message,
      };
      const changes: Record<string, unknown> = {};
      for (const [field, value] of Object.entries(patch)) {
        if (value === undefined) continue;
        const columnName = patchKeys[field];
        if (columnName) changes[columnName] = value;
      }
      if (Object.keys(changes).length === 0) return;
      await db
        .update(table)
        .set(changes as never)
        .where(eq(columns.id, id));
    },

    async appendLocalOperation(input) {
      const logTable = operationLog.table;
      const logColumns = operationLog.columns;
      const version = await journal.nextLocalVersion(input.scopeId);
      const userId = await localUserId(input.scopeId);
      const write = async (runner: SqliteSyncDatabase) => {
        await runner.insert(logTable).values({
          [columnKey(logTable, logColumns.id)]: newId(),
          [columnKey(logTable, logColumns.scopeId)]: input.scopeId,
          [columnKey(logTable, logColumns.userId)]: userId,
          [columnKey(logTable, logColumns.operationVersion)]: version,
          [columnKey(logTable, logColumns.operationType)]: input.operationType,
          [columnKey(logTable, logColumns.entityType)]: input.entityType,
          [columnKey(logTable, logColumns.entityId)]: input.entityId,
          [columnKey(logTable, logColumns.payload)]: JSON.stringify(input.payload),
          [columnKey(logTable, logColumns.createdAt)]: new Date(),
          [columnKey(logTable, requireJournalColumn(logColumns.isSynced, 'isSynced'))]: false,
          [columnKey(
            logTable,
            requireJournalColumn(logColumns.serverOperationVersion, 'serverOperationVersion'),
          )]: null,
          [columnKey(logTable, requireJournalColumn(logColumns.conflictState, 'conflictState'))]:
            null,
        } as never);
        if (scope) {
          await runner
            .update(scope.table)
            .set({ [columnKey(scope.table, scope.lastOperationVersion)]: version } as never)
            .where(eq(scope.id, input.scopeId));
        }
      };
      await transaction(async (unit) => {
        await write(unit as unknown as SqliteSyncDatabase);
      });
    },

    async readPendingConflicts(scopeId, entityType?, entityId?) {
      const rows = await selectRows(
        and(
          eq(columns.scopeId, scopeId),
          eq(columns.status, 'pending'),
          ...(entityType ? [eq(columns.entityType, entityType)] : []),
          ...(entityId ? [eq(columns.entityId, entityId)] : []),
        ),
      );
      return rows.map((raw) => toPending(toRow(raw)));
    },

    async detachLandedOperation(scopeId, operationId) {
      const rows = await selectRows(pendingWhere(scopeId));
      let changed = false;
      for (const raw of rows) {
        const ids = parseIds(String(raw[key.localOperationIds]));
        if (!ids.includes(operationId)) continue;
        const remaining = ids.filter((id) => id !== operationId);
        const changes: Record<string, unknown> = {
          [key.localOperationIds]: remaining.length > 0 ? JSON.stringify(remaining) : '[]',
        };
        if (remaining.length === 0) {
          changes[key.status] = 'resolved';
          if (key.resolution) changes[key.resolution] = 'keep_local';
          if (key.resolvedAt) changes[key.resolvedAt] = new Date();
        }
        await db
          .update(table)
          .set(changes as never)
          .where(eq(columns.id, String(raw[key.id])));
        changed = true;
      }
      return changed;
    },

    async raiseConflictsServerVersion(scopeId, entityType, entityId, version) {
      if (typeof version !== 'number') return;
      await db
        .update(table)
        .set({ [key.serverVersion]: version } as never)
        .where(
          and(
            eq(columns.scopeId, scopeId),
            eq(columns.entityType, entityType),
            eq(columns.entityId, entityId),
            eq(columns.status, 'pending'),
            or(isNull(columns.serverVersion), lt(columns.serverVersion, version)),
          ),
        );
    },
  };
}
