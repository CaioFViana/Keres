import type { FullStoryExportType } from '@keres/shared';
import { cloneExampleStoryForInstall } from '@/src/content/example-stories/cloneExampleStory';
import cinderella from '@/src/content/example-stories/content/cinderella/en.json';

const USER_ID = '01ARZ3NDEKTSV4RRFFQ69G5FUS';

function exampleExport(): FullStoryExportType {
  return structuredClone(cinderella) as unknown as FullStoryExportType;
}

/** The bundled example with its story flagged favourite, as an exported story might be. */
function sourceWithFavoritedStory(): FullStoryExportType {
  const source = exampleExport();
  source.story.isFavorite = true;
  return source;
}

function favouriteFlagCount(rows: readonly { isFavorite?: boolean }[]): number {
  return rows.filter((row) => row.isFavorite === true).length;
}

/**
 * Only the story object itself is hard-coded unfavourited on install/import. Everything else
 * in the file - favourite rows and the other entities' flags included - clones as-is.
 */
describe('cloneExampleStoryForInstall favourites', () => {
  it('hard-codes the story itself as not favourite', () => {
    const source = sourceWithFavoritedStory();
    const cloned = cloneExampleStoryForInstall(source, USER_ID);

    expect(source.story.isFavorite).toBe(true);
    expect(cloned.story.isFavorite).toBe(false);
  });

  it('keeps the favourite rows and the other flags as they are in the file', () => {
    const source = sourceWithFavoritedStory();
    const cloned = cloneExampleStoryForInstall(source, USER_ID);

    expect(cloned.favorites).toHaveLength(source.favorites?.length ?? 0);
    expect(cloned.favorites?.every((favorite) => favorite.userId === USER_ID)).toBe(true);
    expect(favouriteFlagCount(cloned.characters)).toBe(favouriteFlagCount(source.characters));
    expect(favouriteFlagCount(cloned.scenes)).toBe(favouriteFlagCount(source.scenes));
    expect(favouriteFlagCount(source.characters)).toBeGreaterThan(0);
  });

  it('still remaps the rest of the story', () => {
    const source = exampleExport();
    const cloned = cloneExampleStoryForInstall(source, USER_ID);

    expect(cloned.story.id).not.toBe(source.story.id);
    expect(cloned.story.userId).toBe(USER_ID);
    expect(cloned.characters.length).toBe(source.characters.length);
    expect(cloned.characters[0]?.storyId).toBe(cloned.story.id);
  });
});
