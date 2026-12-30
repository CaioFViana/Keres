import { z } from 'zod';
import { SEE_ALSO_ENTITY_TYPES } from '../../metadata/SeeAlsoEntityType';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const SeeAlsoEntityTypeSchema = z.enum(SEE_ALSO_ENTITY_TYPES);

export const SeeAlsoRelationSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  entityAType: SeeAlsoEntityTypeSchema,
  entityAId: UlidSchema,
  entityBType: SeeAlsoEntityTypeSchema,
  entityBId: UlidSchema,
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateSeeAlsoRelationDataSchema = SeeAlsoRelationSchema.omit(ROW_ENVELOPE_OMIT)
  .extend({
    entityAId: UlidSchema.min(1, 'Entity A ID cannot be empty'),
    entityBId: UlidSchema.min(1, 'Entity B ID cannot be empty'),
  })
  .refine((data) => !(data.entityAType === data.entityBType && data.entityAId === data.entityBId), {
    message: 'An entity cannot be See-Also-linked to itself.',
    path: ['entityBId'],
  });

export const PartialSeeAlsoRelationSchema = SeeAlsoRelationSchema.omit(ROW_ENVELOPE_OMIT)
  .partial()
  .refine(
    (data) => {
      if (data.entityAType && data.entityAId && data.entityBType && data.entityBId) {
        return !(data.entityAType === data.entityBType && data.entityAId === data.entityBId);
      }
      return true;
    },
    {
      message: 'An entity cannot be See-Also-linked to itself.',
      path: ['entityBId'],
    },
  );

export type CreateSeeAlsoRelationDataType = z.infer<typeof CreateSeeAlsoRelationDataSchema>;
export type SeeAlsoRelationSchemaType = z.infer<typeof SeeAlsoRelationSchema>;
export type PartialSeeAlsoRelationType = z.infer<typeof PartialSeeAlsoRelationSchema>;
