import { OperationLogEntityType } from '../../metadata/OperationLogEntityType';
import {
  STORY_LINK_ENTITY_TYPES,
  STORY_PART_ENTITY_TYPES,
  STORY_PERSONAL_ENTITY_TYPES,
  STORY_VALUE_ENTITY_TYPES,
} from './storyEntityClassification';
import { chapterEntityHandler } from './ChapterEntityHandler';
import { choiceEntityHandler } from './ChoiceEntityHandler';
import type {
  EntityConflictRelationSummary,
  EntityConflictRelationSummaryContext,
  EntityConflictReference,
  EntityDomainHandler,
  EntityExportReference,
} from './contracts';
import { getEntityDomainHandler, setEntityHandlerMap } from './entityHandlerLookup';
import { sceneEntityHandler } from './SceneEntityHandler';
import { routeEntityHandler } from './RouteEntityHandler';
import { routeStepEntityHandler } from './RouteStepEntityHandler';
import { plotEntityHandler } from './PlotEntityHandler';
import { plotSceneEntityHandler } from './PlotSceneEntityHandler';
import { itemEntityHandler } from './ItemEntityHandler';
import { itemJourneyEntityHandler } from './ItemJourneyEntityHandler';
import { characterEntityHandler } from './CharacterEntityHandler';
import { characterRelationEntityHandler } from './CharacterRelationEntityHandler';
import { locationEntityHandler } from './LocationEntityHandler';
import { noteEntityHandler } from './NoteEntityHandler';
import { tagEntityHandler } from './TagEntityHandler';
import { boardEntityHandler } from './BoardEntityHandler';
import { sketchEntityHandler } from './SketchEntityHandler';
import { scenePageEntityHandler } from './ScenePageEntityHandler';
import { sceneMusicEntityHandler } from './SceneMusicEntityHandler';
import { songEntityHandler } from './SongEntityHandler';
import { storyEntityHandler } from './StoryEntityHandler';
import { locationMapEntityHandler } from './LocationMapEntityHandler';
import { statEntityHandler } from './StatEntityHandler';
import { galleryEntityHandler } from './GalleryEntityHandler';
import { worldRuleEntityHandler } from './WorldRuleEntityHandler';
import { modeEntityHandler } from './ModeEntityHandler';
import { characterSceneEntityHandler } from './CharacterSceneEntityHandler';
import { locationRelationEntityHandler } from './LocationRelationEntityHandler';
import { noteRelationEntityHandler } from './NoteRelationEntityHandler';
import { tagRelationEntityHandler } from './TagRelationEntityHandler';
import { galleryRelationEntityHandler } from './GalleryRelationEntityHandler';
import { seeAlsoRelationEntityHandler } from './SeeAlsoRelationEntityHandler';
import { userEntityHandler } from './UserEntityHandler';
import { suggestionEntityHandler } from './SuggestionEntityHandler';
import { favoriteEntityHandler } from './FavoriteEntityHandler';
import { operationLogEntityHandler } from './OperationLogEntityHandler';
import { storySchemaFieldEntityHandler } from './StorySchemaFieldEntityHandler';
import { attributeValueEntityHandler } from './AttributeValueEntityHandler';
import { commentEntityHandler } from './CommentEntityHandler';
import { choiceCheckGroupEntityHandler } from './ChoiceCheckGroupEntityHandler';
import { choiceCheckEntityHandler } from './ChoiceCheckEntityHandler';
import { effectEntityHandler } from './EffectEntityHandler';
import { statStrengthEntityHandler } from './StatStrengthEntityHandler';
import { statRelationEntityHandler } from './StatRelationEntityHandler';
import { chapterAnchorEntityHandler } from './ChapterAnchorEntityHandler';
import { storyCalendarEntityHandler } from './StoryCalendarEntityHandler';
import { storyArcEntityHandler } from './StoryArcEntityHandler';

export { getEntityDomainHandler } from './entityHandlerLookup';

