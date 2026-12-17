import type { Row, UnitOfWork } from '@keres/charon';
import { getTableColumns, type Column, type Table } from 'drizzle-orm';

/** A journal row as the driver gives it back, before it is normalized into `LocalOperation`. */
export type RawJournalRow = Record<string, unknown>;

export type TransactionRunner = <T>(fn: (uow: UnitOfWork) => Promise<T>) => Promise<T>;

/** Casts the host's erased handle to the dialect's database type. */
export function asDatabase<Db>(db: unknown): Db {
  return db as Db;
}

export function parsePayload(raw: unknown): Row | null {
  // A `json`-mode column (and every Postgres `jsonb`) already hands back the parsed object.
  if (raw && typeof raw === 'object') return raw as Row;
  if (typeof raw !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // A stored payload that is not JSON is corruption, not an empty payload: surface it instead
    // of letting it become `{}` downstream and silently change what the operation says.
    throw new Error(`Stored operation payload is not valid JSON (${raw.length} chars).`);
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Stored operation payload is not a JSON object.');
  }
  return parsed as Row;
}

/**
 * Drizzle names a column in a value object by its JavaScript key (`scopeId`), not by the database
 * name (`scope_id`). The table's column map already has that key, so we look it up rather than
 * relying on the table object being enumerable.
 */
export function columnKey(table: Table, column: Column): string {
  for (const [key, value] of Object.entries(getTableColumns(table))) {
    if (value === column) return key;
  }
  return column.name;
}

/**
 * Rows a guarded MySQL update actually changed. The mysql2 promise driver returns
 * `[ResultSetHeader, ...]`; other bindings may differ, so unknown shapes yield `undefined` and
 * the caller falls back to a read-back check.
 */
export function affectedRows(result: unknown): number | undefined {
  const candidates: unknown[] = [
    result,
    Array.isArray(result) ? result[0] : undefined,
    (result as { affectedRows?: unknown } | null)?.affectedRows,
    Array.isArray(result)
      ? (result[0] as { affectedRows?: unknown } | null)?.affectedRows
      : undefined,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
  }
  return undefined;
}

/** Whether a driver error reports a duplicate primary key, unwrapping driver-side causes. */
export function isDuplicateKeyError(error: unknown): boolean {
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
