import { omitSyncImmutableFields } from '../protocol/immutableFields';
import type { SyncOperation, SyncValues } from '../protocol/SyncOperation';
import type { SyncConflict } from '../protocol/SyncResults';
import { serializeSyncEntity } from './ConflictDetails';

/**
 * The host's wire validation, injected: parse one raw element into the engine's operation
 * vocabulary, or explain why not. A host binding (validation schemas, clock clamping) is host
 * code; the per-element refusal mechanics below are the engine's.
 */
export interface PushEnvelopeDeps<TUpdate> {
  parse(raw: unknown): { success: true; update: TUpdate } | { success: false; error: string };
  /** Clamps/normalizes an accepted operation; may throw a refusal the host's `refusalOf` maps. */
  clampTime?: (update: TUpdate) => TUpdate;
  /** Maps a thrown refusal to its wire reason/message; `undefined` rethrows. */
  refusalOf?: (error: unknown) => { reason: SyncConflict['reason']; message: string } | undefined;
}

/**
 * The identifying envelope of an operation that failed validation, read leniently so the client
 * can still correlate the refusal with its own queued operation.
 */
export function describeInvalidUpdate(
  raw: unknown,
): Pick<SyncConflict, 'clientOperationId' | 'entity' | 'entityId' | 'type'> {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const text = (field: unknown, fallback: string) =>
    typeof field === 'string' && field.length > 0 ? field : fallback;
  const type = value.type;
  return {
    clientOperationId:
      typeof value.clientOperationId === 'string' ? value.clientOperationId : undefined,
    entity: text(value.entity, 'unknown'),
    entityId: text(value.id, ''),
    // The wire union has no 'unknown'; an unreadable type reports as the neutral 'update'.
    type: type === 'create' || type === 'update' || type === 'delete' ? type : 'update',
  };
}

/**
 * One pushed element, validated on its own: the operation ready to apply (its time clamped by
 * the host), or the refusal to report for it. Validating element by element is what keeps a
 * single malformed operation from failing - on every retry - every valid one queued with it.
 */
export function readPushEnvelope<TUpdate>(
  raw: unknown,
  deps: PushEnvelopeDeps<TUpdate>,
): { update: TUpdate } | { refusal: SyncConflict } {
  const parsed = deps.parse(raw);
  if (!parsed.success) {
    return {
      refusal: {
        ...describeInvalidUpdate(raw),
        reason: 'validation',
        message: `Invalid operation: ${parsed.error}`,
      },
    };
  }
  try {
    return { update: deps.clampTime ? deps.clampTime(parsed.update) : parsed.update };
  } catch (error) {
    const refusal = deps.refusalOf?.(error);
    if (!refusal) throw error;
    return { refusal: { ...describeInvalidUpdate(raw), ...refusal } };
  }
}

/** The handler duties the payload recorders need. */
export interface PayloadHandler {
  isDeletedRow(row: SyncValues): boolean;
  sanitizePayloadForLog(update: SyncOperation, actingUserId: string): Record<string, unknown>;
}

/**
 * The payload a deletion or a restore records: the whole row, not only what the client sent.
 *
 * While an entity is deleted, devices do not keep its content in step on their own - one accepted
 * the deletion with unsent edits still in its tombstone, another never pulled the last edits
 * before deleting. A deletion carrying the tombstone lets every device (and every pending
 * conflict) hold the server's row; a restore carrying the restored row brings the same row back
 * everywhere, even to a device whose tombstone drifted anyway. Undefined keeps the handler's
 * payload for every other operation.
 */
export function wholeRowPayload(
  handler: PayloadHandler,
  update: SyncOperation,
  before: SyncValues | undefined,
  after: SyncValues | undefined,
  scopeColumnName?: string,
): Record<string, unknown> | undefined {
  if (!before || !after) return undefined;
  const content = omitSyncImmutableFields(serializeSyncEntity(after), scopeColumnName);
  if (update.type === 'delete' && handler.isDeletedRow(after)) {
    return { id: update.id, ...content, isDeleted: true };
  }
  if (update.type === 'update' && handler.isDeletedRow(before) && !handler.isDeletedRow(after)) {
    return { ...content, isDeleted: false, deletedAt: null };
  }
  return undefined;
}

/**
 * The payload an applied operation records: what the handler wrote, not what arrived. A handler
 * may normalize what it stores (a pair of related ids sorted, a default filled in); logged
 * as sent, every other device would hold the unnormalized value while the server holds the other.
 * Each field the sanitized payload names takes its stored value; deletions and restores record the
 * whole row (`wholeRowPayload`).
 */
export function writtenPayload(
  handler: PayloadHandler,
  update: SyncOperation,
  before: SyncValues | undefined,
  after: SyncValues | undefined,
  actingUserId: string,
  scopeColumnName?: string,
): Record<string, unknown> | undefined {
  const whole = wholeRowPayload(handler, update, before, after, scopeColumnName);
  if (whole) return whole;
  if (!after || (update.type !== 'create' && update.type !== 'update')) return undefined;
  const logged = handler.sanitizePayloadForLog(update, actingUserId);
  const stored = serializeSyncEntity(after) as Record<string, unknown>;
  for (const field of Object.keys(logged)) {
    if (field === 'isDeleted' || field === 'deletedAt' || !(field in stored)) continue;
    logged[field] = stored[field];
  }
  return logged;
}
