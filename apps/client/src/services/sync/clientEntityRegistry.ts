import { defineEntity, createEntityRegistry, type SyncEntityDefinition } from '@keres/charon';
import { getStorySyncEntityTypes } from '@keres/shared';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { CLIENT_COMMON_PROTECTED_FIELDS } from '@/src/db/entityColumns';
import * as schema from '@/src/db/schema';
import type { ClientSyncEntityHandler } from '@/src/services/entity-sync-handlers/ClientSyncEntityHandler';
import { AttributeValueClientSyncHandler } from '@/src/services/entity-sync-handlers/AttributeValueClientSyncHandler';
import { BoardClientSyncHandler } from '@/src/services/entity-sync-handlers/BoardClientSyncHandler';
import { ChapterAnchorClientSyncHandler } from '@/src/services/entity-sync-handlers/ChapterAnchorClientSyncHandler';
import { ChapterClientSyncHandler } from '@/src/services/entity-sync-handlers/ChapterClientSyncHandler';
import { CharacterClientSyncHandler } from '@/src/services/entity-sync-handlers/CharacterClientSyncHandler';
import { CharacterRelationClientSyncHandler } from '@/src/services/entity-sync-handlers/CharacterRelationClientSyncHandler';
import { CharacterSceneClientSyncHandler } from '@/src/services/entity-sync-handlers/CharacterSceneClientSyncHandler';
import { ChoiceCheckClientSyncHandler } from '@/src/services/entity-sync-handlers/ChoiceCheckClientSyncHandler';
import { ChoiceCheckGroupClientSyncHandler } from '@/src/services/entity-sync-handlers/ChoiceCheckGroupClientSyncHandler';
import { ChoiceClientSyncHandler } from '@/src/services/entity-sync-handlers/ChoiceClientSyncHandler';
import { CommentClientSyncHandler } from '@/src/services/entity-sync-handlers/CommentClientSyncHandler';
import { EffectClientSyncHandler } from '@/src/services/entity-sync-handlers/EffectClientSyncHandler';
import { FavoriteClientSyncHandler } from '@/src/services/entity-sync-handlers/FavoriteClientSyncHandler';
import { GalleryClientSyncHandler } from '@/src/services/entity-sync-handlers/GalleryClientSyncHandler';
import { GalleryRelationClientSyncHandler } from '@/src/services/entity-sync-handlers/GalleryRelationClientSyncHandler';
import { ItemClientSyncHandler } from '@/src/services/entity-sync-handlers/ItemClientSyncHandler';
import { ItemJourneyClientSyncHandler } from '@/src/services/entity-sync-handlers/ItemJourneyClientSyncHandler';
import { LocationClientSyncHandler } from '@/src/services/entity-sync-handlers/LocationClientSyncHandler';
import { LocationMapClientSyncHandler } from '@/src/services/entity-sync-handlers/LocationMapClientSyncHandler';
import { LocationRelationClientSyncHandler } from '@/src/services/entity-sync-handlers/LocationRelationClientSyncHandler';
import { NoteClientSyncHandler } from '@/src/services/entity-sync-handlers/NoteClientSyncHandler';
import { NoteRelationClientSyncHandler } from '@/src/services/entity-sync-handlers/NoteRelationClientSyncHandler';
import { PlotClientSyncHandler } from '@/src/services/entity-sync-handlers/PlotClientSyncHandler';
import { PlotSceneClientSyncHandler } from '@/src/services/entity-sync-handlers/PlotSceneClientSyncHandler';
import { RouteClientSyncHandler } from '@/src/services/entity-sync-handlers/RouteClientSyncHandler';
import { RouteStepClientSyncHandler } from '@/src/services/entity-sync-handlers/RouteStepClientSyncHandler';
import { SceneClientSyncHandler } from '@/src/services/entity-sync-handlers/SceneClientSyncHandler';
import { SceneMusicClientSyncHandler } from '@/src/services/entity-sync-handlers/SceneMusicClientSyncHandler';
import { ScenePageClientSyncHandler } from '@/src/services/entity-sync-handlers/ScenePageClientSyncHandler';
import { SeeAlsoRelationClientSyncHandler } from '@/src/services/entity-sync-handlers/SeeAlsoRelationClientSyncHandler';
import { SketchClientSyncHandler } from '@/src/services/entity-sync-handlers/SketchClientSyncHandler';
import { SongClientSyncHandler } from '@/src/services/entity-sync-handlers/SongClientSyncHandler';
import {
  ModeClientSyncHandler,
  StatClientSyncHandler,
  StatRelationClientSyncHandler,
  StatStrengthClientSyncHandler,
} from '@/src/services/entity-sync-handlers/StatClientSyncHandler';
import { StoryArcClientSyncHandler } from '@/src/services/entity-sync-handlers/StoryArcClientSyncHandler';
import { StoryCalendarClientSyncHandler } from '@/src/services/entity-sync-handlers/StoryCalendarClientSyncHandler';
import { StoryClientSyncHandler } from '@/src/services/entity-sync-handlers/StoryClientSyncHandler';
import { StorySchemaFieldClientSyncHandler } from '@/src/services/entity-sync-handlers/StorySchemaFieldClientSyncHandler';
import { SuggestionClientSyncHandler } from '@/src/services/entity-sync-handlers/SuggestionClientSyncHandler';
import { TagClientSyncHandler } from '@/src/services/entity-sync-handlers/TagClientSyncHandler';
import { TagRelationClientSyncHandler } from '@/src/services/entity-sync-handlers/TagRelationClientSyncHandler';
import { WorldRuleClientSyncHandler } from '@/src/services/entity-sync-handlers/WorldRuleClientSyncHandler';

