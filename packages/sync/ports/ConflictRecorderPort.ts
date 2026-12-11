import type { SyncConflictReason } from '../protocol/SyncConflictReason.js';
import type { SyncOperationType, SyncValues } from '../protocol/SyncOperation.js';

/**
 * The slice of conflict handling the push/pull cycle itself drives: recording a freshly
 * detected conflict, and folding a newer server snapshot into one already open. Presenting,
 * listing and resolving conflicts stay with the host.
 */
export interface RecordConflictInput {
  readonly scopeId: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly reason: SyncConflictReason;
  readonly localOperationType: SyncOperationType;
  readonly localOperationIds: readonly string[];
  readonly localValues: SyncValues;
  readonly serverValues?: SyncValues | null;
  readonly clientVersion?: number | null;
  readonly serverVersion?: number | null;
  readonly message?: string | null;
}

export interface RefreshServerSnapshotInput {
  readonly scopeId: string;
  readonly entityType: string;
  readonly entityId: string;
  /** What a remote operation arriving after the conflict opened set on the server. */
  readonly serverValues: SyncValues;
  readonly serverVersion: number | null;
}

export interface ConflictRecorderPort {
  recordConflict(input: RecordConflictInput): Promise<void>;
  refreshServerSnapshot(input: RefreshServerSnapshotInput): Promise<void>;
}
