import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

export const CharacterSceneSchema = z.object({
  id: UlidSchema,
  characterId: UlidSchema,
  storyId: UlidSchema,
  sceneId: UlidSchema,
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateCharacterSceneDataSchema = CharacterSceneSchema.omit(ROW_ENVELOPE_OMIT).extend({
  characterId: UlidSchema.min(1, 'Character ID cannot be empty'),
  sceneId: UlidSchema.min(1, 'Scene ID cannot be empty'),
});

export const PartialCharacterSceneSchema = CreateCharacterSceneDataSchema.partial();

export type CreateCharacterSceneDataType = z.infer<typeof CreateCharacterSceneDataSchema>;
export type CharacterSceneType = z.infer<typeof CharacterSceneSchema>;
export type PartialCharacterSceneType = z.infer<typeof PartialCharacterSceneSchema>;
