import { z } from 'zod';
import { LOCATION_INT_EXT } from '../../entities/narrative/Location';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const LocationIntExtSchema = z.enum(LOCATION_INT_EXT);

export const LocationSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  name: z.string(),
  description: z.string().nullable(),
  climate: z.string().nullable(),
  culture: z.string().nullable(),
  politics: z.string().nullable(),
  // Optional with a default so rows and operations from before it still parse.
  intExt: LocationIntExtSchema.nullable().default(null),
  isFavorite: z.boolean(),
  extraNotes: z.string().nullable(),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateLocationDataSchema = LocationSchema.omit(ROW_ENVELOPE_OMIT).extend({
  name: z.string().min(1, 'Location name cannot be empty'),
  isFavorite: z.boolean().default(false),
});

export const PartialLocationSchema = CreateLocationDataSchema.partial();

export type CreateLocationDataType = z.infer<typeof CreateLocationDataSchema>;
export type LocationType = z.infer<typeof LocationSchema>;
export type PartialLocationType = z.infer<typeof PartialLocationSchema>;
