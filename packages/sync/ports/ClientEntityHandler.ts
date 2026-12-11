import type {
  SyncCreateOperation,
  SyncDeleteOperation,
  SyncUpdateOperation,
} from '../protocol/SyncOperation.js';

/**
 * Contract every entity's pull-path handler implements. The engine calls
 * `applyCreate`/`applyUpdate`/`applyDelete` with remote operations already stripped of local
 * bookkeeping by the host's prepare step; handlers translate them into local writes. The
 * database handle arrives through `setDb` (usually the opaque transaction handle), because
 * the engine is constructed before the database is bound and briefly rebinds a handler to the
 * transaction that applies one remote operation.
 */
export interface ClientEntityHandler {
  readonly entityName: string;
  /** Local-only columns a remote payload must never overwrite for this entity. */
  readonly protectedFields?: readonly string[];
  setDb(db: unknown): void;
  /** `scopeId` is the active scope id at every call site, never an entity id. */
  applyCreate(update: SyncCreateOperation, scopeId: string): Promise<void>;
  applyUpdate(update: SyncUpdateOperation, scopeId: string): Promise<void>;
  applyDelete(update: SyncDeleteOperation, scopeId: string): Promise<void>;
  /** Local read used to detect already-applied creates and to snapshot rows. */
  getById(id: string): Promise<unknown>;
}
