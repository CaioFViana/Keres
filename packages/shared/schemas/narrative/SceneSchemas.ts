import { z } from 'zod';
import { RANK_FIELD_MAX, RankFieldSchema } from './RankSchemas';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

// PostgreSQL `integer` is the narrowest persistence target; keeping this bound in the shared
// contract prevents a local SQLite value from becoming impossible to synchronize later.
const SceneTimingValueSchema = z
  .number()
  .int('Scene timing must be a whole number')
  .finite('Scene timing must be finite')
  .min(-2147483648)
  .max(2147483647)
  .nullable();

/** Calendar coordinates stay syntactically valid even when a later calendar edit makes them out of bounds. */
const CalendarDateOverrideSchema = z
  .string()
  .regex(/^-?\d{1,}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Use YYYY-MM-DDTHH:mm')
  .nullable()
  .default(null);

/**
 * Max manuscript characters per scene, markdown included. 30k is ~5.000 words - a "very long"
 * chapter by editorial standards (Reedsy/Jericho put standard chapters at 2-4k words), so no
 * legitimate scene hits it; whoever does gets told to split the scene. Enforced here, at the
 * validation boundary both client and API share.
 */
export const MAX_SCENE_BODY_LENGTH = 30000;

export const SceneSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  /**
   * Which container this scene is told in. Null is a fragment: it exists, it is listed under
   * "Unchaptered", and it does not occupy a slot in any chapter's 1..N.
   */
  chapterId: UlidSchema.nullable(),
  /**
   * Where the scene happens, when it happens anywhere in particular.
   *
   * Nullable since format V7: an era, a war, a rumour heard in three cities is a scene with no
   * single place, and requiring one was Keres deciding something about the story on the writer's
   * behalf - see `FEATURE_LANDSCAPE.md` section 2.1.
   */
  locationId: UlidSchema.nullable(),
  name: z.string(),
  index: z.number(),
  /**
   * The scene's place among its chapter's scenes (see `rules/rank.ts`); `index` is derived from
   * it. Defaulted for packages written before ranks: an empty rank takes the one its index implies.
   */
  rank: z.string().max(RANK_FIELD_MAX).default(''),
  summary: z.string().nullable(),
  // Format V11. `.default(null)` like calendarDateOverrideCalendarId below, as a safety net: the
  // V10 -> V11 migration already gives every scene of an older package an explicit `null`.
  body: z.string().max(MAX_SCENE_BODY_LENGTH).nullable().default(null),
  gap: SceneTimingValueSchema,
  gapType: z.string().nullable(),
  calendarDateOverride: CalendarDateOverrideSchema,
  calendarDateOverrideCalendarId: UlidSchema.nullable().default(null),
  duration: SceneTimingValueSchema,
  durationType: z.string().nullable(),
  isFinish: z.boolean(),
  isStart: z.boolean(),

  isFavorite: z.boolean(),
  extraNotes: z.string().nullable(),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateSceneDataSchema = SceneSchema.omit(ROW_ENVELOPE_OMIT).extend({
  name: z.string().min(1, 'Scene name cannot be empty'),
  // 1..N within the chapter, like the chapter index: it is what the API requires when reordering, and
  // accepting 0 here is what left creation and reordering with incompatible contracts.
  index: z.number().int().min(1, 'Index must be a positive integer starting from 1'),
  // Optional, with no default: `.partial()` keeps defaults alive, and an update that says nothing
  // about the place must not move the row. A create without one takes its index's legacy rank.
  rank: RankFieldSchema.optional(),
  isFavorite: z.boolean().default(false),
  isStart: z.boolean().default(false),
  isFinish: z.boolean().default(false),
});

export const PartialSceneSchema = CreateSceneDataSchema.partial();

export type CreateSceneDataType = z.infer<typeof CreateSceneDataSchema>;
export type SceneType = z.infer<typeof SceneSchema>;
export type PartialSceneType = z.infer<typeof PartialSceneSchema>;
