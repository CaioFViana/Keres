import { z } from 'zod';
import { PLOT_SCENE_NOTE_MAX_LENGTH } from '../../entities/narrative/PlotScene';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

const plotSceneNoteSchema = z
  .string()
  .trim()
  .min(1, 'Plot-scene note cannot be empty')
  .max(
    PLOT_SCENE_NOTE_MAX_LENGTH,
    `Plot-scene note must be ${PLOT_SCENE_NOTE_MAX_LENGTH} characters or fewer`,
  )
  .refine((value) => !/[\r\n]/.test(value), 'Plot-scene note must be a single line');

export const PlotSceneSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  plotId: UlidSchema,
  sceneId: UlidSchema,
  note: plotSceneNoteSchema,
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreatePlotSceneDataSchema = PlotSceneSchema.omit(ROW_ENVELOPE_OMIT);

export const PartialPlotSceneSchema = CreatePlotSceneDataSchema.partial();

export type CreatePlotSceneDataType = z.infer<typeof CreatePlotSceneDataSchema>;
export type PlotSceneType = z.infer<typeof PlotSceneSchema>;
export type PartialPlotSceneType = z.infer<typeof PartialPlotSceneSchema>;
