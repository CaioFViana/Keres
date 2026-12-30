import { z } from 'zod';
import { PAGE_FORMATS } from '../../manuscript/compile/pageFormat';
import { ARC_MEDIUMS } from '../../metadata/ArcMedium';
import { StoryVocabularySchema } from './StorySchemas';
import { UlidSchema } from '../sync/SyncSchemas';

export const ArcMediumSchema = z.enum(ARC_MEDIUMS);
export const PageFormatSchema = z.enum(PAGE_FORMATS);

// Optional with a default so exports and operations written before these fields still parse
// (the format version only moves in an official release).
export const StoryArcSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  title: z.string().trim().min(1).max(120),
  description: z.string().nullable(),
  sortOrder: z.number().int().min(0),
  color: z.string().nullable(),
  icon: z.string().nullable(),
  themeOverride: z.string().nullable(),
  medium: ArcMediumSchema.default('generic'),
  vocabulary: StoryVocabularySchema.nullable().default(null),
  author: z.string().trim().max(120).nullable().default(null),
  coverGalleryId: UlidSchema.nullable().default(null),
  pageFormat: PageFormatSchema.nullable().default(null),
  isDefault: z.boolean(),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateStoryArcDataSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().nullable().default(null),
  sortOrder: z.number().int().min(0).optional(),
  color: z.string().nullable().default(null),
  icon: z.string().nullable().default(null),
  themeOverride: z.string().nullable().default(null),
  medium: ArcMediumSchema.default('generic'),
  vocabulary: StoryVocabularySchema.nullable().default(null),
  author: z.string().trim().max(120).nullable().default(null),
  coverGalleryId: UlidSchema.nullable().default(null),
  pageFormat: PageFormatSchema.nullable().default(null),
  isDefault: z.boolean().default(false),
});

export const PartialStoryArcSchema = CreateStoryArcDataSchema.partial();

export type CreateStoryArcDataType = z.infer<typeof CreateStoryArcDataSchema>;
export type StoryArcRowType = z.infer<typeof StoryArcSchema>;
export type PartialStoryArcType = z.infer<typeof PartialStoryArcSchema>;
