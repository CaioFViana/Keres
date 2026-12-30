import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const CharacterRelationSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  character1Id: UlidSchema,
  character2Id: UlidSchema,
  relationType: z.string().min(1, 'Relation type cannot be empty'),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateCharacterRelationDataSchema = CharacterRelationSchema.omit(ROW_ENVELOPE_OMIT)
  .extend({
    character1Id: UlidSchema.min(1, 'Character 1 ID cannot be empty'),
    character2Id: UlidSchema.min(1, 'Character 2 ID cannot be empty'),
    relationType: z.string().min(1, 'Relation type cannot be empty'),
  })
  .refine((data) => data.character1Id !== data.character2Id, {
    message: 'Character 1 ID and Character 2 ID cannot be identical.',
    path: ['character2Id'], // This will associate the error with character2Id field
  });

export const PartialCharacterRelationSchema = CharacterRelationSchema.omit(ROW_ENVELOPE_OMIT)
  .partial()
  .refine(
    (data) => {
      if (data.character1Id && data.character2Id) {
        return data.character1Id !== data.character2Id;
      }
      return true;
    },
    {
      message: 'Character 1 ID and Character 2 ID cannot be identical.',
      path: ['character2Id'],
    },
  );

export type CreateCharacterRelationDataType = z.infer<typeof CreateCharacterRelationDataSchema>;
export type CharacterRelationType = z.infer<typeof CharacterRelationSchema>;
export type PartialCharacterRelationType = z.infer<typeof PartialCharacterRelationSchema>;
