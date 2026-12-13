/**
 * Compatibility shim: the conflict rules now live in `@keres/charon`.
 *
 * Everything that imports them from here keeps working, and the implementation has a single
 * home. New code should import from `@keres/charon` directly.
 */
export {
  findContestedFields,
  mergeLocalOperationPayloads,
  syncConflictValuesDiffer,
} from '@keres/charon';
