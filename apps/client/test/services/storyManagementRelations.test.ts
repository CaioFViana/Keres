/**
 * @jest-environment node
 */
import { AttributeType } from '@keres/shared';
import { eq } from 'drizzle-orm';
import * as schema from '@/src/db/schema';
import { createAttributeValueService } from '@/src/services/storymanagement/entities/AttributeValueService';
import { createCharacterRelationService } from '@/src/services/storymanagement/relations/CharacterRelationService';
import { createGalleryRelationService } from '@/src/services/storymanagement/relations/GalleryRelationService';
import { createLocationRelationService } from '@/src/services/storymanagement/relations/LocationRelationService';
import { createNoteRelationService } from '@/src/services/storymanagement/relations/NoteRelationService';
import { createSeeAlsoRelationService } from '@/src/services/storymanagement/relations/SeeAlsoRelationService';
import { createStorySchemaFieldService } from '@/src/services/storymanagement/entities/StorySchemaFieldService';
import { createStatService } from '@/src/services/storymanagement/choices-stats/StatService';
import { createSuggestionService } from '@/src/services/storymanagement/suggestions/SuggestionService';
import { createTagRelationService } from '@/src/services/storymanagement/relations/TagRelationService';
import { withSilencedConsole } from '@/test/helpers/silenceConsole';
import { createTestDatabase, type TestDatabase } from '@/test/helpers/testDb';

const STORY_ID = 'story-1';
const USER_ID = 'local-user';
const NOW = new Date('2026-08-14T12:00:00.000Z');
const base = { createdAt: NOW, updatedAt: NOW, version: 1, isDeleted: false };

let database: TestDatabase;

async function seedStory() {
  await database.db.insert(schema.stories).values({
    id: STORY_ID,
    userId: USER_ID,
    title: 'A Queda',
    type: 'linear',
    ...base,
  });
}

beforeEach(async () => {
  database = await createTestDatabase();
  await seedStory();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  database.close();
  jest.restoreAllMocks();
});

describe('AttributeValueService', () => {
  it('creates, updates and counts only live non-empty values', async () => {
    const service = createAttributeValueService(database.db);

    await service.saveValuesForEntity(USER_ID, STORY_ID, 'Character', 'char-1', {
      rank: '7',
      empty: '',
    });
    await service.saveValuesForEntity(USER_ID, STORY_ID, 'Character', 'char-1', { rank: '8' });
    await database.db.insert(schema.attributeValues).values({
      id: 'other-rank',
      storyId: STORY_ID,
      entityType: 'Character',
      entityId: 'char-2',
      fieldId: 'rank',
      value: '8',
      ...base,
    });

    expect(await service.getValuesForEntity('char-1')).toEqual([
      expect.objectContaining({ fieldId: 'rank', value: '8', version: 2 }),
    ]);
    expect(await service.getValueUsageCounts('rank')).toEqual([['8', 2]]);
  });

  it('counts each item in a suggestion list, not the JSON blob', async () => {
    const service = createAttributeValueService(database.db);
    await database.db.insert(schema.storySchemaFields).values({
      id: 'traits',
      storyId: STORY_ID,
      entityType: 'Character',
      name: 'Traços',
      key: 'tracos',
      type: AttributeType.SUGGESTION_LIST,
      isRequired: false,
      order: 0,
      ...base,
    });
    await service.saveValuesForEntity(USER_ID, STORY_ID, 'Character', 'char-1', {
      traits: '["a","b"]',
    });
    await service.saveValuesForEntity(USER_ID, STORY_ID, 'Character', 'char-2', {
      traits: '["b"]',
    });

    expect(await service.getValueUsageCounts('traits')).toEqual([
      ['a', 1],
      ['b', 2],
    ]);
  });

  it('writes nothing for an empty field set or an unchanged value', async () => {
    const service = createAttributeValueService(database.db);
    await service.saveValuesForEntity(USER_ID, STORY_ID, 'Character', 'char-1', {});

    await service.saveValuesForEntity(USER_ID, STORY_ID, 'Character', 'char-1', { rank: '7' });
    await service.saveValuesForEntity(USER_ID, STORY_ID, 'Character', 'char-1', { rank: '7' });

    // One create, no update: resubmitting the same value must not churn the log.
    const logged = await database.db.query.operationLogs.findMany();
    expect(logged.map((operation) => operation.operationType)).toEqual(['create']);
  });

  it('does not create a row or an operation for a wholly empty submission', async () => {
    const service = createAttributeValueService(database.db);

    await service.saveValuesForEntity(USER_ID, STORY_ID, 'Character', 'char-1', { rank: null });

    expect(await service.getValuesForEntity('char-1')).toEqual([]);
    expect(await database.db.select().from(schema.operationLogs).all()).toEqual([]);
  });
});

