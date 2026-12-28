import { describe, expect, it } from 'vitest';
import {
  classifyStoryEntity,
  getStoryEntityVisibilityReferences,
  STORY_ENTITY_CLASSIFICATION,
} from '../../entity-solvers/entities/entityVisibility';
import { getStorySyncEntityTypes } from '../../entity-solvers/entities/EntityRegistry';
import { OperationLogEntityType } from '../../metadata/OperationLogEntityType';
import { resolveVisibleEntityIds } from '../../rules/storyVisibility';
import type { StoryCapabilities } from '../../schemas/story/StoryRoleSchemas';

const capabilities = (read: StoryCapabilities['read']): Pick<StoryCapabilities, 'read'> => ({
  read,
});

describe('story entity classification', () => {
  it('classifies every syncable entity exactly once', () => {
    for (const entityType of getStorySyncEntityTypes()) {
      expect(classifyStoryEntity(entityType), entityType).toBeDefined();
      expect(classifyStoryEntity(entityType).category).toBeTruthy();
    }
    expect(STORY_ENTITY_CLASSIFICATION[OperationLogEntityType.CharacterScene]).toMatchObject({
      kind: 'link',
      category: 'world',
    });
    expect(STORY_ENTITY_CLASSIFICATION[OperationLogEntityType.ScenePage]).toMatchObject({
      kind: 'part',
      category: 'narrative',
    });
  });

  it('derives references from the domain handlers declarations', () => {
    expect(getStoryEntityVisibilityReferences(OperationLogEntityType.CharacterScene)).toEqual(
      expect.arrayContaining([
        { kind: 'fixed', field: 'characterId', entityType: 'Character' },
        { kind: 'fixed', field: 'sceneId', entityType: 'Scene' },
      ]),
    );
    expect(getStoryEntityVisibilityReferences(OperationLogEntityType.Favorite)).toEqual([
      { kind: 'dynamic', idField: 'entityId', typeField: 'entityType' },
    ]);
    // SceneMusic's links are classification extras — its handler declares none.
    expect(getStoryEntityVisibilityReferences(OperationLogEntityType.SceneMusic)).toEqual(
      expect.arrayContaining([
        { kind: 'fixed', field: 'sceneId', entityType: 'Scene' },
        { kind: 'fixed', field: 'songId', entityType: 'Song' },
      ]),
    );
  });
});

describe('resolveVisibleEntityIds', () => {
  const rows = {
    Character: [{ id: 'c1' }, { id: 'c2' }],
    Scene: [{ id: 's1' }, { id: 's2' }],
    CharacterScene: [
      { id: 'cs1', characterId: 'c1', sceneId: 's1' },
      { id: 'cs2', characterId: 'c1', sceneId: 's2' },
      { id: 'cs3', characterId: 'c2', sceneId: 's1' },
    ],
    ScenePage: [
      { id: 'p1', sceneId: 's1' },
      { id: 'p2', sceneId: 's2' },
    ],
    Favorite: [
      { id: 'f1', userId: 'ana', entityType: 'Scene', entityId: 's2' },
      { id: 'f2', userId: 'bob', entityType: 'Scene', entityId: 's1' },
    ],
    Comment: [
      { id: 'm1', authorUserId: 'bob', entityType: 'Scene', entityId: 's2' },
      { id: 'm2', authorUserId: 'ana', entityType: 'Scene', entityId: 's2' },
    ],
  };

  it('shows a link only between two visible endpoints', () => {
    const visible = resolveVisibleEntityIds({
      capabilities: capabilities({ Scene: ['s1'] }),
      userId: 'ana',
      rowsByType: rows,
    });
    expect([...visible.get('Scene')!]).toEqual(['s1']);
    expect([...visible.get('Character')!].sort()).toEqual(['c1', 'c2']);
    // cs2 touches the hidden scene, cs3 is fine: character and scene both visible there.
    expect([...visible.get('CharacterScene')!].sort()).toEqual(['cs1', 'cs3']);
  });

  it('hides parts of hidden parents through the chain', () => {
    const visible = resolveVisibleEntityIds({
      capabilities: capabilities({ Scene: 'none' }),
      userId: 'ana',
      rowsByType: rows,
    });
    expect(visible.get('Scene')!.size).toBe(0);
    expect(visible.get('ScenePage')!.size).toBe(0);
    expect(visible.get('CharacterScene')!.size).toBe(0);
  });

  it('keeps personal rows with their owner, and own comments on hidden targets', () => {
    const visible = resolveVisibleEntityIds({
      capabilities: capabilities({ Scene: 'none', Favorite: 'own', Comment: 'all' }),
      userId: 'ana',
      rowsByType: rows,
    });
    expect([...visible.get('Favorite')!]).toEqual(['f1']);
    // Bob's comment describes the hidden scene (its snapshot copies the name): gone for Ana.
    // Ana's own comment stays — she wrote it.
    expect([...visible.get('Comment')!]).toEqual(['m2']);
  });

  it('treats absent grants as fully readable', () => {
    const visible = resolveVisibleEntityIds({
      capabilities: capabilities({}),
      userId: 'ana',
      rowsByType: rows,
    });
    expect(visible.get('CharacterScene')!.size).toBe(3);
    expect(visible.get('Comment')!.size).toBe(2);
  });
});
