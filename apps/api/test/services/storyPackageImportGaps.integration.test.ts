import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { CURRENT_STORY_FORMAT_VERSION } from '@keres/shared';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import {
  attributeValues,
  boards,
  chapterAnchors,
  chapters,
  characterRelations,
  characterScenes,
  characters,
  choiceCheckGroups,
  choiceChecks,
  choices,
  comments,
  effects,
  favorites,
  galleries,
  galleryRelations,
  itemJourneys,
  items,
  locationMaps,
  locationRelations,
  locations,
  modes,
  noteRelations,
  notes,
  plots,
  plotScenes,
  routes,
  routeSteps,
  scenes,
  sceneMusic,
  scenePages,
  seeAlsoRelations,
  sketches,
  songs,
  stats,
  statRelations,
  statStrengths,
  stories,
  storyArcs,
  storyCalendars,
  storySchemaFields,
  suggestions,
  tags,
  tagRelations,
  tiers,
  users,
} from '@/db/schema';
import { insertPortableCollection } from '@/services/story-packages/DatabaseStoryPackageCollectionRepository';
import { StoryExportImportService } from '@/services/stories/StoryExportImportService';
import { AppError } from '@/utils/errors';
import { newId } from '@test/helpers/app';
import { truncateAll } from '@test/helpers/database';

const OLD = new Date('2020-01-01T00:00:00.000Z');

let service: StoryExportImportService;
let importerId: string;
let storyId: string;

const base = (overrides: Record<string, unknown> = {}) => ({
  id: newId(),
  storyId,
  createdAt: OLD,
  updatedAt: OLD,
  version: 1,
  isDeleted: false,
  deletedAt: null,
  ...overrides,
});

const chapter = (overrides: Record<string, unknown> = {}) =>
  base({
    name: 'Capitulo 1',
    index: 1,
    summary: null,
    isFavorite: false,
    extraNotes: null,
    ...overrides,
  });

const location = (overrides: Record<string, unknown> = {}) =>
  base({
    name: 'Avalon',
    description: null,
    climate: null,
    culture: null,
    politics: null,
    isFavorite: false,
    extraNotes: null,
    ...overrides,
  });

const scene = (
  chapterId: string,
  locationId: string | null,
  overrides: Record<string, unknown> = {},
) =>
  base({
    chapterId,
    locationId,
    name: 'Abertura',
    index: 1,
    summary: null,
    gap: null,
    gapType: null,
    duration: null,
    durationType: null,
    isStart: false,
    isFinish: false,
    isFavorite: false,
    extraNotes: null,
    ...overrides,
  });

const character = (overrides: Record<string, unknown> = {}) =>
  base({ name: 'Keres', isFavorite: false, ...overrides });

/** Collections every package has to carry, even when empty. */
const buildExport = (overrides: Record<string, unknown> = {}) => ({
  story: {
    id: storyId,
    userId: importerId,
    title: 'A Queda',
    type: 'linear',
    isFavorite: true,
    favoriteBehavior: 'individual',
    normalizeSceneTiming: false,
    allowReaderComments: false,
    createdAt: OLD,
    updatedAt: OLD,
    version: 42,
    isDeleted: false,
    deletedAt: null,
  },
  chapters: [],
  scenes: [],
  choices: [],
  characters: [],
  locations: [],
  worldRules: [],
  notes: [],
  noteRelations: [],
  tags: [],
  tagRelations: [],
  suggestions: [],
  characterRelations: [],
  characterScenes: [],
  galleryItems: [],
  itemJourneys: [],
  serverLastOperationVersion: 0,
  formatVersion: CURRENT_STORY_FORMAT_VERSION,
  ...overrides,
});

const storyCount = async () => (await db.select({ id: stories.id }).from(stories)).length;

beforeEach(async () => {
  await truncateAll();
  service = new StoryExportImportService();
  importerId = newId();
  storyId = newId();
  await db
    .insert(users)
    .values({ id: importerId, username: 'ana', tag: 'ana', password: 'x' } as never);
});

describe('import refuses references no collection contains', () => {
  it.each([
    [
      'effect entity',
      () => ({
        effects: [
          base({
            entityType: 'Choice',
            entityId: newId(),
            effectType: 'itemGrant',
            itemId: null,
            triggerName: null,
          }),
        ],
      }),
      /\(Choice\) not found in ID map for effect/,
    ],
    [
      'tag relation endpoint',
      () => {
        const tagId = newId();
        return {
          tags: [
            base({ id: tagId, name: 'Viloes', color: null, isFavorite: false, extraNotes: null }),
          ],
          tagRelations: [base({ tagId, relationId: newId(), relationType: 'Character' })],
        };
      },
      /not found in ID map for tag relation/,
    ],
    [
      'gallery relation owner',
      () => {
        const galleryId = newId();
        return {
          galleryItems: [
            base({
              id: galleryId,
              mediaType: 'image',
              mimeType: 'image/png',
              fileName: 'nyx.png',
              hash: 'a'.repeat(32),
              sizeBytes: 1,
              title: null,
              isFavorite: false,
              extraNotes: null,
            }),
          ],
          galleryRelations: [base({ galleryId, ownerId: newId(), ownerType: 'Character' })],
        };
      },
      /not found in ID map for gallery relation/,
    ],
    [
      'attribute value entity',
      () => {
        const fieldId = newId();
        return {
          storySchemaFields: [
            base({
              id: fieldId,
              entityType: 'Character',
              name: 'Origem',
              key: 'origem',
              description: null,
              type: 'text',
              isRequired: false,
              defaultValue: null,
              order: 0,
            }),
          ],
          attributeValues: [
            base({ entityType: 'Character', entityId: newId(), fieldId, value: 'Atenas' }),
          ],
        };
      },
      /not found in ID map for attribute value/,
    ],
    [
      'note relation endpoint',
      () => {
        const noteId = newId();
        return {
          notes: [
            base({
              id: noteId,
              title: 'Profecia',
              body: null,
              isFavorite: false,
              extraNotes: null,
            }),
          ],
          noteRelations: [base({ noteId, relationId: newId(), relationType: 'Character' })],
        };
      },
      /not found in ID map for note relation/,
    ],
    [
      'commented entity',
      () => ({
        comments: [
          base({
            entityType: 'Character',
            entityId: newId(),
            fieldId: null,
            fieldKey: 'name',
            contentSnapshot: 'Keres',
            excerptText: null,
            authorUserId: importerId,
            commentText: 'Olha',
            criticality: 2,
          }),
        ],
      }),
      /references an entity absent from the export/,
    ],
    [
      'favorited entity',
      () => ({
        favorites: [base({ entityType: 'Character', entityId: newId(), userId: importerId })],
      }),
      /not found for favorite/,
    ],
  ])('a dangling %s aborts the import and leaves nothing behind', async (_what, build, message) => {
    await expect(service.importStory(importerId, buildExport(build()))).rejects.toThrow(message);
    expect(await storyCount()).toBe(0);
  });
});