describe('SuggestionService', () => {
  it('merges stored and live native values, then keeps a unique normalized stored suggestion', async () => {
    const service = createSuggestionService(database.db);
    await database.db.insert(schema.characters).values({
      id: 'char-1',
      storyId: STORY_ID,
      name: 'Ada',
      gender: 'Feminino',
      ...base,
    });

    const created = await service.createSuggestion(
      USER_ID,
      'character_gender',
      '  Neutro  ',
      STORY_ID,
    );

    expect(await service.getSuggestions('character_gender', STORY_ID)).toEqual([
      ['Feminino', 1],
      ['Neutro', 0],
    ]);
    expect(await service.getSuggestionUsageCounts('character_gender', STORY_ID)).toEqual([
      ['Feminino', 1],
    ]);
    await expect(
      service.createSuggestion(USER_ID, 'character_gender', 'Neutro', STORY_ID),
    ).rejects.toThrow('already exists');

    await service.updateSuggestion(USER_ID, created.id, 'Outro');
    await service.deleteSuggestion(USER_ID, created.id);
    expect(await service.getStoredSuggestions('character_gender', STORY_ID)).toEqual([]);
  });

  it('uses attribute values as dynamic suggestions for custom fields', async () => {
    const service = createSuggestionService(database.db);
    await database.db.insert(schema.attributeValues).values([
      {
        id: 'value-1',
        storyId: STORY_ID,
        entityType: 'Character',
        entityId: 'char-1',
        fieldId: 'origin',
        value: 'Lua',
        ...base,
      },
      {
        id: 'value-2',
        storyId: STORY_ID,
        entityType: 'Character',
        entityId: 'char-2',
        fieldId: 'origin',
        value: 'Lua',
        ...base,
      },
    ]);

    expect(await service.getSuggestions('custom:origin', STORY_ID)).toEqual([['Lua', 2]]);
    expect(await service.getSuggestionUsageCounts('custom:origin', STORY_ID)).toEqual([['Lua', 2]]);
  });

  it('finds exact entity usages and can merge a saved value into another value', async () => {
    const service = createSuggestionService(database.db);
    await database.db.insert(schema.characters).values({
      id: 'char-1',
      storyId: STORY_ID,
      name: 'Ada',
      gender: 'B',
      ...base,
    });
    await service.createSuggestion(USER_ID, 'character_gender', 'A', STORY_ID);
    await service.createSuggestion(USER_ID, 'character_gender', 'B', STORY_ID);

    expect(await service.getSuggestionUsages('character_gender', STORY_ID, 'B')).toEqual([
      expect.objectContaining({ entityType: 'Character', id: 'char-1', title: 'Ada' }),
    ]);
    await expect(
      service.renameSuggestionValue(USER_ID, STORY_ID, 'character_gender', 'B', 'A', false),
    ).rejects.toThrow('requires merging');

    await expect(
      service.renameSuggestionValue(USER_ID, STORY_ID, 'character_gender', 'B', 'A', true),
    ).resolves.toEqual({ updatedUsages: 1, merged: true });
    expect(
      (
        await database.db.query.characters.findFirst({
          where: (row, { eq }) => eq(row.id, 'char-1'),
        })
      )?.gender,
    ).toBe('A');
    expect(
      (await service.getStoredSuggestions('character_gender', STORY_ID)).map((row) => row.value),
    ).toEqual(['A']);
  });

  it('names both characters in a relation-type usage', async () => {
    const service = createSuggestionService(database.db);
    await database.db.insert(schema.characters).values([
      { id: 'ada', storyId: STORY_ID, name: 'Ada', ...base },
      { id: 'grace', storyId: STORY_ID, name: 'Grace', ...base },
    ]);
    await database.db.insert(schema.characterRelations).values({
      id: 'ada-grace',
      storyId: STORY_ID,
      character1Id: 'ada',
      character2Id: 'grace',
      relationType: 'mentor',
      ...base,
    });

    // A relation has no title of its own: the usage names both endpoints instead.
    expect(await service.getSuggestionUsages('characterRelation_type', STORY_ID, 'mentor')).toEqual(
      [
        expect.objectContaining({
          entityType: 'CharacterRelation',
          id: 'ada-grace',
          title: 'Ada ↔ Grace',
          characterIds: ['ada', 'grace'],
          characterNames: ['Ada', 'Grace'],
        }),
      ],
    );
  });

  it('renames native usages through the services that own each entity', async () => {
    const service = createSuggestionService(database.db);
    await database.db.insert(schema.characters).values([
      { id: 'char-1', storyId: STORY_ID, name: 'Ada', ...base },
      { id: 'char-2', storyId: STORY_ID, name: 'Bia', ...base },
    ]);
    await database.db.insert(schema.items).values({
      id: 'item-1',
      storyId: STORY_ID,
      name: 'Chave',
      category: 'Ferramenta',
      initialState: 'Guardada',
      ...base,
    });
    await database.db.insert(schema.scenes).values({
      id: 'scene-1',
      storyId: STORY_ID,
      chapterId: null,
      locationId: null,
      name: 'Entrada',
      index: 1,
      isStart: true,
      isFinish: false,
      ...base,
    });
    await database.db.insert(schema.itemJourneys).values({
      id: 'journey-1',
      storyId: STORY_ID,
      itemId: 'item-1',
      sceneId: 'scene-1',
      newCharacterOwnerId: null,
      newState: 'Aberta',
      ...base,
    });
    await database.db.insert(schema.characterRelations).values({
      id: 'relation-1',
      storyId: STORY_ID,
      character1Id: 'char-1',
      character2Id: 'char-2',
      relationType: 'Aliada',
      ...base,
    });

    await expect(
      service.renameSuggestionValue(
        USER_ID,
        STORY_ID,
        'item_category',
        'Ferramenta',
        'Artefato',
        true,
      ),
    ).resolves.toEqual({ updatedUsages: 1, merged: false });
    await service.renameSuggestionValue(
      USER_ID,
      STORY_ID,
      'characterRelation_type',
      'Aliada',
      'Rival',
      true,
    );
    await service.renameSuggestionValue(USER_ID, STORY_ID, 'item_state', 'Aberta', 'Fechada', true);

    expect(
      (await database.db.query.items.findFirst({ where: (row, { eq }) => eq(row.id, 'item-1') }))
        ?.category,
    ).toBe('Artefato');
    expect(
      (
        await database.db.query.characterRelations.findFirst({
          where: (row, { eq }) => eq(row.id, 'relation-1'),
        })
      )?.relationType,
    ).toBe('Rival');
    expect(
      (
        await database.db.query.itemJourneys.findFirst({
          where: (row, { eq }) => eq(row.id, 'journey-1'),
        })
      )?.newState,
    ).toBe('Fechada');

    const updates = await database.db
      .select({
        entityType: schema.operationLogs.entityType,
        entityId: schema.operationLogs.entityId,
      })
      .from(schema.operationLogs)
      .where(eq(schema.operationLogs.operationType, 'update'))
      .all();
    expect(updates).toEqual(
      expect.arrayContaining([
        { entityType: 'Item', entityId: 'item-1' },
        { entityType: 'CharacterRelation', entityId: 'relation-1' },
        { entityType: 'ItemJourney', entityId: 'journey-1' },
      ]),
    );
  });

  it('renames an individual entry inside a custom suggestion list', async () => {
    const service = createSuggestionService(database.db);
    await database.db.insert(schema.characters).values({
      id: 'char-1',
      storyId: STORY_ID,
      name: 'Ada',
      ...base,
    });
    await database.db.insert(schema.storySchemaFields).values({
      id: 'traits',
      storyId: STORY_ID,
      entityType: 'Character',
      name: 'Traits',
      key: 'traits',
      type: AttributeType.SUGGESTION_LIST,
      isRequired: false,
      order: 0,
      ...base,
    });
    await database.db.insert(schema.attributeValues).values({
      id: 'traits-1',
      storyId: STORY_ID,
      entityType: 'Character',
      entityId: 'char-1',
      fieldId: 'traits',
      value: '["old","other"]',
      ...base,
    });

    await service.renameSuggestionValue(USER_ID, STORY_ID, 'custom:traits', 'old', 'new', true);

    expect(
      (
        await database.db.query.attributeValues.findFirst({
          where: (row, { eq }) => eq(row.id, 'traits-1'),
        })
      )?.value,
    ).toBe('["new","other"]');
  });
});

