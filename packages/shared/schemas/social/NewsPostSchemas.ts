import { z } from 'zod';
import {
  NEWS_POST_ATTACHMENTS_MAX,
  NEWS_POST_BODY_MAX_LENGTH,
  NEWS_POST_CAPTION_MAX_LENGTH,
  NEWS_POST_KINDS,
  NEWS_POST_STATUSES,
  NEWS_POST_TITLE_MAX_LENGTH,
  POST_REACTIONS,
} from '../../metadata/NewsPosts';

/** The largest page a post feed hands out in one answer. */
export const NEWS_POST_PAGE_MAX = 100;

const MEDIA_HASH = z.string().regex(/^[a-f0-9]{32}$/, 'A media hash is 32 lowercase hex digits.');

/** The query of the public feeds and of "my posts": a page, newest published first. */
export const NewsPostPageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(NEWS_POST_PAGE_MAX).optional(),
  offset: z.coerce.number().int().min(0).default(0),
});
export type NewsPostPageQuery = z.infer<typeof NewsPostPageQuerySchema>;

/** One image a post declares. The bytes are uploaded separately, addressed by `hash`. */
export const NewsPostAttachmentInputSchema = z.object({
  hash: MEDIA_HASH,
  mimeType: z.string().min(1).max(100),
  /** The size the client declares; the server uses the blob's true size once stored. */
  sizeBytes: z.number().int().nonnegative().default(0),
  sortOrder: z.number().int().nonnegative().default(0),
  caption: z.string().trim().max(NEWS_POST_CAPTION_MAX_LENGTH).nullable().optional(),
});
export type NewsPostAttachmentInput = z.infer<typeof NewsPostAttachmentInputSchema>;

/**
 * Creating or editing a draft. The title and body may be empty while it is a draft; publishing is
 * what requires them. `referencedStoryId` must name one of the author's own live stories.
 */
export const NewsPostWriteSchema = z.object({
  title: z.string().trim().max(NEWS_POST_TITLE_MAX_LENGTH).default(''),
  body: z.string().max(NEWS_POST_BODY_MAX_LENGTH).default(''),
  referencedStoryId: z.string().min(1).nullable().optional(),
  isNsfw: z.boolean().default(false),
  attachments: z.array(NewsPostAttachmentInputSchema).max(NEWS_POST_ATTACHMENTS_MAX).default([]),
});
export type NewsPostWriteInput = z.infer<typeof NewsPostWriteSchema>;

/** The panel's filters over both collections, for reading and moderating. */
export const AdminNewsPostListQuerySchema = z.object({
  kind: z.enum(NEWS_POST_KINDS).optional(),
  status: z.enum(NEWS_POST_STATUSES).optional(),
  /** `true` also lists soft-deleted rows (the panel's "show deleted" switch). */
  includeDeleted: z.enum(['true', 'false']).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(NEWS_POST_PAGE_MAX).optional(),
  offset: z.coerce.number().int().min(0).default(0),
});
export type AdminNewsPostListQuery = z.infer<typeof AdminNewsPostListQuerySchema>;

/** A reaction write: the value replaces the viewer's previous one, or removes it when repeated. */
export const NewsPostReactionInputSchema = z.object({
  reaction: z.enum(POST_REACTIONS),
});
export type NewsPostReactionInput = z.infer<typeof NewsPostReactionInputSchema>;

/** The moderator's hide switch: hidden means on the record and out of every public feed. */
export const NewsPostModerationSchema = z.object({
  hidden: z.boolean(),
});
export type NewsPostModerationInput = z.infer<typeof NewsPostModerationSchema>;
