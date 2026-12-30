import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const PlotSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  name: z.string(),
  details: z.string().nullable(),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreatePlotDataSchema = PlotSchema.omit(ROW_ENVELOPE_OMIT).extend({
  name: z.string().trim().min(1, 'Plot name cannot be empty'),
});

export const PartialPlotSchema = CreatePlotDataSchema.partial();

export type CreatePlotDataType = z.infer<typeof CreatePlotDataSchema>;
export type PlotType = z.infer<typeof PlotSchema>;
export type PartialPlotType = z.infer<typeof PartialPlotSchema>;
