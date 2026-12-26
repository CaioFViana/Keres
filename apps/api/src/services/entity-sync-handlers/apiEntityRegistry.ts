import {
  SYNC_CLIENT_IMMUTABLE_FIELD_SET,
  assertStorySyncHandlerCoverage,
  getStorySyncEntityTypes,
} from '@keres/shared';
import {
  createEntityRegistry,
  defineEntity,
  type EntityRegistry,
  type EntityStore,
  type SyncEntityDefinition,
} from '@keres/charon';
import { createSyncAdapter, type SyncAdapter } from '@/db/chooseDB';
import { API_ENTITY_TABLES } from '@/db/entityTables';
import type { ApplicationTable } from '@/db/schema/columns';
import { AttributeValueSyncHandler } from './AttributeValueSyncHandler';
import type { SyncEntityHandler } from './BaseSyncEntityHandler';
import { BoardSyncHandler } from './BoardSyncHandler';
import { ChapterAnchorSyncHandler } from './ChapterAnchorSyncHandler';
import { ChapterSyncHandler } from './ChapterSyncHandler';
import { CharacterRelationSyncHandler } from './CharacterRelationSyncHandler';
import { CharacterSceneSyncHandler } from './CharacterSceneSyncHandler';
import { CharacterSyncHandler } from './CharacterSyncHandler';
import { ChoiceCheckGroupSyncHandler } from './ChoiceCheckGroupSyncHandler';
import { ChoiceCheckSyncHandler } from './ChoiceCheckSyncHandler';
import { ChoiceSyncHandler } from './ChoiceSyncHandler';
import { CommentSyncHandler } from './CommentSyncHandler';
import { EffectSyncHandler } from './EffectSyncHandler';
import { FavoriteSyncHandler } from './FavoriteSyncHandler';
import { GalleryRelationSyncHandler } from './GalleryRelationSyncHandler';
import { GallerySyncHandler } from './GallerySyncHandler';
import { ItemJourneySyncHandler } from './ItemJourneySyncHandler';
import { ItemSyncHandler } from './ItemSyncHandler';
import { LocationMapSyncHandler } from './LocationMapSyncHandler';
import { LocationRelationSyncHandler } from './LocationRelationSyncHandler';
import { LocationSyncHandler } from './LocationSyncHandler';
import { ModeSyncHandler } from './ModeSyncHandler';
import { NoteRelationSyncHandler } from './NoteRelationSyncHandler';
import { NoteSyncHandler } from './NoteSyncHandler';
import { PlotSceneSyncHandler } from './PlotSceneSyncHandler';
import { PlotSyncHandler } from './PlotSyncHandler';
import { RouteStepSyncHandler } from './RouteStepSyncHandler';
import { RouteSyncHandler } from './RouteSyncHandler';
import { SceneMusicSyncHandler } from './SceneMusicSyncHandler';
import { ScenePageSyncHandler } from './ScenePageSyncHandler';
import { SceneSyncHandler } from './SceneSyncHandler';
import { SeeAlsoRelationSyncHandler } from './SeeAlsoRelationSyncHandler';
import { SketchSyncHandler } from './SketchSyncHandler';
import { SongSyncHandler } from './SongSyncHandler';
import { StatRelationSyncHandler } from './StatRelationSyncHandler';
import { StatStrengthSyncHandler } from './StatStrengthSyncHandler';
import { StatSyncHandler } from './StatSyncHandler';
import { StoryArcSyncHandler } from './StoryArcSyncHandler';
import { StoryCalendarSyncHandler } from './StoryCalendarSyncHandler';
import { StorySchemaFieldSyncHandler } from './StorySchemaFieldSyncHandler';
import { StorySyncHandler } from './StorySyncHandler';
import { SuggestionSyncHandler } from './SuggestionSyncHandler';
import { TagRelationSyncHandler } from './TagRelationSyncHandler';
import { TagSyncHandler } from './TagSyncHandler';
import { WorldRuleSyncHandler } from './WorldRuleSyncHandler';

/**
 * The one list of synchronized entities on the API.
 *
 * Each definition carries everything the server engine needs: the host handler (validation and
 * write rules), the adapter-backed store for its table, the table itself, and the engine rules
 * the handler already declares (compaction tier, tier-limit scope, protected fields). The
 * handler map (`registerApiSyncHandlers`) and the table lookup (`ApiEntityTableRegistry`) are
 * views of this list, so adding an entity is a single edit here.
 */
export interface ApiEntityDefinition extends SyncEntityDefinition {
  readonly handler: SyncEntityHandler;
  readonly store: EntityStore;
  readonly table: ApplicationTable;
}

