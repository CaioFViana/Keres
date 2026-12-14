import type { Row, UnitOfWork } from '@keres/charon';
import { getTableColumns } from 'drizzle-orm';
import type { MySqlColumn, MySqlTable } from 'drizzle-orm/mysql-core';
import type { MysqlSyncDatabase } from './config';

/** A journal row as MySQL gives it back, before it is normalized into `LocalOperation`. */
export type RawJournalRow = Record<string, unknown>;

export type TransactionRunner = <T>(fn: (uow: UnitOfWork) => Promise<T>) => Promise<T>;

export function asDatabase(db: unknown): MysqlSyncDatabase {
  return db as MysqlSyncDatabase;
}

export function parsePayload(raw: unknown): Row | null {
  // A `json`-mode column already hands back the parsed object.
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
 * Drizzle names a column in a value object by its JavaScript key (`scopeId`), not by the database
 * name (`scope_id`). The table's column map already has that key, so we look it up rather than
 * relying on the table object being enumerable.
 */
export function columnKey(table: MySqlTable, column: MySqlColumn): string {
  for (const [key, value] of Object.entries(getTableColumns(table))) {
    if (value === column) return key;
  }
  return column.name;
}

export function affectedRows(result: unknown): number | undefined {
  const header = Array.isArray(result) ? result[0] : result;
  if (!header || typeof header !== 'object') return undefined;
  const record = header as Record<string, unknown>;
  if (typeof record.affectedRows === 'number') return record.affectedRows;
  if (typeof record.affected === 'number') return record.affected;
  return undefined;
}
