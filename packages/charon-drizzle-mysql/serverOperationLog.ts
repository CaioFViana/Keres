import { ScopeNotFoundError } from '@keres/charon';
import type {
  AppliedLogEntry,
  CompactableOperation,
  Row,
  ServerLogEntry,
  ServerLogRecord,
  ServerOperationLogPort,
} from '@keres/charon';
import { and, asc, eq, inArray, max, sql } from 'drizzle-orm';
import type { MysqlOperationLogConfig, MysqlScopeConfig, MysqlSyncDatabase } from './config';
import {
  affectedRows,
  columnKey,
  parsePayload,
  type RawJournalRow,
  type TransactionRunner,
} from './internal';

/**
 * The server journal port over the same host table. Appends take the next per-scope version from
 * the scope counter (increment inside the caller's transaction, which serializes per scope) and
 * reject with `ScopeNotFoundError` when the scope row is absent.
 */
export function createServerOperationLog(
  db: MysqlSyncDatabase,
  config: MysqlOperationLogConfig,
  scope: MysqlScopeConfig | undefined,
  transaction: TransactionRunner,
): ServerOperationLogPort {
  const { table, columns } = config;

  const payloadValue = (payload: Row): Row | string =>
    // A `json`-mode payload column takes the object; a text column takes its JSON form.
    columns.payload.dataType === 'json' ? payload : JSON.stringify(payload);

  // Rows come back keyed by the host's JS column names, which need not be the port's.
  const recordKeys = {
    id: columnKey(table, columns.id),
    scopeId: columnKey(table, columns.scopeId),
    userId: columnKey(table, columns.userId),
    operationVersion: columnKey(table, columns.operationVersion),
    operationType: columnKey(table, columns.operationType),
    entityType: columnKey(table, columns.entityType),
    entityId: columnKey(table, columns.entityId),
    payload: columnKey(table, columns.payload),
    createdAt: columnKey(table, columns.createdAt),
    entityVersion: columns.entityVersion
      ? columnKey(table, columns.entityVersion)
      : 'entityVersion',
    clientOperationId: columns.clientOperationId
      ? columnKey(table, columns.clientOperationId)
      : 'clientOperationId',
  };

  const toRecord = (raw: RawJournalRow): ServerLogRecord => ({
    id: String(raw[recordKeys.id]),
    scopeId: String(raw[recordKeys.scopeId]),
    userId: String(raw[recordKeys.userId]),
    operationVersion: Number(raw[recordKeys.operationVersion]),
    operationType: raw[recordKeys.operationType] as ServerLogRecord['operationType'],
    entityType: String(raw[recordKeys.entityType]),
    entityId: String(raw[recordKeys.entityId]),
    payload: parsePayload(raw[recordKeys.payload]) ?? {},
    entityVersion:
      raw[recordKeys.entityVersion] === null || raw[recordKeys.entityVersion] === undefined
        ? null
        : Number(raw[recordKeys.entityVersion]),
    clientOperationId:
      raw[recordKeys.clientOperationId] === null ||
      raw[recordKeys.clientOperationId] === undefined
        ? null
        : String(raw[recordKeys.clientOperationId]),
    createdAt: new Date(raw[recordKeys.createdAt] as string | number),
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
        `MysqlSyncAdapter: operationLog column '${name}' is not configured; the server journal port needs it.`,
      );
    }
    return column;
  };

  const readRows = async (
    runner: MysqlSyncDatabase,
    where: unknown,
    options?: { limit?: number },
  ): Promise<RawJournalRow[]> => {
    const query = runner
      .select()
      .from(table)
      .where(where as never);
    const limited = options?.limit === undefined ? query : query.limit(options.limit);
    return (await limited) as unknown as RawJournalRow[];
  };

  const appendIn = async (
    runner: MysqlSyncDatabase,
    entry: ServerLogEntry,
  ): Promise<AppliedLogEntry> => {
    let version: number;
    if (scope) {
      // Increment then read back inside the same transaction: the UPDATE locks the scope row,
      // so concurrent appends in other transactions serialize on it. MySQL has no RETURNING.
      const result = await runner
        .update(scope.table)
        .set({
          [columnKey(scope.table, scope.lastOperationVersion)]:
            sql`${scope.lastOperationVersion} + 1`,
        } as never)
        .where(eq(scope.id, entry.scopeId));
      const affected = affectedRows(result);
      if (affected === 0) throw new ScopeNotFoundError(entry.scopeId);
      const rows = (await runner
        .select({ value: scope.lastOperationVersion })
        .from(scope.table)
        .where(eq(scope.id, entry.scopeId))
        .limit(1)) as unknown as Array<{ value: number }>;
      if (!rows[0]) throw new ScopeNotFoundError(entry.scopeId);
      version = Number(rows[0].value);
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
      if (uow) return appendIn(uow as unknown as MysqlSyncDatabase, entry);
      return transaction((unit) => appendIn(unit as unknown as MysqlSyncDatabase, entry));
    },

    async findIdempotent(scopeId, clientOperationId, uow) {
      const clientOperationIdColumn = requireServerColumn(
        columns.clientOperationId,
        'clientOperationId',
      );
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
      const rows = await readRows(
        runner,
        and(eq(columns.scopeId, scopeId), eq(clientOperationIdColumn, clientOperationId)),
        { limit: 1 },
      );
      return rows[0] ? toApplied(rows[0]) : undefined;
    },

    async readPage(input, uow) {
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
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
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
      const rows = (await runner
        .select({ value: max(columns.operationVersion) })
        .from(table)
        .where(eq(columns.scopeId, scopeId))) as unknown as Array<{ value: number | null }>;
      return Number(rows[0]?.value ?? 0);
    },

    async findFirstOperation(scopeId, entityType, entityId, operationType, uow) {
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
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
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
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
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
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
      const runner = (uow as MysqlSyncDatabase | undefined) ?? db;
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
      const squashIn = async (runner: MysqlSyncDatabase): Promise<{ removed: number }> => {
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
      if (uow) return squashIn(uow as unknown as MysqlSyncDatabase);
      return transaction((unit) => squashIn(unit as unknown as MysqlSyncDatabase));
    },
  };
}
