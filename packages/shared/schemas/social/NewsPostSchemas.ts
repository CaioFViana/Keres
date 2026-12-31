import { z } from 'zod';
import {
  NEWS_POST_ATTACHMENTS_MAX,
  NEWS_POST_BODY_MAX_LENGTH,
  NEWS_POST_CAPTION_MAX_LENGTH,
  NEWS_POST_KINDS,
  NEWS_POST_STATUSES,
  NEWS_POST_TITLE_MAX_LENGTH,
  POST_REACTIONS,
  type PostReaction,
} from '../../metadata/NewsPosts';
import { UlidSchema } from '../sync/SyncSchemas';

/** The largest page a post feed hands out in one answer. */
export const NEWS_POST_PAGE_MAX = 100;

const MEDIA_HASH = z.string().regex(/^[a-f0-9]{32}$/, 'A media hash is 32 lowercase hex digits.');

/** The most authors or stories one feed filter may name. */
export const NEWS_POST_FILTER_MAX = 50;

const FILTER_ITEM = z.string().trim().min(1).max(100);

/** A comma-separated query value (`author=ana,bob`) as a list; a repeated key arrives as an array and is kept. */
const commaSeparatedList = z.preprocess((value) => {
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value.map((entry) => (typeof entry === 'string' ? entry.trim() : entry)).filter(Boolean);
  }
  return value;
}, z.array(FILTER_ITEM).max(NEWS_POST_FILTER_MAX).optional());

/**
 * The query of the public feeds and of "my posts": a page, newest published first, and the
 * Timeline's own narrowing - by author usernames, by marked story ids, or to the viewer's
 * favorites. Every group that is present widens the answer (a post matches when it is by a
 * named author, or marks a named story, or is favorited); together they are one OR.
 */
export const NewsPostPageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(NEWS_POST_PAGE_MAX).optional(),
  offset: z.coerce.number().int().min(0).default(0),
  authors: commaSeparatedList,
  stories: commaSeparatedList,
  posts: commaSeparatedList,
  favoritesOnly: z.preprocess(
    (value) => (value === 'true' ? true : value === 'false' ? false : value),
    z.boolean().optional(),
  ),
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

/**
 * Setting one Timeline favorite: an author (by username, unique on the server) or a story (by
 * id), and whether it is favorited now. Absolute, never a toggle: the app ports its device-local
 * favorites to the account on sign-in, and a toggle there would undo the ones the server already holds.
 */
export const TimelineFavoriteAuthorInputSchema = z.object({
  username: FILTER_ITEM,
  favorite: z.boolean(),
});
export type TimelineFavoriteAuthorInput = z.infer<typeof TimelineFavoriteAuthorInputSchema>;

export const TimelineFavoriteStoryInputSchema = z.object({
  storyId: FILTER_ITEM,
  favorite: z.boolean(),
});
export type TimelineFavoriteStoryInput = z.infer<typeof TimelineFavoriteStoryInputSchema>;

export const TimelineFavoritePostInputSchema = z.object({
  postId: FILTER_ITEM,
  favorite: z.boolean(),
});
export type TimelineFavoritePostInput = z.infer<typeof TimelineFavoritePostInputSchema>;

/** The moderator's hide switch: hidden means on the record and out of every public feed. */
export const NewsPostModerationSchema = z.object({
  hidden: z.boolean(),
});
export type NewsPostModerationInput = z.infer<typeof NewsPostModerationSchema>;

/**
 * The wire shape of a news post as the public feeds hand it out (`GET /api/public/news` and
 * `/api/public/news/:id`): the landing parses every answer against these schemas, so the page
 * reads the contract from the same place the server writes it. Tolerant of older servers the
 * way the landing always was: reaction
 * counts arrive partial and read as zero, and `favoritesCount` is absent unless the viewer may
 * see it.
 */
export const PublicNewsAttachmentSchema = z.object({
  hash: z.string(),
  caption: z.string().nullable(),
});
export type PublicNewsAttachment = z.infer<typeof PublicNewsAttachmentSchema>;

/** Every reaction present as a key, so a row never reads a count that is not there. */
export const PublicNewsReactionCountsSchema = z
  .partialRecord(z.enum(POST_REACTIONS), z.number())
  .transform(
    (counts) =>
      Object.fromEntries(
        POST_REACTIONS.map((reaction) => [reaction, counts[reaction] ?? 0]),
      ) as Record<PostReaction, number>,
  );
export type PublicNewsReactionCounts = z.infer<typeof PublicNewsReactionCountsSchema>;

export const PublicNewsPostSchema = z.object({
  id: UlidSchema,
  title: z.string(),
  excerpt: z.string(),
  isNsfw: z.boolean(),
  publishedAt: z.string(),
  updatedAt: z.string(),
  isEdited: z.boolean(),
  author: z.object({ username: z.string(), tag: z.string(), isAdmin: z.boolean() }),
  cover: PublicNewsAttachmentSchema.nullable(),
  referencedStory: z
    .object({ storyId: UlidSchema, title: z.string(), linkable: z.boolean() })
    .nullable(),
  reactions: z.object({ counts: PublicNewsReactionCountsSchema, total: z.number() }),
  /** Absent unless this viewer may see the post's favourites total. */
  favoritesCount: z.number().int().nonnegative().optional(),
});
export type PublicNewsPost = z.infer<typeof PublicNewsPostSchema>;

export const PublicNewsPostDetailSchema = PublicNewsPostSchema.extend({
  body: z.string(),
  attachments: z.array(PublicNewsAttachmentSchema),
});
export type PublicNewsPostDetail = z.infer<typeof PublicNewsPostDetailSchema>;