const ENTITY_HANDLERS: ReadonlyMap<OperationLogEntityType, EntityDomainHandler> = new Map([
  [chapterEntityHandler.entityType, chapterEntityHandler],
  [choiceEntityHandler.entityType, choiceEntityHandler],
  [storyArcEntityHandler.entityType, storyArcEntityHandler],
  [sceneEntityHandler.entityType, sceneEntityHandler],
  [routeEntityHandler.entityType, routeEntityHandler],
  [routeStepEntityHandler.entityType, routeStepEntityHandler],
  [plotEntityHandler.entityType, plotEntityHandler],
  [plotSceneEntityHandler.entityType, plotSceneEntityHandler],
  [itemEntityHandler.entityType, itemEntityHandler],
  [itemJourneyEntityHandler.entityType, itemJourneyEntityHandler],
  [characterEntityHandler.entityType, characterEntityHandler],
  [characterRelationEntityHandler.entityType, characterRelationEntityHandler],
  [locationEntityHandler.entityType, locationEntityHandler],
  [noteEntityHandler.entityType, noteEntityHandler],
  [tagEntityHandler.entityType, tagEntityHandler],
  [boardEntityHandler.entityType, boardEntityHandler],
  [sketchEntityHandler.entityType, sketchEntityHandler],
  [scenePageEntityHandler.entityType, scenePageEntityHandler],
  [sceneMusicEntityHandler.entityType, sceneMusicEntityHandler],
  [songEntityHandler.entityType, songEntityHandler],
  [storyEntityHandler.entityType, storyEntityHandler],
  [locationMapEntityHandler.entityType, locationMapEntityHandler],
  [statEntityHandler.entityType, statEntityHandler],
  [galleryEntityHandler.entityType, galleryEntityHandler],
  [worldRuleEntityHandler.entityType, worldRuleEntityHandler],
  [modeEntityHandler.entityType, modeEntityHandler],
  [characterSceneEntityHandler.entityType, characterSceneEntityHandler],
  [locationRelationEntityHandler.entityType, locationRelationEntityHandler],
  [noteRelationEntityHandler.entityType, noteRelationEntityHandler],
  [tagRelationEntityHandler.entityType, tagRelationEntityHandler],
  [galleryRelationEntityHandler.entityType, galleryRelationEntityHandler],
  [seeAlsoRelationEntityHandler.entityType, seeAlsoRelationEntityHandler],
  [userEntityHandler.entityType, userEntityHandler],
  [suggestionEntityHandler.entityType, suggestionEntityHandler],
  [favoriteEntityHandler.entityType, favoriteEntityHandler],
  [operationLogEntityHandler.entityType, operationLogEntityHandler],
  [storySchemaFieldEntityHandler.entityType, storySchemaFieldEntityHandler],
  [attributeValueEntityHandler.entityType, attributeValueEntityHandler],
  [commentEntityHandler.entityType, commentEntityHandler],
  [choiceCheckGroupEntityHandler.entityType, choiceCheckGroupEntityHandler],
  [choiceCheckEntityHandler.entityType, choiceCheckEntityHandler],
  [effectEntityHandler.entityType, effectEntityHandler],
  [statStrengthEntityHandler.entityType, statStrengthEntityHandler],
  [statRelationEntityHandler.entityType, statRelationEntityHandler],
  [chapterAnchorEntityHandler.entityType, chapterAnchorEntityHandler],
  [storyCalendarEntityHandler.entityType, storyCalendarEntityHandler],
]);

setEntityHandlerMap(ENTITY_HANDLERS);

export const CONFLICT_RELATION_ENTITY_TYPES = new Set(
  [...ENTITY_HANDLERS.values()]
    .filter((handler) => handler.isConflictRelation)
    .map((handler) => handler.entityType),
);

export function getEntityReferenceFieldType(field: string): OperationLogEntityType | undefined {
  for (const handler of ENTITY_HANDLERS.values()) {
    const entityType = handler.referenceFields?.[field];
    if (entityType) return entityType;
  }
  return undefined;
}

/** Locates a native suggestion field from the entity that declares it for advanced search. */
export function getSuggestionSource(
  source: string,
): { entityType: OperationLogEntityType; field: string } | undefined {
  for (const handler of ENTITY_HANDLERS.values()) {
    const field = handler.advancedSearch?.find(
      (candidate) => candidate.suggestionsSource === source,
    );
    if (field) return { entityType: handler.entityType, field: field.name };
  }
  return undefined;
}

export interface StoryExportReference extends EntityExportReference {
  collection: string;
  targetCollection: string;
}

export interface StoryExportCollection {
  entityType: OperationLogEntityType;
  collection: string;
}

/**
 * Every array carried by a portable story package is owned by an entity handler. Hosts use this
 * to verify that an added entity is exported, imported and tested on both sides of sync.
 */
export function getStoryExportCollections(): readonly StoryExportCollection[] {
  return [...ENTITY_HANDLERS.values()].flatMap((handler) =>
    handler.exportCollection
      ? [{ entityType: handler.entityType, collection: handler.exportCollection }]
      : [],
  );
}

/**
 * Stable parent-before-child order for the collections whose relationships are ordinary foreign
 * keys. Hosts still own SQL and special JSON remapping, but no importer needs to rediscover this
 * domain graph or accidentally insert a Chapter before its Arc.
 */
