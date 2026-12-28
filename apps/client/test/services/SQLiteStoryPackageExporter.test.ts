/**
 * @jest-environment node
 */
import * as schema from '@/src/db/schema';
import {
  filterExportRowsByVisibility,
  SQLiteStoryPackageExporter,
} from '@/src/services/storymanagement/packs/story-packages/SQLiteStoryPackageExporter';
import { seedLocalStory, TEST_NOW } from '@/test/helpers/storyTestData';
import { createTestDatabase, type TestDatabase } from '@/test/helpers/testDb';

const exportsBase = {
  createdAt: TEST_NOW,
  updatedAt: TEST_NOW,
  version: 1,
  isDeleted: false,
};

describe('SQLiteStoryPackageExporter visibility', () => {
  let database: TestDatabase;

  beforeEach(async () => {
    database = await createTestDatabase();
  });

  afterEach(async () => {
    await database.close();
  });

  // The export schema validates ULIDs throughout, so seeds use real-format ids (the
  // generic test fixtures' friendly ids would fail the schema before filtering matters).
  const STORY_ID = '01J00000000000000000FRS001';
  const USER_ID = '01J00000000000000000FRU001';
  const CHAR_ALLOWED = '01J00000000000000000FRC001';
  const CHAR_HIDDEN = '01J00000000000000000FRC002';
  const TAG_ID = '01J00000000000000000FRT001';

  const seedCast = async () => {
    await seedLocalStory(database, {
      id: STORY_ID,
      userId: USER_ID,
      capabilities: {
        role: 'custom:role-1',
        epoch: 3,
        read: { Tag: 'none', Character: [CHAR_ALLOWED] },
        write: { Character: true },
      },
    } as never);
    await database.db.insert(schema.characters).values([
      {
        id: CHAR_ALLOWED,
        storyId: STORY_ID,
        userId: USER_ID,
        name: 'Allowed',
        ...exportsBase,
      },
      {
        id: CHAR_HIDDEN,
        storyId: STORY_ID,
        userId: USER_ID,
        name: 'Hidden',
        ...exportsBase,
      },
    ] as never);
    await database.db.insert(schema.tags).values({
      id: TAG_ID,
      storyId: STORY_ID,
      name: 'secret-tag',
      ...exportsBase,
    } as never);
  };

  it('exports only the rows the capability snapshot lets this member read', async () => {
    await seedCast();
    const exported = await new SQLiteStoryPackageExporter(database.db).exportStory(STORY_ID);
    expect(exported.tags).toEqual([]);
    expect(exported.characters.map((row) => row.id)).toEqual([CHAR_ALLOWED]);
  });

  it('exports every live row when the story carries no snapshot', async () => {
    await seedLocalStory(database, { id: STORY_ID, userId: USER_ID } as never);
    await database.db.insert(schema.tags).values({
      id: TAG_ID,
      storyId: STORY_ID,
      name: 'own-tag',
      ...exportsBase,
    } as never);
    const exported = await new SQLiteStoryPackageExporter(database.db).exportStory(STORY_ID);
    expect(exported.tags.map((row) => row.id)).toEqual([TAG_ID]);
  });
});

describe('filterExportRowsByVisibility', () => {
  it('drops rows of a hidden type; scenes stand on their own grant (root kind)', () => {
    const capabilities = {
      role: 'custom:role-1',
      epoch: 1,
      read: { Chapter: 'none', Scene: 'all', Tag: 'none' },
      write: {},
    } as never;
    const rows: Record<string, { id: string; chapterId?: string }[]> = {
      Chapter: [{ id: 'chapter-1' }],
      Scene: [{ id: 'scene-1', chapterId: 'chapter-1' }],
      Tag: [{ id: 'tag-1' }],
      Character: [{ id: 'char-1' }],
    };
    const filtered = filterExportRowsByVisibility(capabilities, 'user-1', rows);
    expect(filtered.Chapter).toEqual([]);
    // Scene is a root: naming a hidden chapter does not hide the scene itself.
    expect(filtered.Scene.map((row) => row.id)).toEqual(['scene-1']);
    expect(filtered.Tag).toEqual([]);
    expect(filtered.Character).toEqual([{ id: 'char-1' }]);
  });

  it('passes rows through untouched without a snapshot', () => {
    const rows = { Tag: [{ id: 'tag-1' }] };
    expect(filterExportRowsByVisibility(null, 'user-1', rows)).toBe(rows);
    expect(filterExportRowsByVisibility(undefined, 'user-1', rows)).toBe(rows);
  });
});
