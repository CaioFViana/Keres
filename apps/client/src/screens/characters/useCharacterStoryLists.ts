import { useMemo } from 'react';
import { useDrizzle } from '@/src/db';
import { useStoryLists } from '@/src/hooks/lists/useStoryEntities';
import { createItemJourneyService } from '@/src/services/storymanagement/entities/ItemJourneyService';
import { createItemService } from '@/src/services/storymanagement/entities/ItemService';
import { createLocationService } from '@/src/services/storymanagement/entities/LocationService';
import { createSceneService } from '@/src/services/storymanagement/scenes-chapters/SceneService';
import type { CharacterDetailServices } from './useCharacterDetailServices';

const CHARACTER_EVENTS = ['character_changed'] as const;
const CHARACTER_RELATION_EVENTS = ['character_relation_changed'] as const;
const CHARACTER_SCENE_EVENTS = ['character_scene_changed'] as const;
const SCENE_EVENTS = ['scene_changed'] as const;
const ITEM_EVENTS = ['item_changed'] as const;
const ITEM_JOURNEY_EVENTS = ['item_journey_changed'] as const;
const LOCATION_EVENTS = ['location_changed'] as const;

/**
 * Everything the character detail shows from the rest of the story, plus the character's own
 * relations and scenes. The story's lists reload on any change in the story; the character's own
 * reload when an event names this character.
 */
export function useCharacterStoryLists(
  { characterService, relationService, characterSceneService }: CharacterDetailServices,
  storyId: string | undefined,
  characterId: string,
) {
  const drizzleDb = useDrizzle();
  const storyLoaders = useMemo(() => {
    const scenes = createSceneService(drizzleDb);
    const items = createItemService(drizzleDb);
    const itemJourneys = createItemJourneyService(drizzleDb);
    const locations = createLocationService(drizzleDb);
    return {
      scenes: (id: string) => scenes.getScenesByStoryId(id),
      items: (id: string) => items.getAllByStoryId(id),
      itemJourneys: (id: string) => itemJourneys.getAllByStoryId(id),
      locations: (id: string) => locations.getAllByStoryId(id),
    };
  }, [drizzleDb]);
  const loadCharacters = useMemo(
    () => (id: string) => characterService.getAllByStoryId(id),
    [characterService],
  );
  const loadRelations = useMemo(
    () => (id: string) => relationService.getRelationsForCharacter(id, characterId),
    [relationService, characterId],
  );
  const loadCharacterScenes = useMemo(
    () => (id: string) => characterSceneService.getRelationsForCharacter(id, characterId),
    [characterSceneService, characterId],
  );

  return useStoryLists(storyId, {
    characters: { load: loadCharacters, events: CHARACTER_EVENTS, label: 'all characters' },
    relations: {
      load: loadRelations,
      events: CHARACTER_RELATION_EVENTS,
      label: 'character relations',
      entityId: characterId,
    },
    characterScenes: {
      load: loadCharacterScenes,
      events: CHARACTER_SCENE_EVENTS,
      label: 'character scene relations',
      entityId: characterId,
    },
    scenes: { load: storyLoaders.scenes, events: SCENE_EVENTS, label: 'all scenes' },
    items: { load: storyLoaders.items, events: ITEM_EVENTS, label: 'all items' },
    itemJourneys: {
      load: storyLoaders.itemJourneys,
      events: ITEM_JOURNEY_EVENTS,
      label: 'all item journeys',
    },
    locations: { load: storyLoaders.locations, events: LOCATION_EVENTS, label: 'all locations' },
  });
}
