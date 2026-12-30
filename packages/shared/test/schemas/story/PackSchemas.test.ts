import { describe, expect, it } from 'vitest';
import { AttributeType } from '../../../metadata/AttributeType';
import { summarizePackContent, validatePackContent } from '../../../schemas/story/PackSchemas';

const now = new Date('2026-01-01T00:00:00.000Z');
const row = {
  storyId: '01ARZ3NDEKTSV4RRFFQ69G5F21',
  createdAt: now,
  updatedAt: now,
  version: 1,
  isDeleted: false,
  deletedAt: null,
};
// Character ids are ULIDs; the rest of the row schemas accept opaque strings.
const characterRow = (id: string) => ({
  ...row,
  id,
  storyId: '01ARZ3NDEKTSV4RRFFQ69G5FAY',
  name: 'Aria',
});

const field = {
  ...row,
  id: '01ARZ3NDEKTSV4RRFFQ69G5F28',
  entityType: 'Character' as const,
  name: 'Origin',
  key: 'origin',
  description: null,
  type: AttributeType.SUGGESTION,
  targetEntityType: null,
  isRequired: false,
  defaultValue: null,
  order: 0,
};

const suggestion = {
  ...row,
  id: '01ARZ3NDEKTSV4RRFFQ69G5F29',
  type: 'custom:01ARZ3NDEKTSV4RRFFQ69G5F28',
  value: 'Forest',
};
const stat = {
  ...row,
  id: '01ARZ3NDEKTSV4RRFFQ69G5F30',
  name: 'Courage',
  isPrimary: true,
  order: 0,
};
const tier = {
  ...row,
  id: '01ARZ3NDEKTSV4RRFFQ69G5F31',
  statId: '01ARZ3NDEKTSV4RRFFQ69G5F30',
  label: 'Brave',
  minValue: 10,
};