describe('import carries nullable and soft-deleted rows faithfully', () => {
  it('imports a scene with no location', async () => {
    const chapterId = newId();
    const importedId = await service.importStory(
      importerId,
      buildExport({
        chapters: [chapter({ id: chapterId })],
        locations: [location()],
        scenes: [scene(chapterId, null)],
      }),
    );

    const rows = await db.query.scenes.findMany({ where: eq(scenes.storyId, importedId) });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ locationId: null, isDeleted: false });
  });

  it('imports a deleted story arc with its deletion timestamp', async () => {
    const chapterId = newId();
    const locationId = newId();
    const importedId = await service.importStory(
      importerId,
      buildExport({
        storyArcs: [
          base({
            title: 'Ato I',
            description: null,
            sortOrder: 0,
            color: null,
            icon: null,
            themeOverride: null,
            isDefault: false,
            isDeleted: true,
            deletedAt: OLD,
          }),
        ],
        chapters: [chapter({ id: chapterId })],
        locations: [location({ id: locationId })],
        scenes: [scene(chapterId, locationId)],
      }),
    );

    const arcs = await db.query.storyArcs.findMany();
    expect(arcs).toHaveLength(1);
    // The arc block resurrects the row (like chapters) but still maps the timestamp (like
    // anchors): a live row carrying a stale deletedAt. Real exports never contain deleted
    // arcs - they are pruned at export - so this only shows on hand-built packages.
    expect(arcs[0]).toMatchObject({ storyId: importedId, isDeleted: false, deletedAt: OLD });
  });

  it('normalizes duplicate start and finish flags on a linear import', async () => {
    const chapterId = newId();
    const locationId = newId();
    const importedId = await service.importStory(
      importerId,
      buildExport({
        chapters: [chapter({ id: chapterId })],
        locations: [location({ id: locationId })],
        scenes: [
          scene(chapterId, locationId, { name: 'Um', index: 1, isStart: true }),
          scene(chapterId, locationId, { name: 'Dois', index: 2, isStart: true }),
          scene(chapterId, locationId, { name: 'Tres', index: 3, isFinish: true }),
          scene(chapterId, locationId, { name: 'Quatro', index: 4, isFinish: true }),
        ],
      }),
    );

    const rows = await db.query.scenes.findMany({ where: eq(scenes.storyId, importedId) });
    expect(rows.filter((row) => row.isStart)).toHaveLength(1);
    expect(rows.filter((row) => row.isFinish)).toHaveLength(1);
  });

  it('imports a comment on a custom attribute with its field remapped', async () => {
    const characterId = newId();
    const fieldId = newId();
    const importedId = await service.importStory(
      importerId,
      buildExport({
        characters: [character({ id: characterId })],
        storySchemaFields: [
          base({
            id: fieldId,
            entityType: 'Character',
            name: 'Origem',
            key: 'origem',
            description: null,
            type: 'text',
            isRequired: false,
            defaultValue: null,
            order: 0,
          }),
        ],
        comments: [
          base({
            entityType: 'Character',
            entityId: characterId,
            fieldId,
            fieldKey: 'origem',
            contentSnapshot: 'Atenas',
            excerptText: null,
            authorUserId: importerId,
            commentText: 'Olha',
            criticality: 2,
          }),
        ],
      }),
    );

    const fields = await db.query.storySchemaFields.findMany();
    expect(fields).toHaveLength(1);
    const comments = await db.query.comments.findMany();
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({ storyId: importedId, fieldId: fields[0].id });
    expect(comments[0].fieldId).not.toBe(fieldId);
  });

  it('remaps a custom suggestion type to the imported field', async () => {
    const fieldId = newId();
    const plainType = 'origin';
    await service.importStory(
      importerId,
      buildExport({
        storySchemaFields: [
          base({
            id: fieldId,
            entityType: 'Character',
            name: 'Origem',
            key: 'origem',
            description: null,
            type: 'text',
            isRequired: false,
            defaultValue: null,
            order: 0,
          }),
        ],
        suggestions: [
          base({ type: `custom:${fieldId}`, value: 'Atenas' }),
          base({ type: plainType, value: 'Plain' }),
        ],
      }),
    );

    const fields = await db.query.storySchemaFields.findMany();
    expect(fields).toHaveLength(1);
    const suggestions = await db.query.suggestions.findMany();
    expect(suggestions).toHaveLength(2);
    const custom = suggestions.find((row) => row.value === 'Atenas')!;
    expect(custom.type).toBe(`custom:${fields[0].id}`);
    expect(custom.type).not.toBe(`custom:${fieldId}`);
    expect(suggestions.find((row) => row.value === 'Plain')?.type).toBe(plainType);
  });

  it('keeps pins at ghosts and deletion timestamps on boards and maps', async () => {
    const ghost = newId();
    const boardNode = {
      id: 'AAAAAAAA',
      kind: 'entity',
      x: 1,
      y: 2,
      entityType: 'Character',
      entityId: ghost,
      labelAtPin: 'Sumida',
    };
    const importedId = await service.importStory(
      importerId,
      buildExport({
        storyBoards: [
          base({ name: 'Pins', description: null, content: { nodes: [boardNode], edges: [] } }),
          base({
            name: 'Apagado',
            description: null,
            content: { nodes: [], edges: [] },
            isDeleted: true,
            deletedAt: OLD,
          }),
        ],
        storyLocationMaps: [
          base({
            name: 'Continente',
            description: null,
            content: {
              images: [{ id: 'AAAAAAAA', galleryId: ghost, x: 0, y: 0, width: 10, height: 10 }],
              nodes: [
                {
                  id: 'BBBBBBBB',
                  locationId: ghost,
                  x: 1,
                  y: 2,
                  icon: 'pin',
                  labelAtPin: 'Sumido',
                },
              ],
            },
          }),
          base({
            name: 'Rascunho',
            description: null,
            content: { images: [], nodes: [] },
            isDeleted: true,
            deletedAt: OLD,
          }),
        ],
      }),
    );

    const boardRows = await db.query.boards.findMany({ where: eq(boards.storyId, importedId) });
    expect(boardRows).toHaveLength(2);
    const live = boardRows.find((row) => row.name === 'Pins')!;
    expect((live.content as { nodes: Array<{ entityId: string }> }).nodes[0].entityId).toBe(ghost);
    expect(boardRows.find((row) => row.name === 'Apagado')).toMatchObject({
      isDeleted: true,
      deletedAt: OLD,
    });

    const mapRows = await db.query.locationMaps.findMany({
      where: eq(locationMaps.storyId, importedId),
    });
    expect(mapRows).toHaveLength(2);
    const liveMap = mapRows.find((row) => row.name === 'Continente')!;
    const liveContent = liveMap.content as {
      images: Array<{ galleryId: string }>;
      nodes: Array<{ locationId: string }>;
    };
    expect(liveContent.images[0].galleryId).toBe(ghost);
    expect(liveContent.nodes[0].locationId).toBe(ghost);
    expect(mapRows.find((row) => row.name === 'Rascunho')).toMatchObject({
      isDeleted: true,
      deletedAt: OLD,
    });
  });

  it('imports an open-ended anchor and deletion timestamps on anchors and calendars', async () => {
    const chapterId = newId();
    const locationId = newId();
    const sceneA = newId();
    const sceneB = newId();
    const importedId = await service.importStory(
      importerId,
      buildExport({
        chapters: [chapter({ id: chapterId })],
        locations: [location({ id: locationId })],
        scenes: [
          scene(chapterId, locationId, { id: sceneA, name: 'Um', index: 1 }),
          scene(chapterId, locationId, { id: sceneB, name: 'Dois', index: 2 }),
        ],
        chapterAnchors: [
          base({
            chapterId,
            order: 1,
            startSceneId: sceneA,
            startPosition: 'start',
            startOffset: null,
            startOffsetUnit: null,
            endSceneId: null,
            endPosition: null,
            endOffset: null,
            endOffsetUnit: null,
          }),
          base({
            chapterId,
            order: 2,
            startSceneId: sceneB,
            startPosition: 'start',
            startOffset: null,
            startOffsetUnit: null,
            endSceneId: sceneB,
            endPosition: 'end',
            endOffset: null,
            endOffsetUnit: null,
            isDeleted: true,
            deletedAt: OLD,
          }),
        ],
        storyCalendars: [
          base({
            name: 'Antigo',
            isPrimary: true,
            description: null,
            extraNotes: null,
            definition: {
              secondsPerMinute: 60,
              minutesPerHour: 60,
              hoursPerDay: 24,
              daysPerWeek: 7,
              weekdayNames: [],
              unitNames: {},
              months: [{ name: 'First', days: 30 }],
              eras: [],
              moons: [],
              seasons: [],
            },
            isDeleted: true,
            deletedAt: OLD,
          }),
        ],
      }),
    );

    const anchorRows = await db.query.chapterAnchors.findMany({
      where: eq(chapterAnchors.storyId, importedId),
    });
    expect(anchorRows).toHaveLength(2);
    expect(anchorRows.find((row) => row.order === 1)).toMatchObject({ endSceneId: null });
    expect(anchorRows.find((row) => row.order === 2)).toMatchObject({
      isDeleted: true,
      deletedAt: OLD,
    });
    const calendarRows = await db.query.storyCalendars.findMany({
      where: eq(storyCalendars.storyId, importedId),
    });
    expect(calendarRows).toHaveLength(1);
    expect(calendarRows[0]).toMatchObject({ isDeleted: true, deletedAt: OLD });
  });
});

