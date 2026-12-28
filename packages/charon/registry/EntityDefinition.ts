/**
 * The entity is the unit of composition: one definition names an entity and carries the pieces the
 * engine needs to treat it generically. The library never knows a concrete host entity; a host
 * builds its registry from these definitions and hands it to the engine.
 */

/** Logical entity name, e.g. `Task`. The same name the wire and the operation log use. */
export type EntityName = string;

/** The scope an operation belongs to: the host's tenancy/ownership identifier. */
export type ScopeId = string;

/** A row as the host stores it. The engine never inspects entity-specific fields. */
export type Row = Record<string, unknown>;

/**
 * How one entity's history compacts. Absent means the library default.
 *
 * The rules are data, not code, so the same algorithm runs against every host and every dialect.
 * `create` and `delete` operations are always protected: only updates are ever squashed.
 */
export interface CompactionRule {
  /** Named tier (`normal`, `heavy`, host-defined). Drives age and retention defaults. */
  readonly tier?: string;
  /** Only squash updates strictly older than this. */
  readonly olderThanMs?: number;
  /** The newest N updates per entity are never squashed. */
  readonly keepRecent?: number;
  /** Never squash this entity at all (`create`/`delete` are always protected). */
  readonly squashing?: 'updates-only' | 'none';
  /**
   * Partition key: a run never crosses rows with different values.
   * A per-user join row uses `['userId']`; scope-owned rows use the scope id implicitly.
   */
  readonly partitionBy?: readonly string[];
}

/** Which plan ceiling a create/restore counts against, when the host enforces one. */
export interface EntityLimits {
  readonly scope: 'scope' | 'entity' | 'comment' | 'none';
}

/**
 * One declared cross-entity reference of a row, for hosts whose visibility or integrity rules
 * follow links. `fixed` names a column that always points at `entityType`; `dynamic` names the
 * polymorphic id/type column pair. Names are the host's; the engine only relays the declaration.
 */
export type EntityReferenceDeclaration =
  | { readonly kind: 'fixed'; readonly field: string; readonly entityType: EntityName }
  | { readonly kind: 'dynamic'; readonly idField: string; readonly typeField: string };

/**
 * How a row relates to the rest of its scope, for hosts that derive visibility from structure:
 * a `root` stands alone, a `part` belongs to a parent row, a `link`/`value` derives its standing
 * from the rows it points at, and a `personal` row belongs to one user. Host vocabulary; the
 * engine never branches on it.
 */
export type EntityVisibilityKind = 'root' | 'part' | 'link' | 'value' | 'personal';

/**
 * What every entity contributes to the engine. A host may extend this with its own runtime pieces
 * (a table, a handler); `defineEntity` keeps those fields typed without the library knowing them.
 */
export interface SyncEntityDefinition {
  readonly name: EntityName;

  /**
   * Local-only columns the engine must never overwrite from a payload (`myRole`,
   * `lastServerSyncedLog`, Gallery transfer state...). Merged with the protocol's immutable fields
   * by the default apply path.
   */
  readonly protectedFields?: readonly string[];

  /** Fields that may never be changed by an update, whatever the payload says. */
  readonly immutableFields?: readonly string[];

  /** How this entity's history compacts. Absent = library default. */
  readonly compaction?: CompactionRule;

  /** Which plan ceiling a create/restore counts against, if the host enforces one. */
  readonly limits?: EntityLimits;

  /** Host grouping for this type (for example a permissions UI section). Opaque to the engine. */
  readonly category?: string;

  /** How rows of this type relate to other rows, when the host derives rules from structure. */
  readonly visibilityKind?: EntityVisibilityKind;

  /** The rows a row of this type points at, when the host declares them. */
  readonly references?: readonly EntityReferenceDeclaration[];
}

/** The minimum a definition needs to participate in a registry. */
export interface NamedDefinition {
  readonly name: EntityName;
}

/**
 * Identity helper with inference. It exists to give host definitions a single, typed shape and to
 * reject the one mistake every registry must not tolerate: an empty name.
 */
export function defineEntity<TDefinition extends NamedDefinition>(
  definition: TDefinition,
): TDefinition {
  if (definition.name.trim().length === 0) {
    throw new TypeError('defineEntity: an entity name is required.');
  }
  return Object.freeze(definition);
}