describe('validatePackContent', () => {
  it('accepts references owned by the same pack', () => {
    expect(
      validatePackContent({
        storySchemaFields: [field],
        suggestions: [suggestion],
        stats: [stat],
        statStrengths: [tier],
      }),
    ).toMatchObject({
      storySchemaFields: [expect.objectContaining({ id: '01ARZ3NDEKTSV4RRFFQ69G5F28' })],
      suggestions: [expect.objectContaining({ type: 'custom:01ARZ3NDEKTSV4RRFFQ69G5F28' })],
      statStrengths: [expect.objectContaining({ statId: '01ARZ3NDEKTSV4RRFFQ69G5F30' })],
    });
  });

  it('rejects a custom suggestion whose field is absent', () => {
    expect(() => validatePackContent({ suggestions: [suggestion] })).toThrow(
      'custom suggestion must refer to a field',
    );
  });

  it('rejects a stat tier whose stat is absent', () => {
    expect(() => validatePackContent({ statStrengths: [tier] })).toThrow(
      'stat tier must refer to a stat',
    );
  });

  it('accepts extras whose joins all resolve inside the pack', () => {
    const chapter = {
      ...row,
      id: '01ARZ3NDEKTSV4RRFFQ69G5F32',
      name: 'Setup',
      index: 1,
      summary: null,
      isFavorite: false,
      extraNotes: null,
    };
    const scene = {
      ...row,
      id: '01ARZ3NDEKTSV4RRFFQ69G5F05',
      chapterId: '01ARZ3NDEKTSV4RRFFQ69G5F32',
      locationId: '01ARZ3NDEKTSV4RRFFQ69G5F20',
      name: 'Arrival',
      index: 0,
      summary: null,
      gap: null,
      gapType: null,
      calendarDateOverride: null,
      duration: null,
      durationType: null,
      isFinish: false,
      isStart: true,
      isFavorite: false,
      extraNotes: null,
    };
    const character = characterRow('01ARZ3NDEKTSV4RRFFQ69G5FB1');
    const location = {
      ...row,
      id: '01ARZ3NDEKTSV4RRFFQ69G5F20',
      name: 'Keep',
      description: null,
      climate: null,
      culture: null,
      politics: null,
      isFavorite: false,
      extraNotes: null,
    };
    const note = {
      ...row,
      id: '01ARZ3NDEKTSV4RRFFQ69G5F33',
      title: 'Hook',
      body: null,
      isFavorite: false,
      extraNotes: null,
    };
    const tag = {
      ...row,
      id: '01ARZ3NDEKTSV4RRFFQ69G5F34',
      name: 'seed',
      color: null,
      isFavorite: false,
      extraNotes: null,
    };

    expect(
      validatePackContent({
        tags: [tag],
        extras: {
          chapters: [chapter],
          scenes: [scene],
          characters: [character],
          locations: [location],
          notes: [note],
          characterScenes: [
            {
              ...row,
              id: '01ARZ3NDEKTSV4RRFFQ69G5F35',
              characterId: character.id,
              sceneId: '01ARZ3NDEKTSV4RRFFQ69G5F05',
            },
          ],
          characterRelations: [
            {
              ...row,
              id: '01ARZ3NDEKTSV4RRFFQ69G5F36',
              character1Id: character.id,
              character2Id: character.id,
              relationType: 'self',
            },
          ],
          locationRelations: [
            {
              ...row,
              id: '01ARZ3NDEKTSV4RRFFQ69G5F37',
              locationAId: '01ARZ3NDEKTSV4RRFFQ69G5F20',
              locationBId: '01ARZ3NDEKTSV4RRFFQ69G5F20',
              relationType: 'contains',
            },
          ],
          noteRelations: [
            {
              ...row,
              id: '01ARZ3NDEKTSV4RRFFQ69G5F38',
              noteId: '01ARZ3NDEKTSV4RRFFQ69G5F33',
              relationId: character.id,
              relationType: 'Character',
            },
          ],
          tagRelations: [
            {
              ...row,
              id: '01ARZ3NDEKTSV4RRFFQ69G5F39',
              tagId: '01ARZ3NDEKTSV4RRFFQ69G5F34',
              relationId: '01ARZ3NDEKTSV4RRFFQ69G5F05',
              relationType: 'Scene',
            },
          ],
        },
      }),
    ).toMatchObject({
      extras: {
        scenes: [expect.objectContaining({ id: '01ARZ3NDEKTSV4RRFFQ69G5F05' })],
        characters: [expect.objectContaining({ id: character.id })],
      },
    });
  });

  it('rejects extras with dangling references', () => {
    const scene = {
      ...row,
      id: '01ARZ3NDEKTSV4RRFFQ69G5F05',
      chapterId: '01ARZ3NDEKTSV4RRFFQ69G5F40',
      locationId: null,
      name: 'Arrival',
      index: 0,
      summary: null,
      gap: null,
      gapType: null,
      calendarDateOverride: null,
      duration: null,
      durationType: null,
      isFinish: false,
      isStart: true,
      isFavorite: false,
      extraNotes: null,
    };

    expect(() => validatePackContent({ extras: { scenes: [scene] } })).toThrow(
      'must belong to a chapter carried by this pack',
    );
    // An unfiled scene is not dangling: it travels as unfiled, exactly as story export
    // carries it.
    expect(() =>
      validatePackContent({ extras: { scenes: [{ ...scene, chapterId: null }] } }),
    ).not.toThrow();
    expect(() =>
      validatePackContent({
        extras: {
          characterRelations: [
            {
              ...row,
              id: '01ARZ3NDEKTSV4RRFFQ69G5F36',
              character1Id: '01ARZ3NDEKTSV4RRFFQ69G5F41',
              character2Id: '01ARZ3NDEKTSV4RRFFQ69G5F42',
              relationType: 'siblings',
            },
          ],
        },
      }),
    ).toThrow('must join characters carried by this pack');
    expect(() =>
      validatePackContent({
        extras: {
          chapters: [
            {
              ...row,
              id: '01ARZ3NDEKTSV4RRFFQ69G5F32',
              name: 'Setup',
              index: 1,
              summary: null,
              isFavorite: false,
              extraNotes: null,
              arcId: '01ARZ3NDEKTSV4RRFFQ69G5F27',
            },
          ],
        },
      }),
    ).toThrow('must not belong to an arc');
  });

  it('rejects joins pointing at element types packs do not carry', () => {
    const note = {
      ...row,
      id: '01ARZ3NDEKTSV4RRFFQ69G5F33',
      title: 'Hook',
      body: null,
      isFavorite: false,
      extraNotes: null,
    };

    expect(() =>
      validatePackContent({
        extras: {
          notes: [note],
          noteRelations: [
            {
              ...row,
              id: '01ARZ3NDEKTSV4RRFFQ69G5F38',
              noteId: '01ARZ3NDEKTSV4RRFFQ69G5F33',
              relationId: '01ARZ3NDEKTSV4RRFFQ69G5F43',
              relationType: 'Choice',
            },
          ],
        },
      }),
    ).toThrow('must join a carried note to a carried element');
  });

  it('migrates a v1 payload and refuses a future one', () => {
    expect(validatePackContent({ formatVersion: 1, tags: [] })).toMatchObject({
      formatVersion: 2,
      extras: expect.objectContaining({ chapters: [], tagRelations: [] }),
    });
    expect(() => validatePackContent({ formatVersion: 999 })).toThrow('newer version of Keres');
  });
});

describe('summarizePackContent', () => {
  it('counts schema and extras collections, tolerating v1 rows without extras', () => {
    const content = validatePackContent({
      tags: [
        {
          ...row,
          id: '01ARZ3NDEKTSV4RRFFQ69G5F34',
          name: 'seed',
          color: null,
          isFavorite: false,
          extraNotes: null,
        },
      ],
      extras: {
        scenes: [
          {
            ...row,
            id: '01ARZ3NDEKTSV4RRFFQ69G5F05',
            chapterId: null,
            locationId: null,
            name: 'Arrival',
            index: 0,
            summary: null,
            gap: null,
            gapType: null,
            calendarDateOverride: null,
            duration: null,
            durationType: null,
            isFinish: false,
            isStart: true,
            isFavorite: false,
            extraNotes: null,
          },
        ],
      },
    });

    expect(summarizePackContent(content)).toMatchObject({
      tagCount: 1,
      sceneCount: 1,
      chapterCount: 0,
    });
    expect(summarizePackContent({ ...content, extras: undefined as never })).toMatchObject({
      sceneCount: 0,
      chapterCount: 0,
    });
  });
});
