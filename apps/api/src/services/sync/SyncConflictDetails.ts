/**
 * Conflict-response helpers for the API sync protocol. The mechanisms live in
 * `@keres/sync/server` (`ConflictDetails`); this binding keeps the existing import path. The
 * history they read comes from the `ServerOperationLogPort`; only the serialization was ever
 * host-side, and it is dialect-free, so it moved with them.
 */
export {
  getChangedFieldsSinceVersion,
  getEntityLastOperationVersion,
  serializeSyncEntity,
} from '@keres/sync/server';