describe('import guards', () => {
  it('rejects a malformed package that is not a version complaint', async () => {
    // A shapeless object sails through the null-tolerant migrations and dies in schema
    // validation - a plain error, not a version complaint and not an AppError status.
    const error = await service
      .importStory(importerId, { formatVersion: 0 } as never)
      .catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).not.toBe('StoryExportVersionError');
    expect((error as AppError).status).toBeUndefined();
    expect(await storyCount()).toBe(0);
  });

  it('imports a scene with no chapter as unfiled', async () => {
    // An unfiled scene is a supported live state, so the integrity pre-check lets it through
    // and the phases store it as-is.
    const chapterId = newId();
    const locationId = newId();
    const importedId = await service.importStory(
      importerId,
      buildExport({
        chapters: [chapter({ id: chapterId })],
        locations: [location({ id: locationId })],
        scenes: [scene(chapterId, locationId, { chapterId: null })],
      }),
    );

    const rows = await db.query.scenes.findMany({ where: eq(scenes.storyId, importedId) });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ chapterId: null, isDeleted: false });
  });

  it('refuses a chapter with a ghost arc', async () => {
    // The integrity pre-check pins every arcId to a packaged arc, so the phases below never see
    // this shape - this locks that contract in.
    const chapterId = newId();
    const locationId = newId();
    await expect(
      service.importStory(
        importerId,
        buildExport({
          chapters: [chapter({ arcId: newId() })],
          locations: [location({ id: locationId })],
          scenes: [scene(chapterId, locationId)],
        }),
      ),
    ).rejects.toBeInstanceOf(AppError);
    expect(await storyCount()).toBe(0);
  });

  it('refuses an import once the tier story limit is reached', async () => {
    const tierId = newId();
    await db.insert(tiers).values({
      id: tierId,
      name: `Tier ${tierId}`,
      isDefault: false,
      maxStories: 1,
      maxEntitiesPerStory: null,
      maxEntitiesTotal: null,
      maxStorageBytesPerStory: null,
      maxStorageBytesTotal: null,
    } as never);
    await db.update(users).set({ tierId }).where(eq(users.id, importerId));
    const now = new Date();
    await db.insert(stories).values({
      id: newId(),
      userId: importerId,
      title: 'Ja tem uma',
      type: 'linear',
      createdAt: now,
      updatedAt: now,
      version: 1,
      isDeleted: false,
    } as never);

    const error = await service
      .importStory(importerId, buildExport({ chapters: [chapter()], locations: [location()] }))
      .catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).status).toBe(403);
    expect(await storyCount()).toBe(1);
  });

  it('refuses to insert the package root as a portable collection', async () => {
    await expect(insertPortableCollection({} as never, 'Story' as never, [])).rejects.toThrow(
      /not a portable story collection/i,
    );
  });
});

