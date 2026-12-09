/**
 * Compatibility shim: the conflict rules now live in `@keres/sync`.
 *
 * Everything that imports them from here keeps working, and the implementation has a single
 * home. New code should import from `@keres/sync` directly.
 */
export {
  findContestedFields,
  mergeLocalOperationPayloads,
  syncConflictValuesDiffer,
} from '@keres/sync';
