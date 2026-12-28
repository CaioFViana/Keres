import { getStorySyncEntityTypes, type StoryRoleGrants, type StoryRoleGrant } from '@keres/shared';

/**
 * Pure grant helpers shared by the roles list, detail and form screens: which entity types a role
 * governs, how the form's simple choices map onto the stored grant, and how a role is summarized
 * in words. Kept apart from the screens so the mapping is testable without rendering anything.
 */

/** The choices the form offers per entity type. `write` implies seeing; `read` is view-only. */
export type RoleGrantChoice = 'write' | 'read' | 'none';

export const ROLE_GRANT_CHOICES: RoleGrantChoice[] = ['write', 'read', 'none'];

/** Locale keys for the entity types that have a titled screen of their own. */
const LABEL_KEYS: Partial<Record<string, string>> = {
  Chapter: 'chapters_title',
  Choice: 'choices_title',
  Scene: 'scenes_title',
  Route: 'routes_title',
  Plot: 'plots_title',
  Item: 'items_title',
  ItemJourney: 'item_journeys_title',
  Character: 'characters_title',
  Location: 'locations_title',
  Note: 'notes_title',
  Tag: 'tags_title',
  Board: 'boards_title',
  Sketch: 'sketches_title',
  Song: 'songs_title',
  Stat: 'stats_title',
  Gallery: 'gallery_title',
  WorldRule: 'world_rules_title',
  Mode: 'modes_title',
  Comment: 'comments_title',
};

/** The locale key naming an entity type, when one exists; the screens fall back to its name. */
export function roleEntityTypeLabelKey(entityType: string): string | undefined {
  return LABEL_KEYS[entityType];
}

/** `CharacterRelation` -> `Character Relation`, for the types with no titled screen. */
export function humanizeEntityType(entityType: string): string {
  return entityType.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}

/**
 * A grant value as stored roles carry it, widened with the restricted shapes the sync layer
 * understands (`own`, per-item allowlists): stored roles never contain those today (the schema
 * enum is `none|read|write`), but if one ever arrives the form must not silently widen it.
 */
export type StoredRoleGrant = StoryRoleGrant | 'own' | string[];

/** Grants the simple form cannot express (`own` and per-item allowlists) are preserved untouched. */
export function isComplexGrant(grant: StoredRoleGrant | undefined): boolean {
  return grant === 'own' || Array.isArray(grant);
}

function storedGrant(
  grants: StoryRoleGrants | null | undefined,
  entityType: string,
): StoredRoleGrant | undefined {
  return grants?.[entityType] as StoredRoleGrant | undefined;
}

/** Every syncable entity type a role may govern, in the-shared classification order. */
export function roleEntityTypes(): string[] {
  return [...getStorySyncEntityTypes()];
}

/**
 * The form's starting choice per type: the stored simple grant when there is one, view-only
 * otherwise (the same default an absent grant resolves to). Complex grants start as view-only
 * here but are carried through unchanged by {@link buildRoleGrantsPayload}.
 */
export function initialRoleGrantChoices(
  existing: StoryRoleGrants | null | undefined,
): Record<string, RoleGrantChoice> {
  const choices: Record<string, RoleGrantChoice> = {};
  for (const entityType of roleEntityTypes()) {
    const grant = storedGrant(existing, entityType);
    choices[entityType] = grant === 'write' || grant === 'none' ? grant : 'read';
  }
  return choices;
}

/** Entity types whose stored grant the simple form must not overwrite. */
export function complexGrantTypes(existing: StoryRoleGrants | null | undefined): string[] {
  return roleEntityTypes().filter((entityType) =>
    isComplexGrant(storedGrant(existing, entityType)),
  );
}

/**
 * The grants to send on save: the person's choices for every type the simple form governs, with
 * any pre-existing complex grants (`own`, allowlists) preserved exactly as stored.
 */
export function buildRoleGrantsPayload(
  existing: StoryRoleGrants | null | undefined,
  choices: Record<string, RoleGrantChoice>,
): StoryRoleGrants {
  const grants: StoryRoleGrants = {};
  for (const entityType of roleEntityTypes()) {
    const stored = storedGrant(existing, entityType);
    if (isComplexGrant(stored)) {
      grants[entityType] = stored as StoryRoleGrant;
    } else {
      grants[entityType] = choices[entityType] ?? 'read';
    }
  }
  return grants;
}

export type RoleGrantSummaryKind = 'write' | 'read' | 'none' | 'own' | 'specific';

export interface RoleGrantSummaryLine {
  entityType: string;
  kind: RoleGrantSummaryKind;
  /** Allowlist size, for `specific` lines. */
  count?: number;
}

export interface RoleGrantsSummary {
  /** One line per explicitly granted type, in classification order. */
  lines: RoleGrantSummaryLine[];
  /** Types per outcome; `implicitRead` counts the types the role does not mention (view-only). */
  counts: {
    write: number;
    none: number;
    own: number;
    specific: number;
    implicitRead: number;
  };
}

/** Classifies a stored role for the list row and the detail screen's "what it allows" section. */
export function summarizeRoleGrants(grants: StoryRoleGrants | null | undefined): RoleGrantsSummary {
  const lines: RoleGrantSummaryLine[] = [];
  const counts = { write: 0, none: 0, own: 0, specific: 0, implicitRead: 0 };
  for (const entityType of roleEntityTypes()) {
    const grant = storedGrant(grants, entityType);
    if (grant === undefined) {
      counts.implicitRead += 1;
    } else if (Array.isArray(grant)) {
      counts.specific += 1;
      lines.push({ entityType, kind: 'specific', count: grant.length });
    } else if (grant === 'own') {
      counts.own += 1;
      lines.push({ entityType, kind: 'own' });
    } else {
      if (grant === 'write') counts.write += 1;
      if (grant === 'none') counts.none += 1;
      lines.push({ entityType, kind: grant });
    }
  }
  return { lines, counts };
}
