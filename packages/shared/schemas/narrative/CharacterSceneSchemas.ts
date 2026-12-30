import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';

export const CharacterSceneSchema = z.object({
  id: z.string(),
  characterId: z.string(),
  storyId: z.string(),
  sceneId: z.string(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  version: z.number(),
  isDeleted: z.boolean(),
  deletedAt: z.coerce.date().nullable(),
});

export const CreateCharacterSceneDataSchema = CharacterSceneSchema.omit(ROW_ENVELOPE_OMIT).extend({
  characterId: z.string().min(1, 'Character ID cannot be empty'),
  sceneId: z.string().min(1, 'Scene ID cannot be empty'),
});

export const PartialCharacterSceneSchema = CreateCharacterSceneDataSchema.partial();

export type CreateCharacterSceneDataType = z.infer<typeof CreateCharacterSceneDataSchema>;
export type CharacterSceneType = z.infer<typeof CharacterSceneSchema>;
export type PartialCharacterSceneType = z.infer<typeof PartialCharacterSceneSchema>;