describe('import phases validate their own inputs', () => {
  /**
   * The integrity pre-check rejects dangling monomorphic references before the phases run, so
   * these guards only fire for direct phase callers - which today means nobody. They are still
   * the documented contract of each phase ("import phases own ... validation"), so these prove
   * each one throws instead of writing a link to nothing. Every case rolls its transaction back.
   */
  const runPhase = async (
    phase: (context: never) => Promise<void>,
    overrides: Record<string, unknown>,
    seeds: Array<[string, string]> = [],
    insertRoot = true,
  ) => {
    const targetStoryId = newId();
    const now = new Date();
    await expect(
      db.transaction(async (tx) => {
        if (insertRoot) {
          await tx.insert(stories).values({
            id: targetStoryId,
            userId: importerId,
            title: 'Phase',
            type: 'linear',
            createdAt: now,
            updatedAt: now,
            version: 1,
            isDeleted: false,
          } as never);
        }
        const idMap = new Map<string, string>(seeds);
        await phase({
          tx,
          fullStory: buildExport(overrides),
          userId: importerId,
          targetStoryId,
          now,
          idMap,
          nextId: () => newId(),
        } as never);
      }),
    ).rejects.toThrow(/ID map|Import Error|absent from the export/);
    expect(await storyCount()).toBe(0);
  };

  it('core refuses a location relation, scene and choice with missing ends', async () => {
    const { importStoryCore } = await import(
      '@/services/story-packages/DatabaseStoryPackageCoreImport'
    );
    const placeId = newId();
    // Core inserts the package root itself, so the harness skips the story seed here.
    await runPhase(
      importStoryCore,
      {
        locations: [location({ id: placeId })],
        locationRelations: [
          base({ locationAId: newId(), locationBId: placeId, relationType: 'contains' }),
        ],
      },
      [],
      false,
    );
    const chapterId = newId();
    await runPhase(
      importStoryCore,
      {
        chapters: [chapter({ id: chapterId })],
        locations: [location({ id: placeId })],
        scenes: [scene(newId(), placeId)],
      },
      [],
      false,
    );
    const sceneId = newId();
    await runPhase(
      importStoryCore,
      {
        chapters: [chapter({ id: chapterId })],
        locations: [location({ id: placeId })],
        scenes: [scene(chapterId, placeId, { id: sceneId })],
        choices: [base({ sceneId: newId(), nextSceneId: sceneId, text: 'Ir', notes: null })],
      },
      [],
      false,
    );
  });

  it('core refuses the second end of a location relation, scene and choice', async () => {
    const { importStoryCore } = await import(
      '@/services/story-packages/DatabaseStoryPackageCoreImport'
    );
    const placeId = newId();
    const chapterId = newId();
    const sceneId = newId();
    await runPhase(
      importStoryCore,
      {
        locations: [location({ id: placeId })],
        locationRelations: [
          base({ locationAId: placeId, locationBId: newId(), relationType: 'contains' }),
        ],
      },
      [],
      false,
    );
    await runPhase(
      importStoryCore,
      {
        chapters: [chapter({ id: chapterId })],
        scenes: [scene(chapterId, newId())],
      },
      [],
      false,
    );
    await runPhase(
      importStoryCore,
      {
        chapters: [chapter({ id: chapterId })],
        locations: [location({ id: placeId })],
        scenes: [scene(chapterId, placeId, { id: sceneId })],
        choices: [base({ sceneId, nextSceneId: newId(), text: 'Ir', notes: null })],
      },
      [],
      false,
    );
  });

  it('core keeps a ghost arc id and accepts a chapterless scene at the phase', async () => {
    // The ghost arc never survives the integrity pre-check on the importStory path (see 'import
    // guards'), so the arc fallback is direct-phase behavior only: it preserves the id it cannot
    // remap. The chapterless scene travels the whole path like any other scene and lands with a
    // null chapterId.
    const { importStoryCore } = await import(
      '@/services/story-packages/DatabaseStoryPackageCoreImport'
    );
    const ghostArcId = newId();
    const chapterId = newId();
    const targetStoryId = newId();
    const now = new Date();
    await db.transaction(async (tx) => {
      await importStoryCore({
        tx,
        fullStory: buildExport({
          chapters: [chapter({ id: chapterId, arcId: ghostArcId })],
          scenes: [scene('ignored', null, { id: newId(), chapterId: null })],
        }),
        userId: importerId,
        targetStoryId,
        now,
        idMap: new Map<string, string>(),
        nextId: () => newId(),
      } as never);
    });

    const chapterRows = await db.query.chapters.findMany({
      where: eq(chapters.storyId, targetStoryId),
    });
    expect(chapterRows).toHaveLength(1);
    expect(chapterRows[0]).toMatchObject({ id: expect.any(String), arcId: ghostArcId });
    const sceneRows = await db.query.scenes.findMany({
      where: eq(scenes.storyId, targetStoryId),
    });
    expect(sceneRows).toHaveLength(1);
    expect(sceneRows[0]).toMatchObject({ chapterId: null, locationId: null });
  });

  it('narrative refuses a note relation and a character relation with missing ends', async () => {
    const { importNarrativeCollections } = await import(
      '@/services/story-packages/DatabaseStoryPackageNarrativeImport'
    );
    const noteId = newId();
    const characterId = newId();
    await runPhase(importNarrativeCollections, {
      notes: [
        base({ id: noteId, title: 'Lembrete', body: null, isFavorite: false, extraNotes: null }),
      ],
      noteRelations: [
        base({ noteId: newId(), relationId: characterId, relationType: 'Character' }),
      ],
    });
    await runPhase(importNarrativeCollections, {
      characters: [character({ id: characterId })],
      characterRelations: [
        base({ character1Id: newId(), character2Id: characterId, relationType: 'siblings' }),
      ],
    });
  });

  it('narrative refuses anchors and character links with missing ends', async () => {
    const { importNarrativeCollections } = await import(
      '@/services/story-packages/DatabaseStoryPackageNarrativeImport'
    );
    const anchor = (overrides: Record<string, unknown>) =>
      base({
        chapterId: newId(),
        order: 1,
        startSceneId: newId(),
        startPosition: 'start',
        startOffset: null,
        startOffsetUnit: null,
        endSceneId: null,
        endPosition: null,
        endOffset: null,
        endOffsetUnit: null,
        ...overrides,
      });
    // An anchor whose chapter, start scene and end scene the file never carried.
    const startId = newId();
    await runPhase(
      importNarrativeCollections,
      { chapterAnchors: [anchor({ startSceneId: startId })] },
      [[startId, newId()]],
    );
    const chapterId = newId();
    await runPhase(importNarrativeCollections, { chapterAnchors: [anchor({ chapterId })] }, [
      [chapterId, newId()],
    ]);
    const endId = newId();
    await runPhase(
      importNarrativeCollections,
      { chapterAnchors: [anchor({ chapterId, startSceneId: startId, endSceneId: endId })] },
      [
        [chapterId, newId()],
        [startId, newId()],
      ],
    );
    // A character relation whose second end the file never carried.
    const characterId = newId();
    await runPhase(importNarrativeCollections, {
      characters: [character({ id: characterId })],
      characterRelations: [
        base({ character1Id: characterId, character2Id: newId(), relationType: 'siblings' }),
      ],
    });
    // A character-scene link missing its character, then its scene.
    await runPhase(importNarrativeCollections, {
      characterScenes: [base({ characterId: newId(), sceneId: newId() })],
    });
    await runPhase(importNarrativeCollections, {
      characters: [character({ id: characterId })],
      characterScenes: [base({ characterId, sceneId: newId() })],
    });
  });

  it('assets refuses a plot link and a route step with missing ends', async () => {
    const { importStoryAssets } = await import(
      '@/services/story-packages/DatabaseStoryPackageAssetsImport'
    );
    await runPhase(importStoryAssets, {
      plots: [base({ name: 'Trama', details: null })],
      plotScenes: [base({ plotId: newId(), sceneId: newId(), note: null })],
    });
    await runPhase(importStoryAssets, {
      routes: [base({ name: 'Trilha', details: null })],
      routeSteps: [
        base({ routeId: newId(), position: 1, sceneId: newId(), selectedChoiceId: null }),
      ],
    });
  });

  it('interactions refuses a check with a missing group', async () => {
    const { importStoryInteractions } = await import(
      '@/services/story-packages/DatabaseStoryPackageInteractionsImport'
    );
    await runPhase(importStoryInteractions, {
      choiceChecks: [
        base({
          groupId: newId(),
          mode: 'block',
          type: 'inventory',
          order: 0,
          sceneId: null,
          minVisits: null,
          itemId: null,
          itemPresence: 'has',
          triggerName: null,
          triggerState: null,
        }),
      ],
    });
  });

  it('interactions refuses the remaining dangling ends', async () => {
    const { importStoryInteractions } = await import(
      '@/services/story-packages/DatabaseStoryPackageInteractionsImport'
    );
    const check = (overrides: Record<string, unknown>) =>
      base({
        groupId: newId(),
        mode: 'block',
        type: 'inventory',
        order: 0,
        sceneId: null,
        minVisits: null,
        itemId: null,
        itemPresence: 'has',
        triggerName: null,
        triggerState: null,
        ...overrides,
      });
    // A group pointing at a choice the file never carried.
    await runPhase(importStoryInteractions, {
      choiceCheckGroups: [base({ choiceId: newId(), combinator: 'AND', order: 0 })],
    });
    // A check pointing at a scene (then an item) the file never carried.
    const groupId = newId();
    const choiceId = newId();
    await runPhase(
      importStoryInteractions,
      {
        choiceCheckGroups: [base({ id: groupId, choiceId, combinator: 'AND', order: 0 })],
        choiceChecks: [check({ groupId, sceneId: newId() })],
      },
      [[choiceId, newId()]],
    );
    await runPhase(
      importStoryInteractions,
      {
        choiceCheckGroups: [base({ id: groupId, choiceId, combinator: 'AND', order: 0 })],
        choiceChecks: [check({ groupId, itemId: newId() })],
      },
      [[choiceId, newId()]],
    );
    // An effect granting an item the file never carried.
    const entityId = newId();
    await runPhase(
      importStoryInteractions,
      {
        effects: [
          base({
            entityType: 'Choice',
            entityId,
            effectType: 'itemGrant',
            itemId: newId(),
            triggerName: null,
          }),
        ],
      },
      [[entityId, newId()]],
    );
    // A journey naming an item, a scene and an owner the file never carried.
    const journey = (overrides: Record<string, unknown>) =>
      base({
        itemId: newId(),
        sceneId: newId(),
        newCharacterOwnerId: null,
        newState: 'perdida',
        extraNotes: null,
        ...overrides,
      });
    await runPhase(importStoryInteractions, { itemJourneys: [journey({})] });
    const itemId = newId();
    await runPhase(importStoryInteractions, { itemJourneys: [journey({ itemId })] }, [
      [itemId, newId()],
    ]);
    const sceneId = newId();
    await runPhase(
      importStoryInteractions,
      { itemJourneys: [journey({ itemId, sceneId, newCharacterOwnerId: newId() })] },
      [
        [itemId, newId()],
        [sceneId, newId()],
      ],
    );
    // A tag link naming a tag the file never carried.
    const relationId = newId();
    await runPhase(
      importStoryInteractions,
      {
        tagRelations: [base({ tagId: newId(), relationId, relationType: 'Character' })],
      },
      [[relationId, newId()]],
    );
    // A gallery link naming a gallery the file never carried.
    const ownerId = newId();
    await runPhase(
      importStoryInteractions,
      {
        galleryRelations: [base({ galleryId: newId(), ownerId, ownerType: 'Character' })],
      },
      [[ownerId, newId()]],
    );
    // An attribute value naming a field the file never carried.
    await runPhase(importStoryInteractions, {
      attributeValues: [
        base({ entityType: 'Character', entityId: newId(), fieldId: newId(), value: 'Atenas' }),
      ],
    });
  });

  it('final refuses a mode and a ladder with missing ends', async () => {
    const { importStoryFinalCollections } = await import(
      '@/services/story-packages/DatabaseStoryPackageFinalImport'
    );
    await runPhase(importStoryFinalCollections, {
      modes: [base({ characterId: newId(), name: 'Eco' })],
    });
    await runPhase(importStoryFinalCollections, {
      stats: [base({ name: 'Coragem' })],
      statStrengths: [base({ statId: newId(), label: 'F', minValue: 0 })],
    });
  });

  it('final refuses comments and stat values with missing ends', async () => {
    const { importStoryFinalCollections } = await import(
      '@/services/story-packages/DatabaseStoryPackageFinalImport'
    );
    // A comment on a custom field the file never carried.
    const entityId = newId();
    await runPhase(
      importStoryFinalCollections,
      {
        comments: [
          base({
            entityType: 'Character',
            entityId,
            fieldId: newId(),
            fieldKey: 'aliado',
            contentSnapshot: 'Nyx',
            excerptText: null,
            authorUserId: importerId,
            commentText: 'Olha',
            criticality: 2,
          }),
        ],
      },
      [[entityId, newId()]],
    );
    // A stat value missing its character, its stat and its mode.
    const characterId = newId();
    const statId = newId();
    await runPhase(
      importStoryFinalCollections,
      {
        statRelations: [base({ characterId: newId(), statId, modeId: null, value: 5 })],
      },
      [[statId, newId()]],
    );
    await runPhase(
      importStoryFinalCollections,
      {
        statRelations: [base({ characterId, statId: newId(), modeId: null, value: 5 })],
      },
      [[characterId, newId()]],
    );
    await runPhase(
      importStoryFinalCollections,
      {
        statRelations: [base({ characterId, statId, modeId: newId(), value: 5 })],
      },
      [
        [characterId, newId()],
        [statId, newId()],
      ],
    );
  });
});

