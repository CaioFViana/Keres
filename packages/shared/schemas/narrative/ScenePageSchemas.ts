import { z } from 'zod';
import { SCENE_PAGE_FITS } from '../../entities/narrative/ScenePage';
import { isValidRank } from '../../rules/rank';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const ScenePageFitSchema = z.enum(SCENE_PAGE_FITS);

/** Longest text a page carries: a page of script, not a chapter. */
export const MAX_SCENE_PAGE_TEXT_LENGTH = 10_000;

/**
 * The stored row. Both media may be null: a page whose Sketch or Gallery medium was removed keeps
 * its text and waits for another image (see `ScenePage`).
 */
export const ScenePageSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  sceneId: UlidSchema,
  rank: z.string().refine(isValidRank, 'Not a valid rank.'),
  sketchId: UlidSchema.nullable(),
  galleryId: UlidSchema.nullable(),
  fit: ScenePageFitSchema.default('contain'),
  spread: z.boolean().default(false),
  text: z.string().max(MAX_SCENE_PAGE_TEXT_LENGTH).nullable().default(null),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

const ScenePageBaseData = ScenePageSchema.omit(ROW_ENVELOPE_OMIT);

/** A new page has exactly one image: a Sketch or a Gallery medium, never both and never neither. */
export const CreateScenePageDataSchema = ScenePageBaseData.refine(
  (data) => (data.sketchId === null) !== (data.galleryId === null),
  { message: 'A page needs exactly one of a sketch and a gallery medium.', path: ['sketchId'] },
);

export const PartialScenePageSchema = ScenePageBaseData.partial();

export type CreateScenePageDataType = z.infer<typeof CreateScenePageDataSchema>;
export type ScenePageType = z.infer<typeof ScenePageSchema>;
