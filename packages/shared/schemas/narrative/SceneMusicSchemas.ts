import { z } from 'zod';
import { SCENE_MUSIC_ROLES } from '../../entities/narrative/SceneMusic';
import { isValidRank } from '../../rules/rank';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const SceneMusicRoleSchema = z.enum(SCENE_MUSIC_ROLES);

/** Longest cue note: a line or two of direction, not a chapter. */
export const MAX_SCENE_MUSIC_CUE_LENGTH = 2_000;
/** Section labels are what the lyrics call them ("Verse 1", "Chorus"). */
export const MAX_SECTION_LABEL_LENGTH = 80;
/** More sections than any song has; the cap exists for the sync payload. */
export const MAX_SCENE_MUSIC_SECTIONS = 40;

const SectionsSchema = z
  .array(z.string().min(1).max(MAX_SECTION_LABEL_LENGTH))
  .max(MAX_SCENE_MUSIC_SECTIONS)
  .nullable();

/**
 * The stored row. Both targets may be null: a link whose Song or Gallery medium was removed keeps its
 * note and waits for another target (see `SceneMusic`).
 */
export const SceneMusicSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  sceneId: UlidSchema,
  rank: z.string().refine(isValidRank, 'Not a valid rank.'),
  songId: UlidSchema.nullable(),
  galleryId: UlidSchema.nullable(),
  role: SceneMusicRoleSchema.default('score'),
  cue: z.string().max(MAX_SCENE_MUSIC_CUE_LENGTH).nullable().default(null),
  sections: SectionsSchema.default(null),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

const SceneMusicBaseData = SceneMusicSchema.omit(ROW_ENVELOPE_OMIT);

/** A new link has exactly one target: a Song or a Gallery medium, never both and never neither. */
export const CreateSceneMusicDataSchema = SceneMusicBaseData.refine(
  (data) => (data.songId === null) !== (data.galleryId === null),
  { message: 'Music needs exactly one of a song and a gallery medium.', path: ['songId'] },
);

export const PartialSceneMusicSchema = SceneMusicBaseData.partial();

export type CreateSceneMusicDataType = z.infer<typeof CreateSceneMusicDataSchema>;
export type SceneMusicType = z.infer<typeof SceneMusicSchema>;