export function getStoryImportCollectionOrder(): readonly string[] {
  const collections = getStoryExportCollections().map(({ collection }) => collection);
  const dependencies = new Map(collections.map((collection) => [collection, new Set<string>()]));
  for (const { collection, targetCollection } of getStoryExportReferences()) {
    dependencies.get(collection)?.add(targetCollection);
  }

  const completed = new Set<string>();
  const visiting = new Set<string>();
  const ordered: string[] = [];
  const visit = (collection: string) => {
    if (completed.has(collection)) return;
    if (visiting.has(collection)) {
      throw new Error(`Portable story collections have a circular dependency at ${collection}.`);
    }
    visiting.add(collection);
    for (const dependency of dependencies.get(collection) ?? []) visit(dependency);
    visiting.delete(collection);
    completed.add(collection);
    ordered.push(collection);
  };
  for (const collection of collections) visit(collection);
  return ordered;
}

/** Story-bound entity types that require one client and one API sync handler. */
export function getStorySyncEntityTypes(): readonly OperationLogEntityType[] {
  return [...ENTITY_HANDLERS.values()]
    .filter((handler) => handler.syncable !== false)
    .map((handler) => handler.entityType);
}

/**
 * What a plan's entity ceilings (`maxEntitiesPerStory`, `maxEntitiesTotal`) do not count at all. The Story
 * itself has its own ceiling (`maxStories`). A Favorite is a personal annotation. A Comment is a remark
 * on the story, not story content: it has its own per-story ceiling (`maxCommentsPerStory`), counted
 * for all its authors, against the story owner's plan.
 */
export const TIER_EXEMPT_ENTITY_TYPES: readonly string[] = [
  OperationLogEntityType.Story,
  ...STORY_PERSONAL_ENTITY_TYPES,
];

/**
 * Rows that only tie entities together or give them a value. Kept, synchronized and shown, never counted:
 * a plan limits what the writer creates (characters, scenes, custom field and stat definitions...), not how
 * many times those are linked or filled in.
 *
 * Derived from the structural classification in `entityVisibility` - the `link` kinds (character,
 * location, note, tag, gallery and see-also relations, the characters of a scene, the scenes of a plot,
 * an item's journey through scenes, a scene's music) and the `value` kinds (what a custom field holds
 * for an entity, a character's stat value, a choice's effects, a stat's ladder levels) - so deciding a
 * row "is a link" in one place moves billing with it. One billing adjustment on top: `Mode` bills as a
 * counted entity, so a character's modes count like the character's own definitions do; every other
 * link or value is free. The definitions links and values fill in (`StorySchemaField`, `Stat`) still count.
 */
export const TIER_RELATIONAL_ENTITY_TYPES: readonly string[] = [
  ...STORY_LINK_ENTITY_TYPES,
  ...STORY_VALUE_ENTITY_TYPES.filter((entityType) => entityType !== OperationLogEntityType.Mode),
];

/**
 * Rows that are part of another entity, or a consequence or configuration of one, so no plan counts them.
 * Counting the parts would charge twice for one thing the writer made: a scene is one entity whatever pages
 * and choices it holds, and a choice is one whatever checks and effects it has.
 *
 * Derived from the structural classification's `part` kinds (a scene's pages, a choice's checks, a
 * chapter's anchor scene, a route's steps), plus three billing adjustments on root kinds, each free for
 * its own reason:
 *  - `Choice`: the branching choice itself - its checks and effects already ride free as parts and
 *    values, and the choice is one with the scene that holds it;
 *  - `Suggestion`: the suggested values of a custom field - configuration of the field, not a new
 *    definition the writer made;
 *  - `Gallery`: a media file is limited by its bytes, which keep their own quota (`maxStorageBytesPerStory`,
 *    `maxStorageBytesTotal`), so counting the file as an entity as well would charge it twice.
 */
export const TIER_PART_ENTITY_TYPES: readonly string[] = [
  ...STORY_PART_ENTITY_TYPES,
  OperationLogEntityType.Choice,
  OperationLogEntityType.Suggestion,
  OperationLogEntityType.Gallery,
];

/**
 * The entity types the plan's entity ceilings count; the API enforces them, the client reports them.
 * Everything a story synchronizes is counted except the exempt, the links and values, and the parts.
 */
export function getTierCountedEntityTypes(): readonly OperationLogEntityType[] {
  return getStorySyncEntityTypes().filter(
    (type) =>
      !TIER_EXEMPT_ENTITY_TYPES.includes(type) &&
      !TIER_RELATIONAL_ENTITY_TYPES.includes(type) &&
      !TIER_PART_ENTITY_TYPES.includes(type),
  );
}

/**
 * How many entities of a portable story package a plan's entity ceilings would count: the live rows of the
 * counted types only, the same rule `getTierCountedEntityTypes` gives the API and the client elsewhere. For an
 * upload to be judged before it is written, not after.
 */
