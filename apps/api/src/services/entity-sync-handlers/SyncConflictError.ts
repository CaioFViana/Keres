import type { SyncConflictReason } from '@keres/shared';
import type { SyncEntityRow } from './BaseSyncEntityHandler';

/**
 * Refusal of an operation the *user* can resolve, as opposed to a programming or infrastructure error.
 *
 * It exists so `SyncService` can tell the two apart: a conflict goes back to the client described in
 * the push's response (which then opens the resolution screen), and not as a 500 that takes the whole
 * batch down and tells the client nothing about what to do.
 */
export class SyncConflictError extends Error {
  readonly reason: SyncConflictReason;
  readonly clientVersion?: number;
  readonly serverVersion?: number;
  /** For `duplicate`: the live row the operation would duplicate, returned as `serverEntity`. */
  readonly existing?: SyncEntityRow;

  constructor(
    reason: SyncConflictReason,
    message: string,
    versions?: { clientVersion?: number; serverVersion?: number; existing?: SyncEntityRow },
  ) {
    super(message);
    this.name = 'SyncConflictError';
    this.reason = reason;
    this.clientVersion = versions?.clientVersion;
    this.serverVersion = versions?.serverVersion;
    this.existing = versions?.existing;
  }
}

/**
 * The refusal of an operation naming what a live row of another id already is (see the shared
 * `duplicate` reason): the client folds its row into `existing`.
 */
export function duplicateOf(existing: SyncEntityRow, message: string): SyncConflictError {
  return new SyncConflictError('duplicate', message, {
    existing,
    serverVersion: typeof existing.version === 'number' ? existing.version : undefined,
  });
}

/**
 * A client clock running ahead must never place an operation after the server's own "now" - but
 * it must not cost the operation either. Refusing it (the previous behaviour) turned every edit of
 * a device whose clock drifted a couple of seconds into a `validation` conflict, and a refused
 * create resolves by discarding the user's work. Clamping keeps history free of future
 * timestamps while the edit itself goes through. A malformed value is still a refusal: no client
 * of ours sends one, so it is corruption or tampering, not drift.
 */
export function clampOperationTime(
  operationTime: string | undefined,
  nowMs: number = Date.now(),
): string | undefined {
  if (!operationTime) return undefined;
  const timestamp = new Date(operationTime).getTime();
  if (Number.isNaN(timestamp)) {
    throw new SyncConflictError('validation', `Operation time ${operationTime} is invalid.`);
  }
  return timestamp > nowMs ? new Date(nowMs).toISOString() : operationTime;
}
