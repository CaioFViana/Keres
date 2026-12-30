import { describe, expect, it } from 'vitest';
import { rankBetween } from '../../../rules/rank';
import {
  CreateScenePageDataSchema,
  MAX_SCENE_PAGE_TEXT_LENGTH,
  PartialScenePageSchema,
  ScenePageSchema,
} from '../../../schemas/narrative/ScenePageSchemas';

const rank = rankBetween(null, null);
const base = { sceneId: '01ARZ3NDEKTSV4RRFFQ69G5F05', rank, fit: 'contain' as const, text: null };

describe('ScenePage schemas', () => {
  it('makes a page from a sketch or from a gallery medium, never both and never neither', () => {
    expect(
      CreateScenePageDataSchema.safeParse({
        ...base,
        sketchId: '01ARZ3NDEKTSV4RRFFQ69G5F25',
        galleryId: null,
      }).success,
    ).toBe(true);
    expect(
      CreateScenePageDataSchema.safeParse({
        ...base,
        sketchId: null,
        galleryId: '01ARZ3NDEKTSV4RRFFQ69G5F23',
      }).success,
    ).toBe(true);
    expect(
      CreateScenePageDataSchema.safeParse({
        ...base,
        sketchId: '01ARZ3NDEKTSV4RRFFQ69G5F25',
        galleryId: '01ARZ3NDEKTSV4RRFFQ69G5F23',
      }).success,
    ).toBe(false);
    expect(
      CreateScenePageDataSchema.safeParse({ ...base, sketchId: null, galleryId: null }).success,
    ).toBe(false);
  });

  it('defaults the fit to contain and the text to nothing', () => {
    const parsed = CreateScenePageDataSchema.parse({
      sceneId: '01ARZ3NDEKTSV4RRFFQ69G5F05',
      rank,
      sketchId: '01ARZ3NDEKTSV4RRFFQ69G5F25',
      galleryId: null,
    });

    expect(parsed).toMatchObject({ fit: 'contain', text: null });
  });

  it('refuses a rank it did not make, an unknown fit and a page of text too long', () => {
    const page = { ...base, sketchId: '01ARZ3NDEKTSV4RRFFQ69G5F25', galleryId: null };

    expect(CreateScenePageDataSchema.safeParse({ ...page, rank: 'not a rank!' }).success).toBe(
      false,
    );
    expect(CreateScenePageDataSchema.safeParse({ ...page, fit: 'stretch' }).success).toBe(false);
    expect(
      CreateScenePageDataSchema.safeParse({
        ...page,
        text: 'x'.repeat(MAX_SCENE_PAGE_TEXT_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it('lets a stored page keep its text after its image is gone', () => {
    const row = ScenePageSchema.parse({
      id: '01ARZ3NDEKTSV4RRFFQ69G5F26',
      storyId: '01ARZ3NDEKTSV4RRFFQ69G5F21',
      ...base,
      sketchId: null,
      galleryId: null,
      text: 'Panel 1: she waits.',
      createdAt: new Date(),
      updatedAt: new Date(),
      version: 3,
      isDeleted: false,
      deletedAt: null,
    });

    expect(row.text).toBe('Panel 1: she waits.');
  });

  it('accepts a change of one field at a time', () => {
    // The sync handlers keep only the keys a change names, so the defaults here never reach a row.
    expect(PartialScenePageSchema.parse({ fit: 'cover' })).toMatchObject({ fit: 'cover' });
    expect(PartialScenePageSchema.parse({ text: 'New.' })).toMatchObject({ text: 'New.' });
    expect(PartialScenePageSchema.safeParse({ fit: 'stretch' }).success).toBe(false);
  });
});
