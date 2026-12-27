import { getTableColumns } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { WireValues } from '@/src/types/wireValues';

/**
 * Pure column normalization for payloads coming from the wire.
 *
 * It lives below the entity registry so handlers can use it without importing the registry (which
 * imports them). The registry supplies the table and the protected-field list; this file only knows
 * how a JSON object becomes something Drizzle accepts in an `.set()`.
 *
 * Date fields arrive as strings in JSON while the local tables expect `Date`.
 */
export const ENTITY_DATE_FIELDS: ReadonlySet<string> = new Set([
  'createdAt',
  'updatedAt',
  'deletedAt',
]);

/** Identity and engine-administered columns, protected on every entity. */
export const CLIENT_COMMON_PROTECTED_FIELDS = [
  'id',
  'storyId',
  'serverId',
  'lastOperationLog',
  'lastServerSyncedLog',
  'lastPublicFavoriteLog',
  'myRole',
] as const;

/** The names a table really has, for filtering out keys a payload invented. */
export function entityColumnNames(table: SQLiteTable): Set<string> {
  return new Set(Object.keys(getTableColumns(table)));
}

/**
 * Converts dates, discards protected fields and ignores keys that do not exist in the table.
 * An entity the host does not store has no columns to write, so the result is empty.
 */
export function normalizeEntityColumns(
  table: SQLiteTable,
  protectedFields: ReadonlySet<string>,
  values: WireValues,
): WireValues {
  return normalizeWithColumns(entityColumnNames(table), protectedFields, values);
}

/** The same normalization when the caller already resolved the table's column names. */
export function normalizeWithColumns(
  columns: ReadonlySet<string>,
  protectedFields: ReadonlySet<string>,
  values: WireValues,
): WireValues {
  const normalized: WireValues = {};
  for (const [key, value] of Object.entries(values)) {
    if (protectedFields.has(key) || !columns.has(key)) {
      continue;
    }
    if (ENTITY_DATE_FIELDS.has(key)) {
      normalized[key] = value ? new Date(value) : null;
      continue;
    }
    normalized[key] = value;
  }
  return normalized;
}

/** Removes local bookkeeping columns even when the entity is not registered. */
export function omitProtectedFields(
  protectedFields: ReadonlySet<string>,
  payload: WireValues | undefined,
): WireValues {
  const out: WireValues = { ...(payload ?? {}) };
  for (const key of protectedFields) {
    delete out[key];
  }
  return out;
}
