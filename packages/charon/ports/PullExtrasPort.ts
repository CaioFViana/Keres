import type { ScopeId } from '../registry/EntityDefinition';

/**
 * Applied by the host on the pages of a pull, before or after the operations.
 *
 * The engine never looks inside `extras`; it only guarantees they are not lost. Hosts use this for
 * the caller's `role` and public snapshots, the two pieces of state that are neither
 * an operation nor an entity.
 */
export interface PullExtrasPort<TExtras = unknown> {
  apply(context: { scopeId: ScopeId; extras: TExtras }): Promise<void>;
}
