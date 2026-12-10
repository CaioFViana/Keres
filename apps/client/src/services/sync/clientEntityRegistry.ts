import { defineEntity, createEntityRegistry, type SyncEntityDefinition } from '@keres/sync';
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
 * normalization), the pull-path handler, and the fields a payload must never overwrite. The table
 * map (`db/entityTableRegistry`) and the handler map (`registerClientSyncHandlers`) are derived from
 * this list, so adding an entity is a single edit.
 */

/** Identity and engine-administered columns, protected on every entity. */
export interface ClientEntityDefinition extends SyncEntityDefinition {
  readonly table: SQLiteTable;
  readonly handler: ClientSyncEntityHandler;
}

const entity = (definition: {
  name: string;
  table: SQLiteTable;
  handler: ClientSyncEntityHandler;
}): ClientEntityDefinition =>
  defineEntity<ClientEntityDefinition>({
    ...definition,
    protectedFields: [
      ...CLIENT_COMMON_PROTECTED_FIELDS,
      ...(definition.handler.protectedFields ?? []),
    ],
  });

/** Every entity this build can both push and apply. Order is irrelevant; lookup is by name. */
export const CLIENT_ENTITY_DEFINITIONS: readonly ClientEntityDefinition[] = [
  entity({ name: 'Story', table: schema.stories, handler: new StoryClientSyncHandler() }),
  entity({ name: 'Character', table: schema.characters, handler: new CharacterClientSyncHandler() }),
  entity({ name: 'Tag', table: schema.tags, handler: new TagClientSyncHandler() }),
  entity({ name: 'TagRelation', table: schema.tagRelations, handler: new TagRelationClientSyncHandler() }),
  entity({ name: 'Note', table: schema.notes, handler: new NoteClientSyncHandler() }),
  entity({ name: 'NoteRelation', table: schema.noteRelations, handler: new NoteRelationClientSyncHandler() }),
  entity({ name: 'WorldRule', table: schema.worldRules, handler: new WorldRuleClientSyncHandler() }),
  entity({ name: 'ChapterAnchor', table: schema.chapterAnchors, handler: new ChapterAnchorClientSyncHandler() }),
  entity({ name: 'StoryCalendar', table: schema.storyCalendars, handler: new StoryCalendarClientSyncHandler() }),
  entity({ name: 'StoryArc', table: schema.storyArcs, handler: new StoryArcClientSyncHandler() }),
  entity({ name: 'Board', table: schema.boards, handler: new BoardClientSyncHandler() }),
  entity({ name: 'Sketch', table: schema.sketches, handler: new SketchClientSyncHandler() }),
  entity({ name: 'ScenePage', table: schema.scenePages, handler: new ScenePageClientSyncHandler() }),
  entity({ name: 'SceneMusic', table: schema.sceneMusic, handler: new SceneMusicClientSyncHandler() }),
  entity({ name: 'Song', table: schema.songs, handler: new SongClientSyncHandler() }),
  entity({ name: 'CharacterRelation', table: schema.characterRelations, handler: new CharacterRelationClientSyncHandler() }),
  entity({ name: 'Location', table: schema.locations, handler: new LocationClientSyncHandler() }),
  entity({ name: 'LocationMap', table: schema.locationMaps, handler: new LocationMapClientSyncHandler() }),
  entity({ name: 'LocationRelation', table: schema.locationRelations, handler: new LocationRelationClientSyncHandler() }),
  entity({ name: 'Chapter', table: schema.chapters, handler: new ChapterClientSyncHandler() }),
  entity({ name: 'CharacterScene', table: schema.characterScenes, handler: new CharacterSceneClientSyncHandler() }),
  entity({ name: 'Choice', table: schema.choices, handler: new ChoiceClientSyncHandler() }),
  entity({ name: 'ChoiceCheckGroup', table: schema.choiceCheckGroups, handler: new ChoiceCheckGroupClientSyncHandler() }),
  entity({ name: 'ChoiceCheck', table: schema.choiceChecks, handler: new ChoiceCheckClientSyncHandler() }),
  entity({ name: 'Effect', table: schema.effects, handler: new EffectClientSyncHandler() }),
  entity({ name: 'Item', table: schema.items, handler: new ItemClientSyncHandler() }),
  entity({ name: 'ItemJourney', table: schema.itemJourneys, handler: new ItemJourneyClientSyncHandler() }),
  entity({ name: 'Plot', table: schema.plots, handler: new PlotClientSyncHandler() }),
  entity({ name: 'PlotScene', table: schema.plotScenes, handler: new PlotSceneClientSyncHandler() }),
  entity({ name: 'Route', table: schema.routes, handler: new RouteClientSyncHandler() }),
  entity({ name: 'RouteStep', table: schema.routeSteps, handler: new RouteStepClientSyncHandler() }),
  entity({ name: 'Scene', table: schema.scenes, handler: new SceneClientSyncHandler() }),
  entity({ name: 'Gallery', table: schema.galleries, handler: new GalleryClientSyncHandler() }),
  entity({ name: 'GalleryRelation', table: schema.galleryRelations, handler: new GalleryRelationClientSyncHandler() }),
  entity({ name: 'StorySchemaField', table: schema.storySchemaFields, handler: new StorySchemaFieldClientSyncHandler() }),
  entity({ name: 'AttributeValue', table: schema.attributeValues, handler: new AttributeValueClientSyncHandler() }),
  entity({ name: 'Favorite', table: schema.favorites, handler: new FavoriteClientSyncHandler() }),
  entity({ name: 'SeeAlsoRelation', table: schema.seeAlsoRelations, handler: new SeeAlsoRelationClientSyncHandler() }),
  entity({ name: 'Comment', table: schema.comments, handler: new CommentClientSyncHandler() }),
  entity({ name: 'Suggestion', table: schema.suggestions, handler: new SuggestionClientSyncHandler() }),
  entity({ name: 'Stat', table: schema.stats, handler: new StatClientSyncHandler() }),
  entity({ name: 'StatStrength', table: schema.statStrengths, handler: new StatStrengthClientSyncHandler() }),
  entity({ name: 'StatRelation', table: schema.statRelations, handler: new StatRelationClientSyncHandler() }),
  entity({ name: 'Mode', table: schema.modes, handler: new ModeClientSyncHandler() }),
];

export const CLIENT_ENTITY_REGISTRY = createEntityRegistry(CLIENT_ENTITY_DEFINITIONS);

// Startup guard: the registry is the exhaustive *syncable* set, not every enum member (`User` and
// `OperationLog` are presentation-only handlers with `syncable: false`).
CLIENT_ENTITY_REGISTRY.assertComplete(getStorySyncEntityTypes());

export function getClientEntityDefinition(name: string): ClientEntityDefinition | undefined {
  return CLIENT_ENTITY_REGISTRY.get(name);
}

export function getClientEntityHandler(name: string): ClientSyncEntityHandler | undefined {
  return CLIENT_ENTITY_REGISTRY.get(name)?.handler;
}

export function clientProtectedFields(name: string): ReadonlySet<string> {
  return new Set(CLIENT_ENTITY_REGISTRY.get(name)?.protectedFields ?? CLIENT_COMMON_PROTECTED_FIELDS);
}
