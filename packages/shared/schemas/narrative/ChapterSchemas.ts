import { z } from 'zod';
import { RANK_FIELD_MAX, RankFieldSchema } from './RankSchemas';
import { CHAPTER_TYPES, DEFAULT_CHAPTER_TYPE } from '../../metadata/ChapterType';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const ChapterSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  name: z.string(),
  index: z.number().int().min(1, 'Index must be a positive integer starting from 1'),
  /** The container's place among those of its kind (see `SceneSchema.rank`). */
  rank: z.string().max(RANK_FIELD_MAX).default(''),
  /**
   * Chapter or event. Defaulted rather than required because every row written before this existed
   * has no value for it, and every one of those is a chapter.
   */
  type: z.enum(CHAPTER_TYPES).default(DEFAULT_CHAPTER_TYPE),
  summary: z.string().nullable(),
  isFavorite: z.boolean(),
  extraNotes: z.string().nullable(),
  /**
   * The Arc this container belongs to. Optional in the row so packages written before Arcs remain
   * importable; after migration every live chapter/event has one.
   */
  arcId: UlidSchema.nullable().optional(),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateChapterDataSchema = ChapterSchema.omit(ROW_ENVELOPE_OMIT).extend({
  name: z.string().min(1, 'Chapter name cannot be empty'),
  index: z.number().int().min(1, 'Index must be a positive integer starting from 1'),
  type: z.enum(CHAPTER_TYPES).default(DEFAULT_CHAPTER_TYPE),
  // Optional with no default, like `CreateSceneDataSchema.rank`.
  rank: RankFieldSchema.optional(),
  isFavorite: z.boolean().default(false),
});

export const PartialChapterSchema = CreateChapterDataSchema.partial();

export type CreateChapterDataType = z.infer<typeof CreateChapterDataSchema>;
/** The row. Named `...Row` because `ChapterType` is the chapter-or-event discriminator. */
export type ChapterRowType = z.infer<typeof ChapterSchema>;
export type PartialChapterType = z.infer<typeof PartialChapterSchema>;
