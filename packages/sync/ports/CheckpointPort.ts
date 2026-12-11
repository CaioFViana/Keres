import type { ScopeId } from '../registry/EntityDefinition.js';
import type { SyncCursor } from '../protocol/SyncCursors.js';
import type { UnitOfWork } from './EntityStore.js';

/**
 * Persists how far a scope has been pulled. The cursor is opaque to the engine: a host with more
 * than one cursor (Keres keeps a favourites cursor beside the operation cursor) uses its own shape.
 */
export interface CheckpointPort<TCursor = SyncCursor> {
  read(scopeId: ScopeId): Promise<TCursor | null>;
  write(scopeId: ScopeId, cursor: TCursor, uow?: UnitOfWork): Promise<void>;
}
