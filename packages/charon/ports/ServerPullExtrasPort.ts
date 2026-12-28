import type { ScopeCapabilities, ScopeRole } from './PolicyPort';
import type { PageVisibility } from './ServerOperationLogPort';
import type { ScopeId } from '../registry/EntityDefinition';

/** What the host's pull extras may look at: who is pulling, and the non-operation input. */
export interface PullExtrasContext<TInput = unknown> {
  readonly scopeId: ScopeId;
  readonly userId: string;
  readonly role: ScopeRole;
  /** The host's per-entity grants for this user, when it resolves capabilities. */
  readonly capabilities?: ScopeCapabilities;
  readonly input: TInput | undefined;
}

/**
 * The paging plan extras contribute, decided *before* any page is read (a repair that writes
 * operation rows must land before the pages those rows belong to).
 */
export interface PullPagePlan {
  /** Visibility filter for the main page, in the port's own query terms. */
  readonly visibility?: PageVisibility;
  /** Extra entity-filtered pages merged into the main one, each from its own cursor. */
  readonly extraPages?: ReadonlyArray<{
    readonly entityType?: string;
    readonly afterVersion: number;
  }>;
  /** Opaque per-call state handed to `apply`. */
  readonly state?: unknown;
}

/**
 * Host extras on the read side of a pull: the pieces of state that are neither operations nor
 * entities (a role, a public snapshot, a roster fingerprint). The engine guarantees the paging
 * these describe; the host supplies the data. `prepare` runs before paging, `apply` after the
 * operations are converted, and whatever `apply` returns rides back as the pull's `extras`.
 */
export interface ServerPullExtrasPort<TExtras = unknown, TInput = unknown> {
  prepare?(context: PullExtrasContext<TInput>): Promise<PullPagePlan | undefined>;
  apply?(context: PullExtrasContext<TInput> & { readonly state: unknown }): Promise<TExtras>;
}
