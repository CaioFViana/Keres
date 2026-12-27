import type {
  AppliedOperationResult,
  LocalOperation,
  OperationLogPort,
  RemoteOperationRecord,
  Row,
  ScopeId,
  UnitOfWork,
} from '@keres/charon';
import { and, asc, desc, eq, inArray, isNull, max, sql } from 'drizzle-orm';
import type { Column, Table } from 'drizzle-orm';
import type { OperationLogConfig, ScopeConfig } from './config';
import type { DrizzleDialectHooks, SyncDatabaseLike } from './dialect';
import { columnKey, parsePayload, type RawJournalRow, type TransactionRunner } from './internal';

/** A corrupt stored payload read as absent, for batch listings (see `toLocal`). */
function parsePayloadOrNull(raw: unknown): Row | null {
  try {
    return parsePayload(raw);
  } catch {
    return null;
  }
}

/**
 * The journal port over the host's table. Reads project the row into `LocalOperation`; writes
 * update only the columns the port names, so host-only columns are left alone.
 */
export function createOperationLog<Db>(
  db: SyncDatabaseLike,
  config: OperationLogConfig<Table, Column>,
  scope: ScopeConfig<Table, Column> | undefined,
  transaction: TransactionRunner,
  hooks: DrizzleDialectHooks<Db>,
): OperationLogPort {
  const { table, columns } = config;

  const requireColumn = <T>(column: T | undefined, name: string): T => {
    if (!column) {
      throw new Error(
        `${hooks.label}: operationLog column '${name}' is not configured; the client journal port needs it.`,
      );
    }
    return column;
  };
  let checkedClientColumns:
    | {
        isSynced: Column;
        serverOperationVersion: Column;
        conflictState: Column;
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
  /**
   * Batch listings isolate a corrupt payload per row (`payload: null`): the push quarantines
   * such an operation and the pull skips it, so one bad row cannot abort the whole batch. A
   * single-row read (`readById`) keeps `parsePayload`'s throw instead - the caller asked for
   * that operation and must learn it is corrupt, never read it as an empty payload. An absent
   * payload (null column) is `null` either way.
   */
  const toLocal = (raw: RawJournalRow, isolateCorruptPayload: boolean): LocalOperation => ({
    id: String(raw[journalKeys.id]),
    scopeId: String(raw[journalKeys.scopeId]),
    userId: String(raw[journalKeys.userId]),
    operationVersion: Number(raw[journalKeys.operationVersion]),
    operationType: raw[journalKeys.operationType] as LocalOperation['operationType'],
    entityType: String(raw[journalKeys.entityType]),
    entityId: String(raw[journalKeys.entityId]),
    payload: isolateCorruptPayload
      ? parsePayloadOrNull(raw[journalKeys.payload])
      : parsePayload(raw[journalKeys.payload]),
    createdAt: new Date(raw[journalKeys.createdAt] as string | number),
    isSynced: hooks.isTrueValue(raw[columnKey(table, clientColumns().isSynced)]),
    serverOperationVersion:
      raw[columnKey(table, clientColumns().serverOperationVersion)] === null ||
      raw[columnKey(table, clientColumns().serverOperationVersion)] === undefined
        ? null
        : Number(raw[columnKey(table, clientColumns().serverOperationVersion)]),
    conflictState: (raw[columnKey(table, clientColumns().conflictState)] ??
      null) as LocalOperation['conflictState'],
  });

  const runnerOf = (uow?: UnitOfWork): SyncDatabaseLike =>
    (uow as unknown as SyncDatabaseLike | undefined) ?? db;

  const select = async (
    where: unknown,
    order?: unknown[],
    isolateCorruptPayload = false,
  ): Promise<LocalOperation[]> => {
    const query = db
      .select()
      .from(table)
      .where(where as never);
    const rows = (await (order
      ? query.orderBy(...(order as never[]))
      : query)) as unknown as RawJournalRow[];
    return rows.map((row) => toLocal(row, isolateCorruptPayload));
  };

  const nextVersion = async (scopeId: ScopeId, uow?: UnitOfWork): Promise<number> => {
    const runner = runnerOf(uow);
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
        true,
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
        true,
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
        undefined,
        true,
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
        undefined,
        true,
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
      const write = async (runner: SyncDatabaseLike) => {
        const version = await nextVersion(record.scopeId, uow);
        await hooks.insertIgnoringConflict(runner as unknown as Db, table, {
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
          [columnKey(table, clientColumns().serverOperationVersion)]: record.serverOperationVersion,
        } satisfies Row);
        if (scope) {
          await runner
            .update(scope.table)
            .set({ [columnKey(scope.table, scope.lastOperationVersion)]: version } as never)
            .where(eq(scope.id, record.scopeId));
        }
      };
      if (uow) {
        await write(runnerOf(uow));
        return;
      }
      await transaction((unit) => write(unit as unknown as SyncDatabaseLike));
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
