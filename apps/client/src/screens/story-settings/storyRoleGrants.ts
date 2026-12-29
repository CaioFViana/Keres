import {
  classifyStoryEntity,
  getStorySyncEntityTypes,
  type OperationLogEntityType,
  type StoryRoleGrants,
  type StoryRoleGrant,
} from '@keres/shared';

/**
 * Pure grant helpers shared by the roles list, detail and form screens: which entity types a role
 * governs, how the form's simple choices map onto the stored grant, and how a role is summarized
 * in words. Kept apart from the screens so the mapping is testable without rendering anything.
 */

/** The choices the form offers per entity type. `write` implies seeing; `read` is view-only. */
export type RoleGrantChoice = 'write' | 'read' | 'none';

export const ROLE_GRANT_CHOICES: RoleGrantChoice[] = ['write', 'read', 'none'];

/**
 * Entity names are not resolved here: the screens ask the story vocabulary (`label()`), which
 * honours per-story renames for the core nouns and the locale keys for everything else.
 *
 * The editor's groups below are presentation order, deliberately editorial rather than the
 * shared classification's categories: the story's skeleton first (story, arcs, chapters, and the
 * scenes inside them - the outline the writer actually navigates), then the world content with
 * its rules last, then the flow of the telling (plots, branching choices and routes, calendars),
 * then media, system and collaboration. A type missing here fails the grouping test instead of
 * silently landing at the end of some category.
 */
export interface RoleEditorGroup {
  id: string;
  /** Locale key of the group header. */
  labelKey: string;
  entityTypes: string[];
}

const ROLE_EDITOR_GROUPS: readonly RoleEditorGroup[] = [
  {
    id: 'structure',
    labelKey: 'story_role_category_structure',
    entityTypes: ['Story', 'StoryArc', 'Chapter', 'Scene'],
  },
  {
    id: 'content',
    labelKey: 'story_role_category_content',
    entityTypes: ['Character', 'Location', 'Item', 'WorldRule'],
  },
  {
    id: 'flow_time',
    labelKey: 'story_role_category_flow_time',
    entityTypes: ['Plot', 'Choice', 'Route', 'StoryCalendar'],
  },
  {
    id: 'media',
    labelKey: 'story_role_category_media',
    entityTypes: ['Gallery', 'Board', 'LocationMap', 'Sketch', 'Song'],
  },
  {
    id: 'system',
    labelKey: 'story_role_category_system',
    entityTypes: ['Tag', 'Note', 'StorySchemaField', 'Stat'],
  },
  {
    id: 'collaboration',
    labelKey: 'story_role_category_collaboration',
    entityTypes: ['Favorite', 'Comment', 'Suggestion'],
  },
];

/** The governable types in editor order: the groups above, restricted to what may be governed. */
export function groupRoleEntityTypesForEditor(): RoleEditorGroup[] {
  const governable = new Set(roleEntityTypes());
  return ROLE_EDITOR_GROUPS.map((group) => ({
    ...group,
    entityTypes: group.entityTypes.filter((entityType) => governable.has(entityType)),
  })).filter((group) => group.entityTypes.length > 0);
}

/**
 * Row tags in the Settings manner: choices and routes exist only in branching stories, and songs
 * are the one media feature the settings themselves mark EXPERIMENTAL (the music tools row) -
 * the tag key each type carries in the form and the detail, when it has one.
 */
export function roleEntityTypeTagKey(entityType: string): string | undefined {
  if (entityType === 'Choice' || entityType === 'Route') {
    return 'story_role_tag_branching_only';
  }
  if (entityType === 'Song') return 'experimental';
  return undefined;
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

/**
 * The entity types a role may govern in the editor, in classification order: the `root` rows,
 * which stand on their own grant, plus the `personal` rows (favorites, comments), whose grants
 * carry their documented exceptions. Derived rows - `part`s, `link`s and `value`s - are not
 * governable: a link is seen and written only as its endpoints allow (edit scenes + view
 * characters leaves a character-scene link view-only), a part follows its parent, a value the
 * row it fills in. Offering them a switch would promise a control that decides nothing, and
 * the plan counting already separates these kinds from the entities a writer creates.
 */
export function roleEntityTypes(): string[] {
  return getStorySyncEntityTypes().filter((entityType) => {
    const { kind } = classifyStoryEntity(entityType as OperationLogEntityType);
    return kind === 'root' || kind === 'personal';
  });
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
 * any pre-existing complex grants (`own`, allowlists) preserved exactly as stored - and grants
 * for derived types (links, parts, values) carried over untouched, since the editor no longer
 * offers them a switch but silently dropping a stored grant would change what the role does.
 */
export function buildRoleGrantsPayload(
  existing: StoryRoleGrants | null | undefined,
  choices: Record<string, RoleGrantChoice>,
): StoryRoleGrants {
  const grants: StoryRoleGrants = {};
  const governable = new Set(roleEntityTypes());
  for (const entityType of getStorySyncEntityTypes()) {
    if (governable.has(entityType)) continue;
    const stored = storedGrant(existing, entityType);
    if (stored !== undefined) grants[entityType] = stored as StoryRoleGrant;
  }
  for (const entityType of governable) {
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
