import { z } from 'zod';
import { MAX_MANUSCRIPT_BYTES } from '../compile/manuscriptContracts';
import { ReaderLabelsSchema } from './storyReader';

/**
 * The compiled story document: the reading model of the online reader as a
 * standalone artifact the app can read natively (no HTML, no script), plus
 * its page pictures as separate media entries. Zip layout mirrors the story
 * package: `document.json` + `media/<id>.<ext>`, stored uncompressed.
 * See `docs/legacy/reader_document_plan.md`.
 */

export const STORY_DOCUMENT_ENTRY = 'document.json';
export const STORY_DOCUMENT_MEDIA_PREFIX = 'media/';
export const MAX_STORY_DOCUMENT_BYTES = MAX_MANUSCRIPT_BYTES;
export const MAX_STORY_DOCUMENT_JSON_BYTES = 16 * 1024 * 1024;
export const MAX_STORY_DOCUMENT_MEDIA_BYTES = 25 * 1024 * 1024;
export const MAX_STORY_DOCUMENT_IMAGE_PIXELS = 40_000_000;

export const StoryDocumentSpanSchema = z.object({
  text: z.string(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  strikethrough: z.boolean().optional(),
});
export type StoryDocumentSpan = z.infer<typeof StoryDocumentSpanSchema>;

export const StoryDocumentBlockSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('paragraph'), spans: z.array(StoryDocumentSpanSchema) }),
  z.object({ kind: z.literal('bullet'), spans: z.array(StoryDocumentSpanSchema) }),
  z.object({
    kind: z.literal('ordered'),
    index: z.number().int(),
    spans: z.array(StoryDocumentSpanSchema),
  }),
  z.object({
    kind: z.literal('page'),
    id: z.string(),
    label: z.string(),
    number: z.number().int(),
    spread: z.boolean(),
    text: z.array(z.string()),
    mediaId: z.string().nullable(),
    placeholder: z.string(),
  }),
]);
export type StoryDocumentBlock = z.infer<typeof StoryDocumentBlockSchema>;

const effectSchema = z.object({
  effectType: z.string(),
  itemId: z.string().nullable(),
  triggerName: z.string().nullable(),
});

export const StoryDocumentMediaSchema = z.object({
  id: z.string().min(1),
  file: z.string().min(1),
  mimeType: z.enum(['image/png', 'image/jpeg']),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type StoryDocumentMedia = z.infer<typeof StoryDocumentMediaSchema>;

export const StoryDocumentSceneSchema = z.object({
  id: z.string().min(1),
  number: z.number().int(),
  name: z.string(),
  chapterId: z.string().nullable(),
  blocks: z.array(StoryDocumentBlockSchema),
  choices: z.array(z.object({ i: z.string(), text: z.string(), to: z.string().nullable() })),
  effects: z.array(effectSchema),
});
export type StoryDocumentScene = z.infer<typeof StoryDocumentSceneSchema>;

export const StoryDocumentSchema = z.object({
  version: z.literal(1),
  kind: z.enum(['linear', 'branching']),
  title: z.string(),
  author: z.string().nullable(),
  language: z.string(),
  /** Whether scene names are shown while reading. Absent on documents compiled before the flag existed, when names were always shown. */
  showSceneNames: z.boolean().optional(),
  labels: ReaderLabelsSchema,
  start: z.object({
    prompt: z.string().nullable(),
    options: z.array(z.object({ text: z.string(), to: z.string() })),
  }),
  chapters: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      number: z.number().int().nullable(),
    }),
  ),
  scenes: z.array(StoryDocumentSceneSchema),
  choiceRules: z.record(
    z.string(),
    z.array(
      z.object({
        combinator: z.enum(['AND', 'OR']),
        checks: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
      }),
    ),
  ),
  choiceEffects: z.record(z.string(), z.array(effectSchema)),
  items: z.record(z.string(), z.string()),
  cover: z.string().nullable(),
  media: z.array(StoryDocumentMediaSchema),
});
export type StoryDocument = z.infer<typeof StoryDocumentSchema>;

export type CompiledStoryDocumentMedia = {
  id: string;
  mimeType: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
  bytes: Uint8Array;
};

export type StoryDocumentReadErrorReason =
  | 'unreadable'
  | 'invalid_format'
  | 'unsupported_version'
  | 'too_large';

/** A portable error for bytes that are not a readable compiled story document. */
export class StoryDocumentReadError extends Error {
  constructor(
    readonly reason: StoryDocumentReadErrorReason,
    message: string,
  ) {
    super(message);
    this.name = 'StoryDocumentReadError';
  }
}