describe('StorySchemaFieldService', () => {
  it('orders live fields, rejects duplicate keys, and cascades a soft delete to their values', async () => {
    const service = createStorySchemaFieldService(database.db);
    const later = await service.createField(USER_ID, {
      storyId: STORY_ID,
      entityType: 'Character',
      name: 'Rank',
      key: 'rank',
      description: null,
      type: AttributeType.NUMBER,
      targetEntityType: null,
      isRequired: false,
      defaultValue: null,
      order: 2,
    });
    const first = await service.createField(USER_ID, {
      storyId: STORY_ID,
      entityType: 'Character',
      name: 'Origin',
      key: 'origin',
      description: null,
      type: AttributeType.TEXT,
      targetEntityType: null,
      isRequired: false,
      defaultValue: null,
      // The place it takes among the fields already there: the front.
      order: 0,
    });
    await database.db.insert(schema.attributeValues).values({
      id: 'rank-value',
      storyId: STORY_ID,
      entityType: 'Character',
      entityId: 'char-1',
      fieldId: later.id,
      value: '7',
      ...base,
    });

    expect(
      (await service.getFieldsByStoryAndEntityType(STORY_ID, 'Character')).map((f) => f.id),
    ).toEqual([first.id, later.id]);
    await expect(
      service.createField(USER_ID, {
        storyId: STORY_ID,
        entityType: 'Character',
        name: 'Outro rank',
        key: 'rank',
        description: null,
        type: AttributeType.TEXT,
        targetEntityType: null,
        isRequired: false,
        defaultValue: null,
        order: 3,
      }),
    ).rejects.toThrow('already exists');

    await service.deleteField(USER_ID, later.id);
    expect(await service.getById(later.id)).toBeUndefined();
    expect(
      (
        await database.db.query.attributeValues.findFirst({
          where: (values, { eq }) => eq(values.id, 'rank-value'),
        })
      )?.isDeleted,
    ).toBe(true);
  });

  it('reorders only fields of the selected entity type, editing only the one that moved', async () => {
    const service = createStorySchemaFieldService(database.db);
    const first = await service.createField(USER_ID, {
      storyId: STORY_ID,
      entityType: 'Character',
      name: 'First',
      key: 'first',
      description: null,
      type: AttributeType.TEXT,
      targetEntityType: null,
      isRequired: false,
      defaultValue: null,
      order: 0,
    });
    const second = await service.createField(USER_ID, {
      storyId: STORY_ID,
      entityType: 'Character',
      name: 'Second',
      key: 'second',
      description: null,
      type: AttributeType.TEXT,
      targetEntityType: null,
      isRequired: false,
      defaultValue: null,
      order: 1,
    });
    const locationField = await service.createField(USER_ID, {
      storyId: STORY_ID,
      entityType: 'Location',
      name: 'Region',
      key: 'region',
      description: null,
      type: AttributeType.TEXT,
      targetEntityType: null,
      isRequired: false,
      defaultValue: null,
      order: 0,
    });

    const third = await service.createField(USER_ID, {
      storyId: STORY_ID,
      entityType: 'Character',
      name: 'Third',
      key: 'third',
      description: null,
      type: AttributeType.TEXT,
      targetEntityType: null,
      isRequired: false,
      defaultValue: null,
      order: 2,
    });

    await service.reorderFields(USER_ID, STORY_ID, 'Character', [
      { id: second.id, order: 0 },
      { id: first.id, order: 1 },
      { id: third.id, order: 2 },
    ]);

    expect(
      (await service.getFieldsByStoryAndEntityType(STORY_ID, 'Character')).map(({ id, order }) => ({
        id,
        order,
      })),
    ).toEqual([
      { id: second.id, order: 0 },
      { id: first.id, order: 1 },
      { id: third.id, order: 2 },
    ]);
    expect((await service.getById(locationField.id))?.order).toBe(0);
    // Only the field that moved is edited: its rank, one version up.
    expect(
      (await service.getFieldsByStoryAndEntityType(STORY_ID, 'Character')).map(
        ({ version }) => version,
      ),
    ).toEqual([2, 1, 1]);

    const operations = await database.db.select().from(schema.operationLogs).all();
    const moves = operations.filter((operation) => operation.operationType === 'update');
    expect(moves.map((operation) => [operation.entityType, operation.entityId])).toEqual([
      ['StorySchemaField', second.id],
    ]);
    expect(Object.keys(JSON.parse(moves[0]!.payload)).sort()).toEqual(['rank', 'version']);
  });
});

