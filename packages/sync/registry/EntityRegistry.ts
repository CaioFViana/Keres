import type { EntityName, NamedDefinition } from './EntityDefinition.js';

/**
 * The exhaustive list of synchronized entities for one host. Lookup is by logical name, and
 * `assertComplete` is the startup guard: a build that forgot an entity fails loudly instead of
 * silently ignoring its operations.
 */
export interface EntityRegistry<TDefinition extends NamedDefinition = NamedDefinition> {
  get(name: EntityName): TDefinition | undefined;
  /** Like `get`, but a missing entity is a programming error. */
  require(name: EntityName): TDefinition;
  has(name: EntityName): boolean;
  list(): readonly TDefinition[];
  names(): readonly EntityName[];
  /**
   * Fails when an entity the host expects is absent, when a registered entity is not expected, or
   * when a definition is registered twice. The comparison is exact: the registry is the syncable
   * set, not every enum member.
   */
  assertComplete(expected: readonly EntityName[]): void;
}

/**
 * Builds and freezes a registry. Duplicate names are rejected on construction: two definitions for
 * one entity would make lookup depend on array order, which is exactly the silent mistake the
 * registry exists to prevent.
 */
export function createEntityRegistry<TDefinition extends NamedDefinition>(
  definitions: readonly TDefinition[],
): EntityRegistry<TDefinition> {
  const byName = new Map<EntityName, TDefinition>();
  for (const definition of definitions) {
    if (definition.name.trim().length === 0) {
      throw new TypeError('createEntityRegistry: an entity name is required.');
    }
    if (byName.has(definition.name)) {
      throw new TypeError(`createEntityRegistry: duplicate entity '${definition.name}'.`);
    }
    byName.set(definition.name, definition);
  }

  const frozen = Object.freeze([...definitions]);
  const names = Object.freeze([...byName.keys()]);

  return Object.freeze({
    get: (name: EntityName): TDefinition | undefined => byName.get(name),
    require: (name: EntityName): TDefinition => {
      const definition = byName.get(name);
      if (!definition) {
        throw new Error(`EntityRegistry: entity '${name}' is not registered.`);
      }
      return definition;
    },
    has: (name: EntityName): boolean => byName.has(name),
    list: () => frozen,
    names: () => names,
    assertComplete: (expected: readonly EntityName[]): void => {
      const expectedSet = new Set(expected);
      const missing = [...expectedSet].filter((name) => !byName.has(name));
      const unexpected = names.filter((name) => !expectedSet.has(name));
      if (missing.length > 0 || unexpected.length > 0) {
        const parts: string[] = [];
        if (missing.length > 0) parts.push(`missing: ${missing.sort().join(', ')}`);
        if (unexpected.length > 0) parts.push(`unexpected: ${[...unexpected].sort().join(', ')}`);
        throw new Error(
          `EntityRegistry: the registry does not match the syncable set (${parts.join('; ')}).`,
        );
      }
    },
  });
}
