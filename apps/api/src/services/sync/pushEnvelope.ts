import type { StoryUpdate, SyncConflict } from '@keres/shared';
import { safeParseStoryUpdate } from '@keres/shared';
import {
  readPushEnvelope as readGenericEnvelope,
  writtenPayload as genericWrittenPayload,
} from '@keres/sync/server';
import {
  clampOperationTime,
  SyncConflictError,
} from '@/services/entity-sync-handlers/BaseSyncEntityHandler';
import type {
  SyncEntityHandler,
  SyncEntityRow,
} from '@/services/entity-sync-handlers/BaseSyncEntityHandler';

/**
 * The Keres v1 binding of the generic push envelope in `@keres/sync/server`: shared-schema
 * validation per element, operation-time clamping, and the handler-conflict error mapping.
 * The per-element refusal mechanics and payload recording live in the package.
 */
export function readPushEnvelope(
  raw: unknown,
): { update: StoryUpdate } | { refusal: SyncConflict } {
  return readGenericEnvelope<StoryUpdate>(raw, {
    parse: (value) => {
      const parsed = safeParseStoryUpdate(value);
      return parsed.success
        ? { success: true, update: parsed.data }
        : { success: false, error: parsed.error };
    },
    clampTime: (update) => ({
      ...update,
      operationTime: clampOperationTime(update.operationTime),
    }),
    refusalOf: (error) =>
      error instanceof SyncConflictError
        ? { reason: error.reason, message: error.message }
        : undefined,
  }) as { update: StoryUpdate } | { refusal: SyncConflict };
}

/**
 * The payload an applied operation records: what the handler wrote, not what arrived.
 * See `writtenPayload` in `@keres/sync/server`.
 */
export function writtenPayload(
  handler: SyncEntityHandler,
  update: StoryUpdate,
  before: SyncEntityRow | undefined,
  after: SyncEntityRow | undefined,
  actingUserId: string,
): Record<string, unknown> | undefined {
  return genericWrittenPayload(handler, update as never, before, after, actingUserId);
}
