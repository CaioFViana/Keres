import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { WireValues } from '@/src/types/wireValues';
import { CLIENT_ENTITY_DEFINITIONS, getClientEntityDefinition } from '@/src/services/sync/clientEntityRegistry';
import {
  CLIENT_COMMON_PROTECTED_FIELDS,
  normalizeEntityColumns,
  omitProtectedFields,
} from './entityColumns';

export type EntityTable = SQLiteTable & Record<string, SQLiteColumn>;

/**
 * A map from entity name (the same one used in the operation log and in the
 * synchronization protocol) to the corresponding local table.
 *
 * It is derived from the client entity registry: the registry is the single list of synchronized
 * entities, and this map exists for the call sites that need a table chosen at runtime (conflict
 * resolution, global search, package export).
 */
export const ENTITY_TABLES: Record<string, EntityTable> = Object.fromEntries(
  CLIENT_ENTITY_DEFINITIONS.map((definition) => [definition.name, definition.table]),
) as Record<string, EntityTable>;

export type SyncableEntityName = string;

export function getEntityTable(entityType: string): EntityTable | undefined {
  return getClientEntityDefinition(entityType)?.table as EntityTable | undefined;
}

/**
 * A table's columns by name, for code that names the column at runtime (a sort key, a search field,
 * the id of a registry entity). A name the table does not have reads as undefined at runtime, so a
 * caller that takes the name from outside must check the column it gets back.
 */
export function columnsOf(table: SQLiteTable): Record<string, SQLiteColumn> {
  return table as unknown as Record<string, SQLiteColumn>;
}

/**
 * Normalizes an object coming from JSON into something drizzle accepts in a `.set()`:
 * it converts dates, discards protected fields and ignores keys that do not exist in the table.
 */
export function toEntityColumns(entityType: string, values: WireValues): WireValues {
  const definition = getClientEntityDefinition(entityType);
  if (!definition) {
    return {};
  }
  return normalizeEntityColumns(
    definition.table,
    new Set(definition.protectedFields ?? CLIENT_COMMON_PROTECTED_FIELDS),
    values,
  );
}

/** It discards local bookkeeping columns even when the entity is not in the registry. */
export function omitClientProtectedFields(
  entityType: string,
  payload: WireValues | undefined,
): WireValues {
  const definition = getClientEntityDefinition(entityType);
  return omitProtectedFields(
    new Set(definition?.protectedFields ?? CLIENT_COMMON_PROTECTED_FIELDS),
    payload,
  );
}