export function countTierEntitiesInStoryPackage(storyPackage: object): number {
  const counted = new Set<string>(getTierCountedEntityTypes());
  const collections = storyPackage as Record<string, unknown>;
  let total = 0;
  for (const { entityType, collection } of getStoryExportCollections()) {
    if (!counted.has(entityType)) continue;
    const rows = collections[collection];
    if (!Array.isArray(rows)) continue;
    total += rows.filter(
      (row) =>
        !(row && typeof row === 'object' && (row as { isDeleted?: unknown }).isDeleted === true),
    ).length;
  }
  return total;
}

/**
 * The entity types a story synchronizes that no plan counts: the links and values
 * (`TIER_RELATIONAL_ENTITY_TYPES`) and the parts, consequences and configuration (`TIER_PART_ENTITY_TYPES`).
 * The client shows them apart, for information.
 */
export function getTierFreeEntityTypes(): readonly OperationLogEntityType[] {
  return getStorySyncEntityTypes().filter(
    (type) => TIER_RELATIONAL_ENTITY_TYPES.includes(type) || TIER_PART_ENTITY_TYPES.includes(type),
  );
}

/**
 * Fails during registration rather than silently treating a new entity as an unresolvable sync
 * conflict at runtime. Database-backed handlers remain host-owned; only their required coverage is
 * domain metadata.
 */
export function assertStorySyncHandlerCoverage(entityTypes: Iterable<string>): void {
  const registered = new Set(entityTypes);
  const expected = new Set(getStorySyncEntityTypes());
  const missing = [...expected].filter((type) => !registered.has(type));
  const unexpected = [...registered].filter(
    (type) => !expected.has(type as OperationLogEntityType),
  );
  if (missing.length || unexpected.length) {
    throw new Error(
      `Story sync handlers are out of sync with entity metadata. Missing: ${missing.join(', ') || 'none'}; unexpected: ${unexpected.join(', ') || 'none'}.`,
    );
  }
}

/** Foreign keys in a portable export, declared by their source and target entity handlers. */
export function getStoryExportReferences(): readonly StoryExportReference[] {
  return [...ENTITY_HANDLERS.values()].flatMap((handler) => {
    if (!handler.exportReferences?.length) return [];
    const collection = handler.exportCollection;
    if (!collection) {
      throw new Error(
        `${handler.entityType} declares export references without an export collection.`,
      );
    }
    return handler.exportReferences.map((reference) => {
      const targetCollection = ENTITY_HANDLERS.get(reference.targetEntityType)?.exportCollection;
      if (!targetCollection) {
        throw new Error(
          `${handler.entityType}.${reference.field} has no export collection for ${reference.targetEntityType}.`,
        );
      }
      return { ...reference, collection, targetCollection };
    });
  });
}

export function getEntityConflictLabelKey(entityType: string): string {
  return (
    getEntityDomainHandler(entityType as OperationLogEntityType)?.conflictLabelKey ?? entityType
  );
}

export function isConflictRelationEntity(entityType: string): boolean {
  return getEntityDomainHandler(entityType as OperationLogEntityType)?.isConflictRelation ?? false;
}

/** Fixed references come from the generic handler contract; relations add polymorphic pairs locally. */
export function getEntityConflictReferences(
  entityType: string,
): readonly EntityConflictReference[] {
  const handler = getEntityDomainHandler(entityType as OperationLogEntityType);
  if (!handler) return [];
  const fixed = Object.entries(handler.referenceFields ?? {}).map(([field, target]) => ({
    kind: 'fixed' as const,
    field,
    entityType: target,
  }));
  return [...fixed, ...(handler.conflictReferences ?? [])];
}

/** Delegates a relation conflict's wording to the entity that owns its domain fields. */
export function summarizeEntityConflictRelation(
  entityType: string,
  row: Record<string, unknown>,
  context: EntityConflictRelationSummaryContext,
): EntityConflictRelationSummary | undefined {
  return getEntityDomainHandler(entityType as OperationLogEntityType)?.summarizeConflictRelation?.(
    row,
    context,
  );
}

export interface EntityRowReference {
  entityType: string;
  id: string;
}

/**
 * Reads the references declared by an entity handler from one untyped persisted row. This keeps
 * hosts from recreating a relation switch merely to batch-load labels for recovery or audit UIs.
 */
export function getEntityRowReferences(
  entityType: string,
  row: Record<string, unknown>,
): readonly EntityRowReference[] {
  const stringAt = (field: string): string | undefined => {
    const value = row[field];
    return typeof value === 'string' && value.trim() ? value : undefined;
  };

  return getEntityConflictReferences(entityType).flatMap((reference) => {
    if (reference.kind === 'fixed') {
      const id = stringAt(reference.field);
      return id ? [{ entityType: reference.entityType, id }] : [];
    }

    const id = stringAt(reference.idField);
    const targetType = stringAt(reference.typeField);
    return id && targetType ? [{ entityType: targetType, id }] : [];
  });
}
