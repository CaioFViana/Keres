import type { Row, UnitOfWork } from '@keres/charon';
import { getTableColumns } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { SqliteSyncDatabase } from './config';

/** A journal row as SQLite gives it back, before it is normalized into `LocalOperation`. */
export type RawJournalRow = Record<string, unknown>;

export type TransactionRunner = <T>(fn: (uow: UnitOfWork) => Promise<T>) => Promise<T>;

export function asDatabase(db: unknown): SqliteSyncDatabase {
  return db as SqliteSyncDatabase;
}

export function parsePayload(raw: unknown): Row | null {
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
 * Drizzle names a column in a value object by its JavaScript key (`scopeId`), not by the database
 * name (`scope_id`). The table's column map already has that key, so we look it up rather than
 * relying on the table object being enumerable.
 */
export function columnKey(table: SQLiteTable, column: SQLiteColumn): string {
  for (const [key, value] of Object.entries(getTableColumns(table))) {
    if (value === column) return key;
  }
  return column.name;
}
