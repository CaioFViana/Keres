import type { ScopeId } from '../registry/EntityDefinition';

/**
 * The role a user holds in a scope. `owner` / `writer` / `reader` are the built-in vocabulary;
 * a host may define its own strings (`editor`, `billing`, ...) — the engine only ever treats
 * `reader` specially (writes refused unless a handler opts in), every other role may push and
 * is refused only by handler policy.
 */
export type ScopeRole = 'owner' | 'writer' | 'reader' | (string & {});

/** What the host knows about a scope before any per-user question is asked. */
export interface ScopePolicy {
  readonly ownerUserId: string;
  /**
   * The scope itself is deleted. Pushes other than the scope entity's own operations are
   * refused `deleted_on_server`; the host names that entity via `scopeEntityName`.
   */
  readonly deleted?: boolean;
  /**
   * Host-specific scope data handed through to entity policy contexts (for example a
   * reader-write allowance flag). The engine never reads inside it.
   */
  readonly meta?: Readonly<Record<string, unknown>>;
}

/**
 * Host policy the server engine must not reinvent: who owns a scope and what role a user holds
 * in it. Membership, invites and permission tables stay with the host.
 */
export interface PolicyPort {
  /** The scope's owner, or `null` when the scope does not exist. */
  resolveScope(scopeId: ScopeId): Promise<ScopePolicy | null>;

  /** The user's role in the scope (`owner` included), or `null` without access. */
  readRole(userId: string, scopeId: ScopeId): Promise<ScopeRole | null>;
}
