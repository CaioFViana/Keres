import type { SyncOperation } from './SyncOperation.js';
import type { SyncAppliedOperation, SyncConflict } from './SyncResults.js';

/**
 * Transport-shaped requests and responses. A host's HTTP client implements the transport port over
 * these; the engine itself never performs I/O.
 */

export interface PushRequest {
  scopeId: string;
  operations: SyncOperation[];
  clientId: string;
  protocolVersion: number;
  /** Aborts the in-flight request when the owning cycle is cancelled. */
  signal?: AbortSignal;
}

export interface PushResponse {
  processed: number;
  maxOperationVersion: number;
  applied: SyncAppliedOperation[];
  conflicts: SyncConflict[];
}

export interface PullRequest<TExtras = unknown> {
  scopeId: string;
  cursor: number;
  limit: number;
  clientId: string;
  protocolVersion: number;
  /** Host query data, opaque to the engine. Keres: favourites cursor + roster fingerprint. */
  extras?: TExtras;
  /** Aborts the in-flight request when the owning cycle is cancelled. */
  signal?: AbortSignal;
}

export interface PullResponse<TExtras = unknown> {
  operations: SyncOperation[];
  maxOperationVersion: number;
  nextCursor: number;
  hasMore: boolean;
  /** Host data that is not an operation. Keres: `role`, `publicFavorites`, `favoritesFingerprint`. */
  extras?: TExtras;
}