/**
 * The fresh-id import of a package wired through every collection: after import, each foreign
 * reference must point at the imported counterpart's new id - never at the package's original
 * id. This is the class of bug where an unmapped field either breaks the FK (item owner) or
 * silently dangles (custom suggestion type); one row per collection, asserted field by field.
 */
describe('fresh-id import remaps every reference', () => {
  it('rewires every foreign key to the imported rows', async () => {
    const arcId = newId();
    const chapterId = newId();
    const locAId = newId();
    const locBId = newId();
    const sceneAId = newId();
    const sceneBId = newId();
    const choiceId = newId();
    const charAId = newId();
    const charBId = newId();
    const noteId = newId();
    const tagId = newId();
    const itemId = newId();
    const galleryId = newId();
    const plotId = newId();
    const routeId = newId();
    const groupId = newId();
    const fieldId = newId();
    const sketchId = newId();
    const songId = newId();
    const statId = newId();
    const modeId = newId();

    const importedId = await service.importStory(
      importerId,
      buildExport({
        storyArcs: [
          base({
            id: arcId,
            title: 'Arc',
            description: null,
            sortOrder: 0,
            color: null,
            icon: null,
            themeOverride: null,
            medium: 'generic',
            pageFormat: null,
            vocabulary: null,
            author: null,
            coverGalleryId: galleryId,
            isDefault: false,
          }),
        ],
        chapters: [chapter({ id: chapterId, arcId })],
        locations: [location({ id: locAId }), location({ id: locBId, name: 'B' })],
        locationRelations: [
          base({ locationAId: locAId, locationBId: locBId, relationType: 'contains' }),
        ],
        scenes: [
          scene(chapterId, locAId, { id: sceneAId }),
          scene(chapterId, locBId, { id: sceneBId, name: 'Dois', index: 2 }),
        ],
        choices: [
          base({ id: choiceId, sceneId: sceneAId, nextSceneId: sceneBId, text: 'Ir', notes: null }),
        ],
        characters: [character({ id: charAId }), character({ id: charBId, name: 'Nyx' })],
        characterRelations: [
          base({ character1Id: charBId, character2Id: charAId, relationType: 'siblings' }),
        ],
        characterScenes: [base({ characterId: charAId, sceneId: sceneAId })],
        worldRules: [
          base({
            title: 'Lei',
            description: null,
            section: 'rule',
            type: null,
            category: null,
            behavior: null,
            usability: null,
            danger: null,
            isFavorite: false,
            extraNotes: null,
          }),
        ],
        notes: [
          base({ id: noteId, title: 'Lembrete', body: null, isFavorite: false, extraNotes: null }),
        ],
        noteRelations: [base({ noteId, relationId: charAId, relationType: 'Character' })],
        tags: [
          base({ id: tagId, name: 'Viloes', color: null, isFavorite: false, extraNotes: null }),
        ],
        tagRelations: [base({ tagId, relationId: charAId, relationType: 'Character' })],
        items: [
          base({
            id: itemId,
            characterOwnerId: charAId,
            name: 'Chave',
            category: null,
            description: null,
            initialState: null,
            isFavorite: false,
            extraNotes: null,
          }),
        ],
        itemJourneys: [
          base({
            itemId,
            sceneId: sceneBId,
            newCharacterOwnerId: charBId,
            newState: 'owned',
            extraNotes: null,
          }),
        ],
        galleryItems: [
          base({
            id: galleryId,
            mediaType: 'image',
            mimeType: 'image/png',
            fileName: 'nyx.png',
            hash: 'b'.repeat(32),
            sizeBytes: 1,
            sourceUrl: null,
            title: null,
            isFavorite: false,
            extraNotes: null,
          }),
        ],
        galleryRelations: [base({ galleryId, ownerId: itemId, ownerType: 'Item' })],
        plots: [base({ id: plotId, name: 'Trama', details: null })],
        plotScenes: [base({ plotId, sceneId: sceneAId, note: 'Nota' })],
        routes: [base({ id: routeId, name: 'Trilha', details: null })],
        routeSteps: [base({ routeId, position: 1, sceneId: sceneBId, selectedChoiceId: choiceId })],
        choiceCheckGroups: [base({ id: groupId, choiceId, combinator: 'AND', order: 0 })],
        choiceChecks: [
          base({
            groupId,
            mode: 'block',
            type: 'inventory',
            order: 0,
            sceneId: sceneAId,
            minVisits: null,
            itemId,
            itemPresence: 'has',
            triggerName: null,
            triggerState: null,
          }),
        ],
        effects: [
          base({
            entityType: 'Choice',
            entityId: choiceId,
            effectType: 'itemGrant',
            itemId,
            triggerName: null,
          }),
        ],
        storySchemaFields: [
          base({
            id: fieldId,
            entityType: 'Character',
            name: 'Origem',
            key: 'origem',
            description: null,
            type: 'text',
            isRequired: false,
            defaultValue: null,
            order: 0,
          }),
        ],
        attributeValues: [
          base({ entityType: 'Character', entityId: charAId, fieldId, value: 'Atenas' }),
        ],
        suggestions: [base({ type: `custom:${fieldId}`, value: 'Atenas' })],
        chapterAnchors: [
          base({
            chapterId,
            order: 1,
            startSceneId: sceneAId,
            startPosition: 'start',
            startOffset: null,
            startOffsetUnit: null,
            endSceneId: sceneBId,
            endPosition: 'end',
            endOffset: null,
            endOffsetUnit: null,
          }),
        ],
        storyCalendars: [
          base({
            name: 'Antigo',
            isPrimary: true,
            description: null,
            extraNotes: null,
            definition: {
              secondsPerMinute: 60,
              minutesPerHour: 60,
              hoursPerDay: 24,
              daysPerWeek: 7,
              weekdayNames: [],
              unitNames: {},
              months: [{ name: 'First', days: 30 }],
              eras: [],
              moons: [],
              seasons: [],
            },
          }),
        ],
        storyBoards: [
          base({
            name: 'Pins',
            description: null,
            content: {
              nodes: [
                {
                  id: 'AAAAAAAA',
                  kind: 'entity',
                  x: 1,
                  y: 2,
                  entityType: 'Character',
                  entityId: charAId,
                  labelAtPin: 'Keres',
                },
              ],
              edges: [],
            },
          }),
        ],
        storyLocationMaps: [
          base({
            name: 'Continente',
            description: null,
            content: {
              images: [{ id: 'AAAAAAAA', galleryId, x: 0, y: 0, width: 10, height: 10 }],
              nodes: [
                {
                  id: 'BBBBBBBB',
                  locationId: locAId,
                  x: 1,
                  y: 2,
                  icon: 'pin',
                  labelAtPin: 'Avalon',
                },
              ],
            },
          }),
        ],
        storySketches: [
          base({
            id: sketchId,
            name: 'Planta',
            description: null,
            content: {
              page: { width: 794, height: 1123, preset: 'a4', background: 'paper' },
              layers: [
                {
                  id: 'AAAAAAAA',
                  name: 'Layer',
                  visible: true,
                  opacity: 1,
                  locked: false,
                  data: '',
                },
              ],
              overlays: [],
            },
            coverGalleryId: galleryId,
            coverSourceHash: null,
          }),
        ],
        scenePages: [
          base({
            sceneId: sceneAId,
            rank: 'a0',
            sketchId,
            galleryId,
            fit: 'contain',
            spread: false,
            text: null,
          }),
        ],
        songs: [
          base({
            id: songId,
            title: 'Tema',
            notes: null,
            lyrics: '',
            lyricsTranslation: null,
            melody: null,
            key: null,
            tempo: null,
            meter: null,
          }),
        ],
        sceneMusic: [
          base({
            sceneId: sceneAId,
            rank: 'a0',
            songId,
            galleryId: null,
            role: 'score',
            cue: null,
            sections: null,
          }),
        ],
        seeAlsoRelations: [
          base({
            entityAType: 'Character',
            entityAId: charAId,
            entityBType: 'Location',
            entityBId: locAId,
          }),
        ],
        comments: [
          base({
            entityType: 'Character',
            entityId: charAId,
            fieldId,
            fieldKey: 'origem',
            contentSnapshot: 'Atenas',
            excerptText: null,
            authorUserId: importerId,
            commentText: 'Olha',
            criticality: 2,
          }),
        ],
        stats: [base({ id: statId, name: 'Coragem', isPrimary: true, order: 0, rank: 'a0' })],
        statStrengths: [base({ statId, label: 'F', minValue: 0 })],
        modes: [
          base({ id: modeId, characterId: charAId, name: 'Eco', modeChanges: null, order: 0 }),
        ],
        statRelations: [base({ characterId: charAId, statId, modeId, value: 5 })],
        favorites: [base({ entityType: 'Character', entityId: charAId, userId: importerId })],
      }),
    );
    const one = async <T>(rows: T[]): Promise<T> => {
      expect(rows).toHaveLength(1);
      return rows[0];
    };
    const arc = await one(
      await db.select().from(storyArcs).where(eq(storyArcs.storyId, importedId)),
    );
    const importedChapter = await one(
      await db.select().from(chapters).where(eq(chapters.storyId, importedId)),
    );
    const importedLocations = await db
      .select()
      .from(locations)
      .where(eq(locations.storyId, importedId));
    const locA = importedLocations.find((row) => row.name === 'Avalon')!;
    const locB = importedLocations.find((row) => row.name === 'B')!;
    const importedScenes = await db.select().from(scenes).where(eq(scenes.storyId, importedId));
    const sceneA = importedScenes.find((row) => row.name === 'Abertura')!;
    const sceneB = importedScenes.find((row) => row.name === 'Dois')!;
    const importedChoice = await one(
      await db.select().from(choices).where(eq(choices.storyId, importedId)),
    );
    const importedCharacters = await db
      .select()
      .from(characters)
      .where(eq(characters.storyId, importedId));
    const charA = importedCharacters.find((row) => row.name === 'Keres')!;
    const charB = importedCharacters.find((row) => row.name === 'Nyx')!;
    const importedNote = await one(
      await db.select().from(notes).where(eq(notes.storyId, importedId)),
    );
    const importedTag = await one(await db.select().from(tags).where(eq(tags.storyId, importedId)));
    const importedItem = await one(
      await db.select().from(items).where(eq(items.storyId, importedId)),
    );
    const importedGallery = await one(
      await db.select().from(galleries).where(eq(galleries.storyId, importedId)),
    );
    const importedPlot = await one(
      await db.select().from(plots).where(eq(plots.storyId, importedId)),
    );
    const importedRoute = await one(
      await db.select().from(routes).where(eq(routes.storyId, importedId)),
    );
    const importedGroup = await one(
      await db.select().from(choiceCheckGroups).where(eq(choiceCheckGroups.storyId, importedId)),
    );
    const importedField = await one(
      await db.select().from(storySchemaFields).where(eq(storySchemaFields.storyId, importedId)),
    );
    const importedSketch = await one(
      await db.select().from(sketches).where(eq(sketches.storyId, importedId)),
    );
    const importedSong = await one(
      await db.select().from(songs).where(eq(songs.storyId, importedId)),
    );
    const importedStat = await one(
      await db.select().from(stats).where(eq(stats.storyId, importedId)),
    );
    const importedMode = await one(
      await db.select().from(modes).where(eq(modes.storyId, importedId)),
    );

    expect(arc.id).not.toBe(arcId);
    expect(arc.coverGalleryId).toBe(importedGallery.id);
    expect(importedChapter.arcId).toBe(arc.id);

    const locationRelation = await one(
      await db.select().from(locationRelations).where(eq(locationRelations.storyId, importedId)),
    );
    expect(locationRelation.locationAId).toBe(locA.id);
    expect(locationRelation.locationBId).toBe(locB.id);
    expect(sceneA.chapterId).toBe(importedChapter.id);
    expect(sceneA.locationId).toBe(locA.id);
    expect(sceneB.chapterId).toBe(importedChapter.id);
    expect(sceneB.locationId).toBe(locB.id);
    expect(importedChoice.sceneId).toBe(sceneA.id);
    expect(importedChoice.nextSceneId).toBe(sceneB.id);

    const characterRelation = await one(
      await db.select().from(characterRelations).where(eq(characterRelations.storyId, importedId)),
    );
    expect([characterRelation.character1Id, characterRelation.character2Id].sort()).toEqual(
      [charA.id, charB.id].sort(),
    );
    const characterScene = await one(
      await db.select().from(characterScenes).where(eq(characterScenes.storyId, importedId)),
    );
    expect(characterScene.characterId).toBe(charA.id);
    expect(characterScene.sceneId).toBe(sceneA.id);

    const noteRelation = await one(
      await db.select().from(noteRelations).where(eq(noteRelations.storyId, importedId)),
    );
    expect(noteRelation.noteId).toBe(importedNote.id);
    expect(noteRelation.relationId).toBe(charA.id);
    const tagRelation = await one(
      await db.select().from(tagRelations).where(eq(tagRelations.storyId, importedId)),
    );
    expect(tagRelation.tagId).toBe(importedTag.id);
    expect(tagRelation.relationId).toBe(charA.id);

    expect(importedItem.characterOwnerId).toBe(charA.id);
    expect(importedItem.characterOwnerId).not.toBe(charAId);
    const journey = await one(
      await db.select().from(itemJourneys).where(eq(itemJourneys.storyId, importedId)),
    );
    expect(journey.itemId).toBe(importedItem.id);
    expect(journey.sceneId).toBe(sceneB.id);
    expect(journey.newCharacterOwnerId).toBe(charB.id);

    const galleryRelation = await one(
      await db.select().from(galleryRelations).where(eq(galleryRelations.storyId, importedId)),
    );
    expect(galleryRelation.galleryId).toBe(importedGallery.id);
    expect(galleryRelation.ownerId).toBe(importedItem.id);

    const plotScene = await one(
      await db.select().from(plotScenes).where(eq(plotScenes.storyId, importedId)),
    );
    expect(plotScene.plotId).toBe(importedPlot.id);
    expect(plotScene.sceneId).toBe(sceneA.id);
    const routeStep = await one(
      await db.select().from(routeSteps).where(eq(routeSteps.storyId, importedId)),
    );
    expect(routeStep.routeId).toBe(importedRoute.id);
    expect(routeStep.sceneId).toBe(sceneB.id);
    expect(routeStep.selectedChoiceId).toBe(importedChoice.id);

    expect(importedGroup.choiceId).toBe(importedChoice.id);
    const check = await one(
      await db.select().from(choiceChecks).where(eq(choiceChecks.storyId, importedId)),
    );
    expect(check.groupId).toBe(importedGroup.id);
    expect(check.sceneId).toBe(sceneA.id);
    expect(check.itemId).toBe(importedItem.id);
    const effect = await one(
      await db.select().from(effects).where(eq(effects.storyId, importedId)),
    );
    expect(effect.entityId).toBe(importedChoice.id);
    expect(effect.itemId).toBe(importedItem.id);

    const attributeValue = await one(
      await db.select().from(attributeValues).where(eq(attributeValues.storyId, importedId)),
    );
    expect(attributeValue.fieldId).toBe(importedField.id);
    expect(attributeValue.entityId).toBe(charA.id);
    const suggestion = await one(
      await db.select().from(suggestions).where(eq(suggestions.storyId, importedId)),
    );
    expect(suggestion.type).toBe(`custom:${importedField.id}`);

    const anchor = await one(
      await db.select().from(chapterAnchors).where(eq(chapterAnchors.storyId, importedId)),
    );
    expect(anchor.chapterId).toBe(importedChapter.id);
    expect(anchor.startSceneId).toBe(sceneA.id);
    expect(anchor.endSceneId).toBe(sceneB.id);

    const board = await one(await db.select().from(boards).where(eq(boards.storyId, importedId)));
    const boardContent = board.content as { nodes: Array<{ entityId: string }> };
    expect(boardContent.nodes[0].entityId).toBe(charA.id);
    const map = await one(
      await db.select().from(locationMaps).where(eq(locationMaps.storyId, importedId)),
    );
    const mapContent = map.content as {
      images: Array<{ galleryId: string }>;
      nodes: Array<{ locationId: string }>;
    };
    expect(mapContent.images[0].galleryId).toBe(importedGallery.id);
    expect(mapContent.nodes[0].locationId).toBe(locA.id);

    expect(importedSketch.coverGalleryId).toBe(importedGallery.id);
    const scenePage = await one(
      await db.select().from(scenePages).where(eq(scenePages.storyId, importedId)),
    );
    expect(scenePage.sceneId).toBe(sceneA.id);
    expect(scenePage.sketchId).toBe(importedSketch.id);
    expect(scenePage.galleryId).toBe(importedGallery.id);
    const sceneMusicRow = await one(
      await db.select().from(sceneMusic).where(eq(sceneMusic.storyId, importedId)),
    );
    expect(sceneMusicRow.sceneId).toBe(sceneA.id);
    expect(sceneMusicRow.songId).toBe(importedSong.id);

    const seeAlso = await one(
      await db.select().from(seeAlsoRelations).where(eq(seeAlsoRelations.storyId, importedId)),
    );
    expect(seeAlso.entityAId).toBe(charA.id);
    expect(seeAlso.entityBId).toBe(locA.id);

    const comment = await one(
      await db.select().from(comments).where(eq(comments.storyId, importedId)),
    );
    expect(comment.entityId).toBe(charA.id);
    expect(comment.fieldId).toBe(importedField.id);
    expect(comment.authorUserId).toBe(importerId);

    const strength = await one(
      await db.select().from(statStrengths).where(eq(statStrengths.storyId, importedId)),
    );
    expect(strength.statId).toBe(importedStat.id);
    expect(importedMode.characterId).toBe(charA.id);
    const statRelation = await one(
      await db.select().from(statRelations).where(eq(statRelations.storyId, importedId)),
    );
    expect(statRelation.characterId).toBe(charA.id);
    expect(statRelation.statId).toBe(importedStat.id);
    expect(statRelation.modeId).toBe(importedMode.id);

    const favorite = await one(
      await db.select().from(favorites).where(eq(favorites.storyId, importedId)),
    );
    expect(favorite.entityId).toBe(charA.id);
    expect(favorite.userId).toBe(importerId);
  });
});

