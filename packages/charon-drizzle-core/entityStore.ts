import {
  StaleVersionError,
  type EntityStore,
  type Row,
  type ScopeId,
  type UnitOfWork,
} from '@keres/charon';
import { and, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { getTableColumns, type Column, type Table } from 'drizzle-orm';
import type { SyncEntityConfig } from './config';
import type { DrizzleDialectHooks, SyncDatabaseLike } from './dialect';

/**
 * The generic entity store over a host table. Id, scope, OCC version and tombstone columns are
 * the conventions every synchronized table shares, so the host only names the table. The two
 * dialect spellings it needs (guarded-update count) come from the hooks.
 */
export function createEntityStore<Db>(
  db: SyncDatabaseLike,
  table: Table,
  config: SyncEntityConfig | undefined,
  hooks: DrizzleDialectHooks<Db>,
): EntityStore {
  const columns = getTableColumns(table) as Record<string, Column>;
  const idKey = config?.columns?.id ?? 'id';
  const scopeKey = config?.columns?.scopeId ?? 'scopeId';
  const versionKey = config?.columns?.version ?? 'version';
  const isDeletedKey = config?.columns?.isDeleted ?? 'isDeleted';
  const deletedAtKey = config?.columns?.deletedAt ?? 'deletedAt';
  const idColumn = columns[idKey]!;
  const deletedColumn = columns[isDeletedKey]!;
  const scopeColumn = columns[scopeKey]!;
  const versionColumn = columns[versionKey]!;

  const runnerOf = (uow?: UnitOfWork): SyncDatabaseLike =>
    (uow as unknown as SyncDatabaseLike | undefined) ?? db;

  const read = async (id: string, uow?: UnitOfWork): Promise<Row | undefined> => {
    const runner = runnerOf(uow);
    const rows = (await runner
      .select()
      .from(table)
      .where(eq(idColumn, id))
      .limit(1)) as unknown as Row[];
    return rows[0];
  };

  const write = async (id: string, changes: Row, uow?: UnitOfWork): Promise<void> => {
    const runner = runnerOf(uow);
    await runner
      .update(table)
      .set(changes as never)
      .where(eq(idColumn, id));
  };

  return {
    get: read,

    async insert(row: Row, uow?: UnitOfWork): Promise<void> {
      const runner = runnerOf(uow);
      await runner.insert(table).values(row as never);
    },

    async update(
      id: string,
      expectedVersion: number,
      changes: Row,
      uow?: UnitOfWork,
    ): Promise<{ version: number }> {
      const runner = runnerOf(uow);
      // One guarded statement: the loser of a race based on the same version matches no row
      // instead of overwriting the winner (a read-check-write would let both through).
      const where = and(eq(idColumn, id), eq(versionColumn, expectedVersion)) as SQL;
      const affected = await hooks.guardedUpdateCount(
        runner as unknown as Db,
        table,
        { ...changes, [versionKey]: expectedVersion + 1 },
        where,
        idColumn,
      );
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
      const runner = runnerOf(uow);
      const conditions = [eq(idColumn, id), eq(deletedColumn, false)];
      if (expectedVersion !== undefined) {
        conditions.push(eq(versionColumn, expectedVersion));
      }
      const affected = await hooks.guardedUpdateCount(
        runner as unknown as Db,
        table,
        {
          [isDeletedKey]: true,
          [deletedAtKey]: new Date(at),
          ...(expectedVersion !== undefined ? { [versionKey]: expectedVersion + 1 } : {}),
        },
        and(...conditions) as SQL,
        idColumn,
      );
      if (affected !== undefined ? affected > 0 : false) return;
      const current = await read(id, uow);
      if (!current || current[isDeletedKey] === true) return;
      if (expectedVersion !== undefined) {
        throw new StaleVersionError(id, expectedVersion, Number(current[versionKey]));
      }
      await write(id, { [isDeletedKey]: true, [deletedAtKey]: new Date(at) }, uow);
    },

    async findLiveTwin(scopeId: ScopeId, row: Row, uow?: UnitOfWork): Promise<Row | undefined> {
      const naturalKey = config?.naturalKey;
      if (!naturalKey?.length) return undefined;
      const runner = runnerOf(uow);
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
      const runner = runnerOf(uow);
      const rows = (await runner
        .select({ value: sql<number>`count(*)` })
        .from(table)
        .where(and(inArray(scopeColumn, scopeIds), eq(deletedColumn, false)))) as unknown as Array<{
        value: number;
      }>;
      return Number(rows[0]!.value);
    },

    async findDeleted(scopeId?: ScopeId, uow?: UnitOfWork): Promise<Row[]> {
      const runner = runnerOf(uow);
      const where =
        scopeId === undefined
          ? eq(deletedColumn, true)
          : and(eq(deletedColumn, true), eq(scopeColumn, scopeId));
      const rows = (await runner.select().from(table).where(where)) as unknown as Row[];
      return rows;
    },
  } satisfies EntityStore;
}
