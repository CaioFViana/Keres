import type { EntityReferenceDeclaration } from '@keres/charon';
import { OperationLogEntityType } from '../../metadata/OperationLogEntityType';

/**
 * How each syncable entity stands in a story, for visibility derivation: a `root` stands on its
 * own grants, a `part` belongs to a parent row, a `link`/`value` derives its standing from the
 * rows it points at, and a `personal` row belongs to one user. This is authorization structure,
 * deliberately not the tier lists in `EntityRegistry` (plan counting) nor the conflict-relation
 * subset (failure wording) — those change for their own reasons and must not move who sees what.
 *
 * This module alone owns the structural definition: it imports nothing from the registry or the
 * visibility derivation, so every consumer (visibility, plan counting, the role editor) derives
 * its groups from here without a module cycle.
 */
export type StoryEntityVisibilityKind = 'root' | 'part' | 'link' | 'value' | 'personal';

/** The grouping a role editor shows grants under. Host vocabulary, like the tiers. */
export type StoryEntityCategory =
  | 'structure'
  | 'narrative'
  | 'world'
  | 'media'
  | 'system'
  | 'collaboration';

export interface StoryEntityClassification {
  readonly kind: StoryEntityVisibilityKind;
  readonly category: StoryEntityCategory;
  /** References the domain handlers do not declare but visibility must follow. */
  readonly extraReferences?: readonly EntityReferenceDeclaration[];
}

const classify = (
  kind: StoryEntityVisibilityKind,
  category: StoryEntityCategory,
  extraReferences?: readonly EntityReferenceDeclaration[],
): StoryEntityClassification =>
  extraReferences ? { kind, category, extraReferences } : { kind, category };

export const STORY_ENTITY_CLASSIFICATION: Readonly<
  Record<OperationLogEntityType, StoryEntityClassification>
> = {
  [OperationLogEntityType.Story]: classify('root', 'structure'),
  [OperationLogEntityType.StoryArc]: classify('root', 'structure'),
  [OperationLogEntityType.Chapter]: classify('root', 'structure'),
  [OperationLogEntityType.ChapterAnchor]: classify('part', 'structure'),
  [OperationLogEntityType.StoryCalendar]: classify('root', 'structure'),
  [OperationLogEntityType.Scene]: classify('root', 'narrative'),
  [OperationLogEntityType.ScenePage]: classify('part', 'narrative', [
    { kind: 'fixed', field: 'sceneId', entityType: OperationLogEntityType.Scene },
  ]),
  [OperationLogEntityType.Choice]: classify('root', 'narrative'),
  [OperationLogEntityType.ChoiceCheckGroup]: classify('part', 'narrative'),
  [OperationLogEntityType.ChoiceCheck]: classify('part', 'narrative'),
  [OperationLogEntityType.Effect]: classify('value', 'narrative'),
  [OperationLogEntityType.Route]: classify('root', 'narrative'),
  [OperationLogEntityType.RouteStep]: classify('part', 'narrative'),
  [OperationLogEntityType.Character]: classify('root', 'world'),
  [OperationLogEntityType.Location]: classify('root', 'world'),
  [OperationLogEntityType.Item]: classify('root', 'world'),
  [OperationLogEntityType.WorldRule]: classify('root', 'world'),
  [OperationLogEntityType.Plot]: classify('root', 'world'),
  [OperationLogEntityType.CharacterRelation]: classify('link', 'world'),
  [OperationLogEntityType.CharacterScene]: classify('link', 'world'),
  [OperationLogEntityType.LocationRelation]: classify('link', 'world'),
  [OperationLogEntityType.ItemJourney]: classify('link', 'world'),
  [OperationLogEntityType.PlotScene]: classify('link', 'narrative'),
  [OperationLogEntityType.Board]: classify('root', 'media'),
  [OperationLogEntityType.Sketch]: classify('root', 'media'),
  [OperationLogEntityType.Gallery]: classify('root', 'media'),
  [OperationLogEntityType.LocationMap]: classify('root', 'media'),
  [OperationLogEntityType.Song]: classify('root', 'media'),
  [OperationLogEntityType.SceneMusic]: classify('link', 'media', [
    { kind: 'fixed', field: 'sceneId', entityType: OperationLogEntityType.Scene },
    { kind: 'fixed', field: 'songId', entityType: OperationLogEntityType.Song },
    { kind: 'fixed', field: 'galleryId', entityType: OperationLogEntityType.Gallery },
  ]),
  [OperationLogEntityType.GalleryRelation]: classify('link', 'media'),
  [OperationLogEntityType.Tag]: classify('root', 'system'),
  [OperationLogEntityType.Note]: classify('root', 'system'),
  [OperationLogEntityType.TagRelation]: classify('link', 'system'),
  [OperationLogEntityType.NoteRelation]: classify('link', 'system'),
  [OperationLogEntityType.SeeAlsoRelation]: classify('link', 'system'),
  [OperationLogEntityType.StorySchemaField]: classify('root', 'system'),
  [OperationLogEntityType.AttributeValue]: classify('value', 'system'),
  [OperationLogEntityType.Stat]: classify('root', 'system'),
  [OperationLogEntityType.StatStrength]: classify('value', 'system'),
  [OperationLogEntityType.StatRelation]: classify('value', 'system'),
  [OperationLogEntityType.Mode]: classify('value', 'world'),
  [OperationLogEntityType.Favorite]: classify('personal', 'collaboration'),
  [OperationLogEntityType.Comment]: classify('personal', 'collaboration', [
    { kind: 'dynamic', idField: 'entityId', typeField: 'entityType' },
  ]),
  [OperationLogEntityType.Suggestion]: classify('root', 'collaboration'),
  // Not syncable; classified so the record stays total over the enum.
  [OperationLogEntityType.User]: classify('root', 'system'),
  [OperationLogEntityType.OperationLog]: classify('root', 'system'),
};

export function classifyStoryEntity(entityType: OperationLogEntityType): StoryEntityClassification {
  return STORY_ENTITY_CLASSIFICATION[entityType];
}

/** Every entity type of one structural kind, in classification order. */
export function getStoryEntityTypesByKind(
  kind: StoryEntityVisibilityKind,
): readonly OperationLogEntityType[] {
  return (
    Object.entries(STORY_ENTITY_CLASSIFICATION) as [
      OperationLogEntityType,
      StoryEntityClassification,
    ][]
  )
    .filter(([, classification]) => classification.kind === kind)
    .map(([entityType]) => entityType);
}

/**
 * The structural groups, derived from the classification above - the single definition of which
 * rows are parts, links, values or personal rows. Consumers that need these groups (the plan's
 * counting in `EntityRegistry`, the role editor's governable set) derive from here instead of
 * restating the lists, so a reclassification moves every consumer together.
 */
export const STORY_PART_ENTITY_TYPES: readonly OperationLogEntityType[] =
  getStoryEntityTypesByKind('part');
export const STORY_LINK_ENTITY_TYPES: readonly OperationLogEntityType[] =
  getStoryEntityTypesByKind('link');
export const STORY_VALUE_ENTITY_TYPES: readonly OperationLogEntityType[] =
  getStoryEntityTypesByKind('value');
export const STORY_PERSONAL_ENTITY_TYPES: readonly OperationLogEntityType[] =
  getStoryEntityTypesByKind('personal');
