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
 * The story itself always starts unfavourited on install/import — both in its column and in
 * the favourite rows, since outside `global` mode the row is the flag the reader consults.
 * Everything else in the file - the other favourite rows and entities' flags - clones as-is.
 */
describe('cloneExampleStoryForInstall favourites', () => {
  it('hard-codes the story itself as not favourite', () => {
    const source = sourceWithFavoritedStory();
    const cloned = cloneExampleStoryForInstall(source, USER_ID);

    expect(source.story.isFavorite).toBe(true);
    expect(cloned.story.isFavorite).toBe(false);
  });

  it('drops the favourite rows of the story itself and keeps every other row as it is', () => {
    const source = sourceWithFavoritedStory();
    const cloned = cloneExampleStoryForInstall(source, USER_ID);

    const sourceStoryRows = (source.favorites ?? []).filter(
      (favorite) => favorite.entityType === 'Story',
    );
    expect(sourceStoryRows.length).toBeGreaterThan(0);
    expect(cloned.favorites).toHaveLength((source.favorites?.length ?? 0) - sourceStoryRows.length);
    expect(
      cloned.favorites?.some(
        (favorite) => favorite.entityType === 'Story' && favorite.entityId === cloned.story.id,
      ),
    ).toBe(false);
    expect(cloned.favorites?.every((favorite) => favorite.userId === USER_ID)).toBe(true);
    expect(favouriteFlagCount(cloned.characters)).toBe(favouriteFlagCount(source.characters));
    expect(favouriteFlagCount(cloned.scenes)).toBe(favouriteFlagCount(source.scenes));
    expect(favouriteFlagCount(source.characters)).toBeGreaterThan(0);
    const keptTypes = new Set((cloned.favorites ?? []).map((favorite) => favorite.entityType));
    expect(keptTypes.has('Character')).toBe(true);
    expect(keptTypes.has('Scene')).toBe(true);
  });

  it('starts unfavourited even when the file favourite is only the story row (individual mode)', () => {
    const source = exampleExport();
    expect(source.story.isFavorite).toBe(false);
    expect(source.story.favoriteBehavior).toBe('individual');
    expect(
      (source.favorites ?? []).some(
        (favorite) => favorite.entityType === 'Story' && favorite.entityId === source.story.id,
      ),
    ).toBe(true);

    const cloned = cloneExampleStoryForInstall(source, USER_ID);

    expect(cloned.story.isFavorite).toBe(false);
    expect(
      cloned.favorites?.some(
        (favorite) => favorite.entityType === 'Story' && favorite.entityId === cloned.story.id,
      ),
    ).toBe(false);
  });

  it('remaps item current owners to the cloned characters', () => {
    const source = exampleExport();
    const ownedInSource = (source.items ?? []).filter((item) => item.characterOwnerId);
    expect(ownedInSource.length).toBeGreaterThan(0);

    const cloned = cloneExampleStoryForInstall(source, USER_ID);
    const clonedCharacterIds = new Set(cloned.characters.map((character) => character.id));
    expect(cloned.items).toHaveLength(source.items?.length ?? 0);
    for (const item of cloned.items ?? []) {
      if (item.characterOwnerId) {
        expect(clonedCharacterIds.has(item.characterOwnerId)).toBe(true);
        expect(item.characterOwnerId).not.toBe(ownedInSource[0]?.characterOwnerId);
      }
    }
  });

  it('remaps the field embedded in a custom suggestion type', () => {
    const source = exampleExport();
    const sourceCustom = (source.suggestions ?? []).filter((suggestion) =>
      suggestion.type.startsWith('custom:'),
    );
    expect(sourceCustom.length).toBeGreaterThan(0);

    const cloned = cloneExampleStoryForInstall(source, USER_ID);
    const clonedFieldIds = new Set((cloned.storySchemaFields ?? []).map((field) => field.id));
    for (const original of sourceCustom) {
      const copy = (cloned.suggestions ?? []).find(
        (suggestion) =>
          suggestion.value === original.value && suggestion.type.startsWith('custom:'),
      );
      expect(copy).toBeTruthy();
      const clonedFieldId = copy!.type.slice('custom:'.length);
      expect(clonedFieldIds.has(clonedFieldId)).toBe(true);
      expect(clonedFieldId).not.toBe(original.type.slice('custom:'.length));
    }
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
