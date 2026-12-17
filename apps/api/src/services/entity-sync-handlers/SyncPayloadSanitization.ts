import type { StoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { omitSyncImmutableFields, SYNC_CLIENT_IMMUTABLE_FIELD_SET } from '@keres/shared';
import type { z } from 'zod';
import { SyncConflictError } from './SyncConflictError';
import { syncValuesMatch } from './syncValueComparison';

/**
 * The payload-shaping rules every entity handler shares: what gets written, what gets relayed to
 * other devices in the log, and what a resent create is compared against. `BaseSyncEntityHandler`
 * delegates here so the class stays a table/mechanics binding while the rules live in one place.
 */
export type PayloadSanitizationSchemas = {
  createSchema: z.ZodType<Record<string, unknown>>;
  updateSchema: z.ZodType<Record<string, unknown>>;
  fixedFields: readonly string[];
  entityName: string;
  /** The handler's log-shaping hook (subclasses override it); called as a method-like closure. */
  payloadForLog: (
    parsed: Record<string, unknown>,
    actingUserId?: string,
  ) => Record<string, unknown>;
};

export function stripImmutableFields(changes: Record<string, unknown>): void {
  for (const field of SYNC_CLIENT_IMMUTABLE_FIELD_SET) {
    delete changes[field];
  }
}

export function defaultPayloadForLog(parsed: Record<string, unknown>): Record<string, unknown> {
  return omitSyncImmutableFields(parsed);
}

/** Zod `.partial()` keeps `.default()` active; without this, a name-only patch would reset isFavorite. */
export function keepOnlyProvidedKeys(
  parsed: Record<string, unknown>,
  provided: Record<string, unknown>,
): void {
  for (const key of Object.keys(parsed)) {
    if (!(key in provided)) delete parsed[key];
  }
}

/**
 * `storyId`/`userId`/`id` in an update's body are a transplant or identity theft. `version` is the OCC
 * base and stays out of this check.
 */
export function assertNoImmutableFieldWrites(
  entityName: string,
  changes: Record<string, unknown>,
): void {
  const attempted = ['id', 'storyId', 'userId', 'authorUserId', 'lastOperationVersion'].filter(
    (field) => changes[field] !== undefined,
  );
  if (attempted.length === 0) return;
  throw new SyncConflictError(
    'unauthorized',
    `Cannot write server-managed field(s) ${attempted.join(', ')} on ${entityName}.`,
  );
}

export function sanitizePayloadForLog(
  schemas: PayloadSanitizationSchemas,
  update: StoryUpdate,
  actingUserId: string,
): Record<string, unknown> {
  if (update.type === 'create') {
    const parsed = schemas.createSchema.parse(update.data) as Record<string, unknown>;
    return schemas.payloadForLog(parsed, actingUserId);
  }
  if (update.type === 'update') {
    const incoming: Record<string, unknown> = { ...(update as UpdateStoryUpdate).changes };
    for (const field of schemas.fixedFields) delete incoming[field];
    const restoreRequested = incoming.isDeleted === false;
    delete incoming.isDeleted;
    delete incoming.deletedAt;
    const parsed = schemas.updateSchema.parse(incoming) as Record<string, unknown>;
    keepOnlyProvidedKeys(parsed, incoming);
    const payload = schemas.payloadForLog(parsed, actingUserId);
    if (restoreRequested) {
      payload.isDeleted = false;
      payload.deletedAt = null;
    }
    return payload;
  }
  if (update.type === 'delete') {
    return { id: update.id };
  }
  return {};
}

export function createPayloadMatches(
  createSchema: z.ZodType<Record<string, unknown>>,
  existing: Record<string, unknown>,
  incomingData: Record<string, unknown>,
): boolean {
  let parsed: Record<string, unknown>;
  try {
    parsed = createSchema.parse(incomingData) as Record<string, unknown>;
  } catch {
    return false;
  }
  for (const [key, value] of Object.entries(parsed)) {
    // `userId`/`authorUserId` are in the immutable set, so they skip here too.
    if (SYNC_CLIENT_IMMUTABLE_FIELD_SET.has(key)) continue;
    if (value === undefined) continue;
    if (!syncValuesMatch(existing?.[key], value)) {
      return false;
    }
  }
  return true;
}