describe('StatService', () => {
  it('reorders stats by editing only the one that moved', async () => {
    const service = createStatService(database.db);
    const courage = await service.createStat(USER_ID, {
      storyId: STORY_ID,
      name: 'Courage',
      order: 0,
    });
    const wisdom = await service.createStat(USER_ID, {
      storyId: STORY_ID,
      name: 'Wisdom',
      order: 1,
    });
    const strength = await service.createStat(USER_ID, {
      storyId: STORY_ID,
      name: 'Strength',
      order: 2,
    });

    await service.reorderStats(USER_ID, STORY_ID, [
      { id: wisdom.id, order: 0 },
      { id: courage.id, order: 1 },
      { id: strength.id, order: 2 },
    ]);

    const stats = await service.getStatsByStoryId(STORY_ID);
    expect(stats.map(({ id, order }) => ({ id, order }))).toEqual([
      { id: wisdom.id, order: 0 },
      { id: courage.id, order: 1 },
      { id: strength.id, order: 2 },
    ]);
    // Only the stat that moved is edited: its rank, one version up.
    expect(stats.map(({ version }) => version)).toEqual([2, 1, 1]);
    const operations = await database.db.select().from(schema.operationLogs).all();
    const moves = operations.filter((operation) => operation.operationType === 'update');
    expect(moves.map((operation) => [operation.entityType, operation.entityId])).toEqual([
      ['Stat', wisdom.id],
    ]);
  });
});

