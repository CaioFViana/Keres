import type { SyncConflictReason } from './SyncConflictReason.js';
import type { SyncOperationType, SyncValues } from './SyncOperation.js';

/**
 * The payloads the engine exchanges with a host. They are wire-shaped: the default JSON codec uses
 * them as-is, and a custom codec maps its own envelopes to them.
 */

export interface SyncConflict {
  /** Echoes the refused operation's `clientOperationId`, so the client can correlate. */
  clientOperationId?: string;
  entity: string;
  entityId: string;
  type: SyncOperationType;
  reason: SyncConflictReason;
  /** Technical message for the log. The conflict screen uses `reason`, not this. */
  message: string;
  /** The base version the client sent. */
  clientVersion?: number;
  /** The entity's current version on the server. */
  serverVersion?: number;
  /** Current server state, so a screen can compare. For `duplicate`, the live twin instead. */
  serverEntity?: SyncValues | null;
  /** For a `duplicate` of a row the server already holds: that row as the server holds it. */
  ownEntity?: SyncValues | null;
  /** What the client tried to write, so a screen can compare. */
  attemptedChanges?: SyncValues;
  /** For a version conflict on an update: fields changed since the client's base. */
  changedFields?: string[];
  /** The server operation that last wrote the entity. */
  entityOperationVersion?: number;
}

export interface SyncAppliedOperation {
  clientOperationId?: string;
  /** Absent when the operation was already applied (an idempotent resend). */
  operationId?: string;
  /** The operation's position in the server's sequence. */
  operationVersion: number;
  /** The entity's version after the operation, so the client can rebase its next edits. */
  entityVersion?: number;
  entity: string;
  entityId: string;
}

export interface SyncPushResult {
  message: string;
  processedUpdates: number;
  serverMaxOperationVersion: number;
  applied: SyncAppliedOperation[];
  conflicts: SyncConflict[];
}