/**
 * The shipped example stories through the server importer in fresh-id mode (no storyId passed,
 * so every id is renumbered): the import must succeed, keep every row count, and leave an export
 * whose references all resolve inside the export itself. This is the path the item-owner bug
 * broke - the examples carry owned items, and the client-side flows never renumber server-side.
 */
describe('example stories import fresh through the server', () => {
  type Row = Record<string, unknown>;

  const COLLECTION_OF_TYPE: Record<string, string> = {
    Character: 'characters',
    Location: 'locations',
    Item: 'items',
    Scene: 'scenes',
    Chapter: 'chapters',
    Note: 'notes',
    WorldRule: 'worldRules',
    Choice: 'choices',
    Tag: 'tags',
    StoryArc: 'storyArcs',
    Song: 'songs',
    Sketch: 'storySketches',
    Gallery: 'galleryItems',
    Story: 'story',
    ItemJourney: 'itemJourneys',
    Plot: 'plots',
    Route: 'routes',
    Stat: 'stats',
    Mode: 'modes',
    StoryCalendar: 'storyCalendars',
    ChapterAnchor: 'chapterAnchors',
    GalleryItem: 'galleryItems',
    LocationMap: 'storyLocationMaps',
    Board: 'storyBoards',
  };

  function assertReferencesResolve(exported: Record<string, unknown>): void {
    const rows = (key: string): Row[] =>
      Array.isArray(exported[key]) ? (exported[key] as Row[]) : [];
    const idsOf = (key: string): Set<string> =>
      key === 'story'
        ? new Set([(exported.story as Row).id as string])
        : new Set(rows(key).map((row) => row.id as string));
    const ref = (value: unknown, targets: Set<string>, label: string): void => {
      if (value === null || value === undefined) return;
      expect(targets.has(value as string), `${label} -> ${String(value)}`).toBe(true);
    };
    const poly = (type: unknown, id: unknown, label: string): void => {
      const key = COLLECTION_OF_TYPE[String(type)];
      expect(key, `unknown polymorphic type ${String(type)} for ${label}`).toBeTruthy();
      ref(id, idsOf(key), label);
    };
    const each = (key: string, check: (row: Row) => void): void => rows(key).forEach(check);

    ref((exported.story as Row).coverGalleryId, idsOf('galleryItems'), 'story.coverGalleryId');
    each('storyArcs', (r) => ref(r.coverGalleryId, idsOf('galleryItems'), 'arc.coverGalleryId'));
    each('chapters', (r) => ref(r.arcId, idsOf('storyArcs'), 'chapter.arcId'));
    each('scenes', (r) => {
      ref(r.chapterId, idsOf('chapters'), 'scene.chapterId');
      ref(r.locationId, idsOf('locations'), 'scene.locationId');
    });
    each('choices', (r) => {
      ref(r.sceneId, idsOf('scenes'), 'choice.sceneId');
      ref(r.nextSceneId, idsOf('scenes'), 'choice.nextSceneId');
    });
    each('locationRelations', (r) => {
      ref(r.locationAId, idsOf('locations'), 'locationRelation.A');
      ref(r.locationBId, idsOf('locations'), 'locationRelation.B');
    });
    each('characterRelations', (r) => {
      ref(r.character1Id, idsOf('characters'), 'characterRelation.1');
      ref(r.character2Id, idsOf('characters'), 'characterRelation.2');
    });
    each('characterScenes', (r) => {
      ref(r.characterId, idsOf('characters'), 'characterScene.character');
      ref(r.sceneId, idsOf('scenes'), 'characterScene.scene');
    });
    each('noteRelations', (r) => {
      ref(r.noteId, idsOf('notes'), 'noteRelation.note');
      poly(r.relationType, r.relationId, 'noteRelation.relation');
    });
    each('tagRelations', (r) => {
      ref(r.tagId, idsOf('tags'), 'tagRelation.tag');
      poly(r.relationType, r.relationId, 'tagRelation.relation');
    });
    each('items', (r) => ref(r.characterOwnerId, idsOf('characters'), 'item.owner'));
    each('itemJourneys', (r) => {
      ref(r.itemId, idsOf('items'), 'journey.item');
      ref(r.sceneId, idsOf('scenes'), 'journey.scene');
      ref(r.newCharacterOwnerId, idsOf('characters'), 'journey.newOwner');
    });
    each('galleryRelations', (r) => {
      ref(r.galleryId, idsOf('galleryItems'), 'galleryRelation.gallery');
      poly(r.ownerType, r.ownerId, 'galleryRelation.owner');
    });
    each('plotScenes', (r) => {
      ref(r.plotId, idsOf('plots'), 'plotScene.plot');
      ref(r.sceneId, idsOf('scenes'), 'plotScene.scene');
    });
    each('routeSteps', (r) => {
      ref(r.routeId, idsOf('routes'), 'routeStep.route');
      ref(r.sceneId, idsOf('scenes'), 'routeStep.scene');
      ref(r.selectedChoiceId, idsOf('choices'), 'routeStep.choice');
    });
    each('choiceCheckGroups', (r) => ref(r.choiceId, idsOf('choices'), 'group.choice'));
    each('choiceChecks', (r) => {
      ref(r.groupId, idsOf('choiceCheckGroups'), 'check.group');
      ref(r.sceneId, idsOf('scenes'), 'check.scene');
      ref(r.itemId, idsOf('items'), 'check.item');
    });
    each('effects', (r) => {
      poly(r.entityType, r.entityId, 'effect.entity');
      ref(r.itemId, idsOf('items'), 'effect.item');
    });
    each('attributeValues', (r) => {
      ref(r.fieldId, idsOf('storySchemaFields'), 'attributeValue.field');
      poly(r.entityType, r.entityId, 'attributeValue.entity');
    });
    each('suggestions', (r) => {
      const type = String(r.type);
      if (type.startsWith('custom:')) {
        ref(type.slice('custom:'.length), idsOf('storySchemaFields'), 'suggestion.custom');
      }
    });
    each('chapterAnchors', (r) => {
      ref(r.chapterId, idsOf('chapters'), 'anchor.chapter');
      ref(r.startSceneId, idsOf('scenes'), 'anchor.start');
      ref(r.endSceneId, idsOf('scenes'), 'anchor.end');
    });
    each('storySketches', (r) => ref(r.coverGalleryId, idsOf('galleryItems'), 'sketch.cover'));
    each('scenePages', (r) => {
      ref(r.sceneId, idsOf('scenes'), 'scenePage.scene');
      ref(r.sketchId, idsOf('storySketches'), 'scenePage.sketch');
      ref(r.galleryId, idsOf('galleryItems'), 'scenePage.gallery');
    });
    each('sceneMusic', (r) => {
      ref(r.sceneId, idsOf('scenes'), 'sceneMusic.scene');
      ref(r.songId, idsOf('songs'), 'sceneMusic.song');
    });
    each('seeAlsoRelations', (r) => {
      poly(r.entityAType, r.entityAId, 'seeAlso.A');
      poly(r.entityBType, r.entityBId, 'seeAlso.B');
    });
    each('comments', (r) => {
      poly(r.entityType, r.entityId, 'comment.entity');
      ref(r.fieldId, idsOf('storySchemaFields'), 'comment.field');
    });
    each('statStrengths', (r) => ref(r.statId, idsOf('stats'), 'strength.stat'));
    each('modes', (r) => ref(r.characterId, idsOf('characters'), 'mode.character'));
    each('statRelations', (r) => {
      ref(r.characterId, idsOf('characters'), 'statRelation.character');
      ref(r.statId, idsOf('stats'), 'statRelation.stat');
      ref(r.modeId, idsOf('modes'), 'statRelation.mode');
    });
    each('favorites', (r) => poly(r.entityType, r.entityId, 'favorite.entity'));
  }

  it.each(['cinderella', 'alice-in-wonderland'])(
    'imports the %s example fresh and exports a self-consistent package',
    async (slug) => {
      const source = JSON.parse(
        readFileSync(
          fileURLToPath(
            new URL(
              `../../../client/src/content/example-stories/content/${slug}/en.json`,
              import.meta.url,
            ),
          ),
          'utf8',
        ),
      ) as Record<string, unknown>;

      const importedId = await service.importStory(importerId, source);
      const exported = (await service.exportStory(importedId, importerId)) as unknown as Record<
        string,
        unknown
      >;

      for (const [key, value] of Object.entries(source)) {
        if (Array.isArray(value)) {
          expect(exported[key], `count of ${key}`).toHaveLength(value.length);
        }
      }
      assertReferencesResolve(exported);
    },
  );
});