describe('SeeAlsoRelationService', () => {
  it('canonicalizes duplicate links and reconciles targets by adding and removing only the delta', async () => {
    const service = createSeeAlsoRelationService(database.db);
    const ada = { entityType: 'Character' as const, entityId: 'ada' };
    const atlas = { entityType: 'Location' as const, entityId: 'atlas' };
    const sword = { entityType: 'Item' as const, entityId: 'sword' };

    const relation = await service.addSeeAlsoLink(USER_ID, STORY_ID, atlas, ada);
    const duplicate = await service.addSeeAlsoLink(USER_ID, STORY_ID, ada, atlas);
    expect(duplicate.id).toBe(relation.id);

    await service.setSeeAlsoTargets(USER_ID, STORY_ID, 'Character', 'ada', [sword]);
    expect(await service.getRelationsForEntity(STORY_ID, 'Character', 'ada')).toEqual([
      expect.objectContaining({ entityAId: 'ada', entityBId: 'sword', isDeleted: false }),
    ]);
    await expect(service.addSeeAlsoLink(USER_ID, STORY_ID, ada, ada)).rejects.toThrow('cannot be');
  });

  it('reports a missing or removed link on removal instead of throwing', async () => {
    const service = createSeeAlsoRelationService(database.db);
    const ada = { entityType: 'Character' as const, entityId: 'ada' };
    const atlas = { entityType: 'Location' as const, entityId: 'atlas' };
    const relation = await service.addSeeAlsoLink(USER_ID, STORY_ID, ada, atlas);

    expect(await service.removeSeeAlsoLink(USER_ID, relation.id)).toBe(true);
    expect(await service.removeSeeAlsoLink(USER_ID, relation.id)).toBe(false);
    expect(await service.removeSeeAlsoLink(USER_ID, 'missing')).toBe(false);
  });
});

