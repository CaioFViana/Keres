/**
 * The canonical sync operation.
 *
 * This is the engine's internal vocabulary and the shape of the default JSON wire. A host with a
 * different wire maps to and from this through a `WireCodec`; the engine itself never sees the
 * host's payloads.
 *
 * `data` carries a create's or a delete's full body; `changes` carries an update's fields and the
 * base version used by optimistic concurrency control. The two are separate on purpose: an update
 * without a numeric `changes.version` is refused rather than treated as last-write-wins.
 */

/** A bag of entity fields as they travel over sync. Entity-specific shapes are the host's. */
export type SyncValues = Record<string, unknown>;

export type SyncOperationType = 'create' | 'update' | 'delete';

export interface SyncOperationBase {
  /** Logical entity name, e.g. `Chapter`. The host registry decides what it means. */
  entity: string;
  /** Entity id. Required by every concrete operation, optional on the shared base. */
  id?: string;
  /**
   * The entity's version. On push it is the base the edit was made on; on pull it is the version
   * after the operation. The OCC check for an update reads `changes.version`, not this field.
   */
  version?: number;
  /** The operation's position in the server log. Never the same counter as `version`. */
  operationVersion?: number;
  /** Client clock at the time of the edit, ISO-8601. */
  operationTime?: string;
  /** Who authored the operation, when the host tracks that. */
  originatingUser?: string;
  /** Id of the operation in the client's local log; echoed back so the client can correlate. */
  clientOperationId?: string;
  /** Id of the operation in the server's log; filled in on pull for idempotent recording. */
  operationId?: string;
}

export interface SyncCreateOperation extends SyncOperationBase {
  type: 'create';
  id: string;
  data: SyncValues;
}

export interface SyncUpdateOperation extends SyncOperationBase {
  type: 'update';
  id: string;
  changes: SyncValues & { version: number };
}

export interface SyncDeleteOperation extends SyncOperationBase {
  type: 'delete';
  id: string;
  /**
   * Pull only: the tombstone's content as the server holds it, so a later restore brings the same
   * row back on every device. Absent on operations recorded before it existed; ignored on push.
   */
  data?: SyncValues;
}

export type SyncOperation = SyncCreateOperation | SyncUpdateOperation | SyncDeleteOperation;
