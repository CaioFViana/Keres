import type { EntityName, ScopeId } from '../registry/EntityDefinition';
import type { UnitOfWork } from './EntityStore';

/**
 * The role a user holds in a scope. `owner` / `writer` / `reader` are the built-in vocabulary;
 * a host may define its own strings (`editor`, `billing`, ...) — the engine only ever treats
 * `reader` specially (writes refused unless a handler opts in), every other role may push and
 * is refused only by handler policy.
 */
export type ScopeRole = 'owner' | 'writer' | 'reader' | (string & {});

/**
 * What a host-defined role may do, per entity type. The engine stays generic: names and
 * categories are the host's vocabulary, the grants are plain data it can enforce and relay.
 *
 * - `read`: `'all'` (every row), `'own'` (only rows whose log author is the caller — the
 *   long-standing per-user-entity rule), `'none'` (the type never leaves the server), or an
 *   explicit allowlist of entity ids.
 * - `write`: whether create/update/delete of the type may be pushed at all. An explicit
 *   `false` is authoritative — a handler's reader-write opt-in does not override it. A type
 *   absent from the map falls back to the legacy role rule (`reader` refused, others allowed).
 * - `epoch`: a version token the host bumps whenever this user's grants change — compared by
 *   equality, never by magnitude, and never reused for the same scope (a timestamp-derived
 *   epoch violates this whenever two changes land in the same tick). Clients that track it can
 *   ask the server what newly became visible instead of missing it behind their cursor, and
 *   purge what stopped being visible.
 */
export interface ScopeCapabilities {
  readonly role: ScopeRole;
  readonly epoch?: number;
  readonly read?: Readonly<Record<EntityName, EntityReadGrant>>;
  readonly write?: Readonly<Record<EntityName, boolean>>;
}

export type EntityReadGrant = 'all' | 'own' | 'none' | readonly string[];

/** Whether `capabilities` lets the caller see one row; absent capabilities keep the legacy allow-all read. */
export function canReadEntity(
  capabilities: ScopeCapabilities | undefined,
  entityType: EntityName,
  entityId: string,
): boolean {
  const grant = capabilities?.read?.[entityType];
  if (grant === undefined || grant === 'all') return true;
  if (grant === 'none') return false;
  if (grant === 'own') return true;
  return grant.includes(entityId);
}

/** Whether a row is the caller's own for an `'own'` grant, judged on the row's author fields. */
export function isOwnRow(row: Record<string, unknown>, userId: string): boolean {
  return row.userId === userId || row.authorUserId === userId || row.ownerUserId === userId;
}

/**
 * What the host knows about a scope before any per-user question is asked. */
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

  /**
   * The user's per-entity capabilities, when the host defines roles finer than one string.
   * Optional: absent means the legacy role rule governs writes and every member reads
   * everything. The push path re-resolves it inside the write transaction (after the scope
   * lock), so `uow` may be honoured when the host can read transactionally.
   */
  resolveCapabilities?(
    userId: string,
    scopeId: ScopeId,
    uow?: UnitOfWork,
  ): Promise<ScopeCapabilities | null>;
}