describe('GalleryRelationService', () => {
  it('creates a link once, soft-deletes it, then revives the same relation on relink', async () => {
    const service = createGalleryRelationService(database.db);
    const owner = { ownerType: 'Character' as const, ownerId: 'char-1' };

    await service.linkGalleryToOwner(USER_ID, STORY_ID, 'gallery-1', owner);
    await service.linkGalleryToOwner(USER_ID, STORY_ID, 'gallery-1', owner);
    const [created] = await service.getRelationsForOwner(STORY_ID, owner.ownerId, owner.ownerType);

    expect(created).toBeDefined();
    await service.unlinkGalleryFromOwner(USER_ID, STORY_ID, 'gallery-1', owner);
    expect(await service.getRelationsForOwner(STORY_ID, owner.ownerId, owner.ownerType)).toEqual(
      [],
    );

    await service.linkGalleryToOwner(USER_ID, STORY_ID, 'gallery-1', owner);
    const [revived] = await service.getRelationsForOwner(STORY_ID, owner.ownerId, owner.ownerType);
    expect(revived).toMatchObject({ id: created.id, version: 3, isDeleted: false });
  });
});

describe('TagRelationService', () => {
  it('reconciles tags for an entity and revives a removed relation instead of duplicating it', async () => {
    const service = createTagRelationService(database.db);
    await database.db.insert(schema.tags).values([
      { id: 'tag-a', storyId: STORY_ID, name: 'A', ...base },
      { id: 'tag-b', storyId: STORY_ID, name: 'B', ...base },
    ]);

    await service.updateTagsForEntity(USER_ID, STORY_ID, 'char-1', 'Character', ['tag-a', 'tag-b']);
    await service.updateTagsForEntity(USER_ID, STORY_ID, 'char-1', 'Character', ['tag-b']);
    await service.addTagToEntity(USER_ID, STORY_ID, 'char-1', 'Character', 'tag-a');

    expect(
      (await service.getTagsForEntity(STORY_ID, 'char-1', 'Character')).map((tag) => tag.id).sort(),
    ).toEqual(['tag-a', 'tag-b']);
    expect(await database.db.select().from(schema.tagRelations).all()).toHaveLength(2);
  });

  it('lists the live relations of a tag and stays quiet on duplicate or missing operations', async () => {
    await withSilencedConsole(['warn'], async () => {
      const service = createTagRelationService(database.db);
      await database.db
        .insert(schema.tags)
        .values({ id: 'tag-a', storyId: STORY_ID, name: 'A', ...base });

      await service.addTagToEntity(USER_ID, STORY_ID, 'char-1', 'Character', 'tag-a');
      // A second add of the same live link is a no-op, not a duplicate row or operation.
      await service.addTagToEntity(USER_ID, STORY_ID, 'char-1', 'Character', 'tag-a');
      expect(await database.db.select().from(schema.tagRelations).all()).toHaveLength(1);

      expect(
        (await service.getRelationsForTag(STORY_ID, 'tag-a')).map((row) => row.relationId),
      ).toEqual(['char-1']);

      // Removing a link that was never there warns instead of logging a phantom operation.
      await service.removeTagFromEntity(USER_ID, STORY_ID, 'char-2', 'Character', 'tag-a');
      expect(await database.db.query.operationLogs.findMany()).toHaveLength(1);

      await service.removeTagFromEntity(USER_ID, STORY_ID, 'char-1', 'Character', 'tag-a');
      expect(await service.getRelationsForTag(STORY_ID, 'tag-a')).toEqual([]);
    });
  });

  it('reads the tags of many entities at once, grouped per entity, ignoring deleted links', async () => {
    const service = createTagRelationService(database.db);
    await database.db.insert(schema.tags).values([
      { id: 'tag-a', storyId: STORY_ID, name: 'A', ...base },
      { id: 'tag-b', storyId: STORY_ID, name: 'B', ...base },
    ]);
    await service.updateTagsForEntity(USER_ID, STORY_ID, 'char-1', 'Character', ['tag-a', 'tag-b']);
    await service.updateTagsForEntity(USER_ID, STORY_ID, 'char-2', 'Character', ['tag-b']);
    // A tombstoned link must not surface.
    await database.db.insert(schema.tagRelations).values({
      id: 'link-deleted',
      storyId: STORY_ID,
      relationId: 'char-2',
      relationType: 'Character',
      tagId: 'tag-a',
      ...base,
      isDeleted: true,
      deletedAt: NOW,
    });

    const byEntity = await service.getTagsForEntities(
      STORY_ID,
      ['char-1', 'char-2', 'char-3'],
      'Character',
    );

    expect([...byEntity.keys()].sort()).toEqual(['char-1', 'char-2', 'char-3']);
    expect((byEntity.get('char-1') ?? []).map((tag) => tag.id).sort()).toEqual(['tag-a', 'tag-b']);
    expect((byEntity.get('char-2') ?? []).map((tag) => tag.id)).toEqual(['tag-b']);
    expect(byEntity.get('char-3')).toEqual([]);
    expect(await service.getTagsForEntities(STORY_ID, [], 'Character')).toEqual(new Map());
  });
});

