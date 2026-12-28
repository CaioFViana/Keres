/**
 * Why a server refused an operation. The reason determines what a conflict screen offers.
 *
 * Hosts may add their own reasons by extending the union in their codec; these are the values the
 * default engine classifies.
 */
export const SYNC_CONFLICT_REASONS = [
  /** The base the client sent is not the server's current version: somebody edited in between. */
  'version_conflict',
  /** The entity does not exist on the server (it never got there, or it was permanently removed). */
  'not_found',
  /** The entity was deleted on the server, but the client was still editing it. */
  'deleted_on_server',
  /** The entity was edited on the server, but the client deleted it locally. */
  'edited_on_server',
  /** The client and the server changed the same fields of the same entity. */
  'concurrent_edit',
  /**
   * The operation references another entity that was deleted on the server. "Keep my version"
   * cannot go through on its own: the reference still points at something gone.
   */
  'referenced_entity_deleted',
  /** The payload failed the server's validation. Not resolvable by the user. */
  'validation',
  /** The user has no permission for the operation. Not resolvable by the user. */
  'unauthorized',
  /**
   * The user's role no longer permits this entity type — typically an offline edit pushed after
   * a downgrade. Unlike a version conflict there is nothing to keep or merge: the client settles
   * it by discarding the local operations (accepting the server row it can read, forgetting the
   * rest), never by resending.
   */
  'permission_revoked',
  /** The user's plan does not allow more storage. Informational; no conflict screen. */
  'limit_exceeded',
  /** A create names what a live row of another id already is. The client folds its own into it. */
  'duplicate',
  /** Any other failure while applying the operation. */
  'unknown',
] as const;

export type SyncConflictReason = (typeof SYNC_CONFLICT_REASONS)[number];
