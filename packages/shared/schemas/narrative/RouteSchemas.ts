import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const RouteSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  name: z.string(),
  details: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  version: z.number(),
  isDeleted: z.boolean(),
  deletedAt: z.coerce.date().nullable(),
});

export const CreateRouteDataSchema = RouteSchema.omit(ROW_ENVELOPE_OMIT).extend({
  name: z.string().trim().min(1, 'Route name cannot be empty'),
});

export const PartialRouteSchema = CreateRouteDataSchema.partial();
export type CreateRouteDataType = z.infer<typeof CreateRouteDataSchema>;
export type RouteType = z.infer<typeof RouteSchema>;

export const RouteStepSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  routeId: UlidSchema,
  position: z.number().int().positive(),
  sceneId: UlidSchema,
  selectedChoiceId: UlidSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  version: z.number(),
  isDeleted: z.boolean(),
  deletedAt: z.coerce.date().nullable(),
});

export const CreateRouteStepDataSchema = RouteStepSchema.omit(ROW_ENVELOPE_OMIT);
export const PartialRouteStepSchema = CreateRouteStepDataSchema.partial();
export type CreateRouteStepDataType = z.infer<typeof CreateRouteStepDataSchema>;
export type RouteStepType = z.infer<typeof RouteStepSchema>;