describe('NoteRelationService', () => {
  it('prevents duplicate pairs, tracks a meaningful update, and soft-deletes the relation', async () => {
    const service = createNoteRelationService(database.db);
    const relation = await service.saveNoteRelation(USER_ID, {
      storyId: STORY_ID,
      noteId: 'note-1',
      relationId: 'char-1',
      relationType: 'Character',
    });

    await expect(
      service.saveNoteRelation(USER_ID, {
        storyId: STORY_ID,
        noteId: 'note-1',
        relationId: 'char-1',
        relationType: 'Character',
      }),
    ).rejects.toThrow('already exists');

    const updated = await service.saveNoteRelation(USER_ID, { ...relation, relationId: 'char-2' });
    expect(updated).toMatchObject({ relationId: 'char-2', version: 2 });
    expect(await service.deleteNoteRelation(USER_ID, relation.id)).toBe(true);
    expect(await service.getRelationsForNote(STORY_ID, 'note-1')).toEqual([]);
  });
});

describe('LocationRelationService', () => {
  it('maintains the hierarchy, prevents cycles, and treats connections as undirected', async () => {
    const service = createLocationRelationService(database.db);
    await service.setParent(USER_ID, STORY_ID, 'district', 'city');
    await service.setParent(USER_ID, STORY_ID, 'street', 'district');

    expect(await service.getAncestorIds(STORY_ID, 'street')).toEqual(new Set(['district', 'city']));
    expect(await service.getDescendantIds(STORY_ID, 'city')).toEqual(
      new Set(['district', 'street']),
    );
    await expect(service.setParent(USER_ID, STORY_ID, 'city', 'street')).rejects.toThrow(
      'create a cycle',
    );

    const connection = await service.addConnection(USER_ID, STORY_ID, 'city', 'harbor');
    await expect(service.addConnection(USER_ID, STORY_ID, 'harbor', 'city')).rejects.toThrow(
      'already exists',
    );
    expect(await service.removeRelation(USER_ID, connection.id)).toBe(true);
  });
});

describe('CharacterRelationService', () => {
  it('returns a character relation regardless of which endpoint was requested', async () => {
    await database.db.insert(schema.characterRelations).values([
      {
        id: 'ada-grace',
        storyId: STORY_ID,
        character1Id: 'ada',
        character2Id: 'grace',
        relationType: 'ally',
        ...base,
      },
      {
        id: 'deleted-relation',
        storyId: STORY_ID,
        character1Id: 'ada',
        character2Id: 'lin',
        relationType: 'enemy',
        ...base,
        isDeleted: true,
      },
    ]);

    const service = createCharacterRelationService(database.db);
    expect((await service.getRelationsForCharacter(STORY_ID, 'ada')).map(({ id }) => id)).toEqual([
      'ada-grace',
    ]);
    expect((await service.getRelationsForCharacter(STORY_ID, 'grace')).map(({ id }) => id)).toEqual(
      ['ada-grace'],
    );
    expect(await service.getRelationsForCharacter('', 'ada')).toEqual([]);
  });
});
