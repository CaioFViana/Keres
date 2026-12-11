import type { OperationLogEntityType } from '@keres/shared';
import { API_ENTITY_TABLES } from '@/db/entityTables';

/**
 * The physical table lookup the entity handlers and admin readers share. The map itself lives in
 * `db/entityTables.ts` (the dialect-parameterized storage mapping `db/chooseDB.ts` binds the
 * sync adapter to); this module keeps the lookup the handlers have always imported.
 */
export { API_ENTITY_TABLES };

export function getApiEntityTable(entityType: string) {
  return API_ENTITY_TABLES[entityType as OperationLogEntityType];
}