/**
 * The one list of synchronized entities on the client.
 *
 * Each definition carries everything the engine needs at runtime: the local table (for column
 * normalization), a handler factory, and the fields a payload must never overwrite. The table
 * map (`db/entityTableRegistry`) and the handler map (`registerClientSyncHandlers`) are derived
 * from this list, so adding an entity is a single edit. Handlers are built per engine instance,
 * never shared: a handler carries the mutable database binding the pull swaps per transaction,
 * so two engines (or two devices in a test) must not hold the same instance.
 */

export interface ClientEntityDefinition extends SyncEntityDefinition {
  readonly table: SQLiteTable;
  readonly createHandler: () => ClientSyncEntityHandler;
}

const entity = (definition: {
  name: string;
  table: SQLiteTable;
  createHandler: () => ClientSyncEntityHandler;
}): ClientEntityDefinition =>
  defineEntity<ClientEntityDefinition>({
    name: definition.name,
    table: definition.table,
    createHandler: definition.createHandler,
    protectedFields: [
      ...CLIENT_COMMON_PROTECTED_FIELDS,
      ...(definition.createHandler().protectedFields ?? []),
    ],
  });

/** Every entity this build can both push and apply. Order is irrelevant; lookup is by name. */
export const CLIENT_ENTITY_DEFINITIONS: readonly ClientEntityDefinition[] = [
  entity({
    name: 'Story',
    table: schema.stories,
    createHandler: () => new StoryClientSyncHandler(),
  }),
  entity({
    name: 'Character',
    table: schema.characters,
    createHandler: () => new CharacterClientSyncHandler(),
  }),
  entity({ name: 'Tag', table: schema.tags, createHandler: () => new TagClientSyncHandler() }),
  entity({
    name: 'TagRelation',
    table: schema.tagRelations,
    createHandler: () => new TagRelationClientSyncHandler(),
  }),
  entity({ name: 'Note', table: schema.notes, createHandler: () => new NoteClientSyncHandler() }),
  entity({
    name: 'NoteRelation',
    table: schema.noteRelations,
    createHandler: () => new NoteRelationClientSyncHandler(),
  }),
  entity({
    name: 'WorldRule',
    table: schema.worldRules,
    createHandler: () => new WorldRuleClientSyncHandler(),
  }),
  entity({
    name: 'ChapterAnchor',
    table: schema.chapterAnchors,
    createHandler: () => new ChapterAnchorClientSyncHandler(),
  }),
  entity({
    name: 'StoryCalendar',
    table: schema.storyCalendars,
    createHandler: () => new StoryCalendarClientSyncHandler(),
  }),
  entity({
    name: 'StoryArc',
    table: schema.storyArcs,
    createHandler: () => new StoryArcClientSyncHandler(),
  }),
  entity({
    name: 'Board',
    table: schema.boards,
    createHandler: () => new BoardClientSyncHandler(),
  }),
  entity({
    name: 'Sketch',
    table: schema.sketches,
    createHandler: () => new SketchClientSyncHandler(),
  }),
  entity({
    name: 'ScenePage',
    table: schema.scenePages,
    createHandler: () => new ScenePageClientSyncHandler(),
  }),
  entity({
    name: 'SceneMusic',
    table: schema.sceneMusic,
    createHandler: () => new SceneMusicClientSyncHandler(),
  }),
  entity({ name: 'Song', table: schema.songs, createHandler: () => new SongClientSyncHandler() }),
  entity({
    name: 'CharacterRelation',
    table: schema.characterRelations,
    createHandler: () => new CharacterRelationClientSyncHandler(),
  }),
  entity({
    name: 'Location',
    table: schema.locations,
    createHandler: () => new LocationClientSyncHandler(),
  }),
  entity({
    name: 'LocationMap',
    table: schema.locationMaps,
    createHandler: () => new LocationMapClientSyncHandler(),
  }),
  entity({
    name: 'LocationRelation',
    table: schema.locationRelations,
    createHandler: () => new LocationRelationClientSyncHandler(),
  }),
  entity({
    name: 'Chapter',
    table: schema.chapters,
    createHandler: () => new ChapterClientSyncHandler(),
  }),
  entity({
    name: 'CharacterScene',
    table: schema.characterScenes,
    createHandler: () => new CharacterSceneClientSyncHandler(),
  }),
  entity({
    name: 'Choice',
    table: schema.choices,
    createHandler: () => new ChoiceClientSyncHandler(),
  }),
  entity({
    name: 'ChoiceCheckGroup',
    table: schema.choiceCheckGroups,
    createHandler: () => new ChoiceCheckGroupClientSyncHandler(),
  }),
  entity({
    name: 'ChoiceCheck',
    table: schema.choiceChecks,
    createHandler: () => new ChoiceCheckClientSyncHandler(),
  }),
  entity({
    name: 'Effect',
    table: schema.effects,
    createHandler: () => new EffectClientSyncHandler(),
  }),
  entity({ name: 'Item', table: schema.items, createHandler: () => new ItemClientSyncHandler() }),
  entity({
    name: 'ItemJourney',
    table: schema.itemJourneys,
    createHandler: () => new ItemJourneyClientSyncHandler(),
  }),
  entity({ name: 'Plot', table: schema.plots, createHandler: () => new PlotClientSyncHandler() }),
  entity({
    name: 'PlotScene',
    table: schema.plotScenes,
    createHandler: () => new PlotSceneClientSyncHandler(),
  }),
  entity({
    name: 'Route',
    table: schema.routes,
    createHandler: () => new RouteClientSyncHandler(),
  }),
  entity({
    name: 'RouteStep',
    table: schema.routeSteps,
    createHandler: () => new RouteStepClientSyncHandler(),
  }),
  entity({
    name: 'Scene',
    table: schema.scenes,
    createHandler: () => new SceneClientSyncHandler(),
  }),
  entity({
    name: 'Gallery',
    table: schema.galleries,
    createHandler: () => new GalleryClientSyncHandler(),
  }),
  entity({
    name: 'GalleryRelation',
    table: schema.galleryRelations,
    createHandler: () => new GalleryRelationClientSyncHandler(),
  }),
  entity({
    name: 'StorySchemaField',
    table: schema.storySchemaFields,
    createHandler: () => new StorySchemaFieldClientSyncHandler(),
  }),
  entity({
    name: 'AttributeValue',
    table: schema.attributeValues,
    createHandler: () => new AttributeValueClientSyncHandler(),
  }),
  entity({
    name: 'Favorite',
    table: schema.favorites,
    createHandler: () => new FavoriteClientSyncHandler(),
  }),
  entity({
    name: 'SeeAlsoRelation',
    table: schema.seeAlsoRelations,
    createHandler: () => new SeeAlsoRelationClientSyncHandler(),
  }),
  entity({
    name: 'Comment',
    table: schema.comments,
    createHandler: () => new CommentClientSyncHandler(),
  }),
  entity({
    name: 'Suggestion',
    table: schema.suggestions,
    createHandler: () => new SuggestionClientSyncHandler(),
  }),
  entity({ name: 'Stat', table: schema.stats, createHandler: () => new StatClientSyncHandler() }),
  entity({
    name: 'StatStrength',
    table: schema.statStrengths,
    createHandler: () => new StatStrengthClientSyncHandler(),
  }),
  entity({
    name: 'StatRelation',
    table: schema.statRelations,
    createHandler: () => new StatRelationClientSyncHandler(),
  }),
  entity({ name: 'Mode', table: schema.modes, createHandler: () => new ModeClientSyncHandler() }),
];

export const CLIENT_ENTITY_REGISTRY = createEntityRegistry(CLIENT_ENTITY_DEFINITIONS);

// Startup guard: the registry is the exhaustive *syncable* set, not every enum member (`User` and
// `OperationLog` are presentation-only handlers with `syncable: false`).
CLIENT_ENTITY_REGISTRY.assertComplete(getStorySyncEntityTypes());

export function getClientEntityDefinition(name: string): ClientEntityDefinition | undefined {
  return CLIENT_ENTITY_REGISTRY.get(name);
}