const HANDLER_FACTORIES: readonly (() => SyncEntityHandler)[] = [
  () => new StorySyncHandler(),
  () => new CharacterSyncHandler(),
  () => new ChapterSyncHandler(),
  () => new LocationSyncHandler(),
  () => new SceneSyncHandler(),
  () => new ScenePageSyncHandler(),
  () => new SceneMusicSyncHandler(),
  () => new SongSyncHandler(),
  () => new GallerySyncHandler(),
  () => new GalleryRelationSyncHandler(),
  () => new NoteSyncHandler(),
  () => new WorldRuleSyncHandler(),
  () => new ChoiceSyncHandler(),
  () => new ChoiceCheckGroupSyncHandler(),
  () => new ChoiceCheckSyncHandler(),
  () => new EffectSyncHandler(),
  () => new CharacterSceneSyncHandler(),
  () => new ChapterAnchorSyncHandler(),
  () => new StoryCalendarSyncHandler(),
  () => new StoryArcSyncHandler(),
  () => new BoardSyncHandler(),
  () => new SketchSyncHandler(),
  () => new LocationMapSyncHandler(),
  () => new CharacterRelationSyncHandler(),
  () => new ItemSyncHandler(),
  () => new ItemJourneySyncHandler(),
  () => new PlotSyncHandler(),
  () => new PlotSceneSyncHandler(),
  () => new RouteSyncHandler(),
  () => new RouteStepSyncHandler(),
  () => new SuggestionSyncHandler(),
  () => new TagSyncHandler(),
  () => new TagRelationSyncHandler(),
  () => new NoteRelationSyncHandler(),
  () => new StorySchemaFieldSyncHandler(),
  () => new AttributeValueSyncHandler(),
  () => new LocationRelationSyncHandler(),
  () => new FavoriteSyncHandler(),
  () => new SeeAlsoRelationSyncHandler(),
  () => new CommentSyncHandler(),
  () => new ModeSyncHandler(),
  () => new StatSyncHandler(),
  () => new StatStrengthSyncHandler(),
  () => new StatRelationSyncHandler(),
];

/**
 * The entity types whose updates are big - a scene's body, a sketch's strokes, a board, a map, a
 * song - so history squashes them sooner and keeps fewer granular updates. Host policy data for
 * the registry below; the compaction algorithm itself knows no entity names.
 */
export const heavyCompactionEntityNames: ReadonlySet<string> = new Set([
  'Scene',
  'Sketch',
  'Board',
  'LocationMap',
  'Song',
]);

function buildApiEntityRegistry(): {
  registry: EntityRegistry<ApiEntityDefinition>;
  adapter: SyncAdapter;
} {
  const handlers = HANDLER_FACTORIES.map((createHandler) => createHandler());
  if (new Set(handlers.map((handler) => handler.entityName)).size !== handlers.length) {
    throw new Error('API sync handler registry contains duplicate entity types.');
  }
  assertStorySyncHandlerCoverage(handlers.map((handler) => handler.entityName));

  const naturalKeys = Object.fromEntries(
    handlers
      .filter((handler) => handler.naturalKey && handler.naturalKey.length > 0)
      .map((handler) => [handler.entityName, handler.naturalKey]),
  );
  const adapter = createSyncAdapter(naturalKeys);

  const definitions = handlers.map((handler) =>
    defineEntity<ApiEntityDefinition>({
      name: handler.entityName,
      handler,
      store: adapter.entityStore(handler.entityName),
      table: (() => {
        const table = API_ENTITY_TABLES[handler.entityName as keyof typeof API_ENTITY_TABLES];
        if (!table) {
          throw new Error(`API entity registry: no table declared for '${handler.entityName}'.`);
        }
        return table;
      })(),
      // The server's never-overwrite list is the shared immutable set the handlers strip and
      // refuse on (`stripImmutableFields`/`assertNoImmutableFieldWrites` in the base handler).
      protectedFields: [...SYNC_CLIENT_IMMUTABLE_FIELD_SET],
      compaction: heavyCompactionEntityNames.has(handler.entityName)
        ? { tier: 'heavy' }
        : handler.entityName === 'Favorite'
          ? { partitionBy: ['userId'] }
          : undefined,
      limits: {
        scope: handler.tierLimitScope === 'story' ? 'scope' : handler.tierLimitScope,
      },
    }),
  );

  const registry = createEntityRegistry(definitions);
  registry.assertComplete(getStorySyncEntityTypes());
  return { registry, adapter };
}

const built = buildApiEntityRegistry();

export const apiEntityRegistry = built.registry;

/** The dialect adapter built for this process's driver; sync services take their ports from it. */
export const apiSyncAdapter = built.adapter;
