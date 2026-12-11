import type { ServerOperationLogPort } from '@keres/sync';

/**
 * Conflict-response helpers for the API sync protocol. It derives the fields changed since a
 * client's base entity version and serializes database values for the client comparison screen;
 * it performs no authorization or entity mutation. The history it reads comes from the
 * `ServerOperationLogPort`; only the serialization is host-side.
 */

/** Fields used by sync bookkeeping, rather than editable entity content. */
const bookkeepingFields = new Set([
  'id',
  'storyId',
  'version',
  'createdAt',
  'updatedAt',
  'deletedAt',
]);

/**
 * Returns the content fields that changed after the client's entity version. A legacy row without
 * entityVersion makes the answer unknowable, so callers receive undefined rather than a false merge.
 */
export async function getChangedFieldsSinceVersion(
  serverOperationLog: ServerOperationLogPort,
  storyId: string,
  entityType: string,
  entityId: string,
  sinceVersion: number,
): Promise<string[] | undefined> {
  const rows = await serverOperationLog.listForEntity(storyId, entityType, entityId);
  if (rows.some((row) => row.entityVersion === null)) return undefined;

  const fields = new Set<string>();
  for (const row of rows) {
    if ((row.entityVersion as number) <= sinceVersion) continue;
    for (const key of Object.keys(row.payload ?? {})) {
      if (!bookkeepingFields.has(key)) fields.add(key);
    }
  }
  return Array.from(fields);
}

/** The server operation that last wrote the entity (its own log only, not a container's orders). */
export async function getEntityLastOperationVersion(
  serverOperationLog: ServerOperationLogPort,
  storyId: string,
  entityType: string,
  entityId: string,
): Promise<number | undefined> {
  const last = await serverOperationLog.maxVersionForEntity(storyId, entityType, entityId);
  return last > 0 ? last : undefined;
}

/** Converts database Date values before they are shown in the client's conflict comparison. */
export function serializeSyncEntity(entity: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(entity).map(([key, value]) => [
      key,
      value instanceof Date ? value.toISOString() : value,
    ]),
  );
}
