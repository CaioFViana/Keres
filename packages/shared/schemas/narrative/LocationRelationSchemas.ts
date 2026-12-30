import { z } from 'zod';
import { LOCATION_RELATION_TYPES } from '../../metadata/LocationRelationType';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const LocationRelationSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  locationAId: UlidSchema,
  locationBId: UlidSchema,
  relationType: z.enum(LOCATION_RELATION_TYPES),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateLocationRelationDataSchema = LocationRelationSchema.omit(ROW_ENVELOPE_OMIT)
  .extend({
    locationAId: UlidSchema.min(1, 'Location A ID cannot be empty'),
    locationBId: UlidSchema.min(1, 'Location B ID cannot be empty'),
  })
  .refine((data) => data.locationAId !== data.locationBId, {
    message: 'Location A ID and Location B ID cannot be identical.',
    path: ['locationBId'],
  });

export const PartialLocationRelationSchema = LocationRelationSchema.omit(ROW_ENVELOPE_OMIT)
  .partial()
  .refine(
    (data) => {
      if (data.locationAId && data.locationBId) {
        return data.locationAId !== data.locationBId;
      }
      return true;
    },
    {
      message: 'Location A ID and Location B ID cannot be identical.',
      path: ['locationBId'],
    },
  );

export type CreateLocationRelationDataType = z.infer<typeof CreateLocationRelationDataSchema>;
export type LocationRelationSchemaType = z.infer<typeof LocationRelationSchema>;
export type PartialLocationRelationType = z.infer<typeof PartialLocationRelationSchema>;
