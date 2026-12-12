/**
 * The closed vocabulary of the News and Timeline posts.
 *
 * A post belongs to one of two collections on the same model: `official` (written by an
 * administrator, shown on the landing and in the showcase's News tab) and `user` (written from
 * the app, shown on the Timeline). Reacting is likewise a closed set: the database stores only
 * the value below, never the rendered symbol, so the symbols can change without a migration.
 */

export const NEWS_POST_KINDS = ['official', 'user'] as const;
export type NewsPostKind = (typeof NEWS_POST_KINDS)[number];

export const NEWS_POST_STATUSES = ['draft', 'published'] as const;
export type NewsPostStatus = (typeof NEWS_POST_STATUSES)[number];

/** One value per emote a post may receive. Reacting again with another value replaces it; the same value removes it. */
export const POST_REACTIONS = ['like', 'love', 'fire', 'applause', 'wow', 'joy'] as const;
export type PostReaction = (typeof POST_REACTIONS)[number];

/** The default drawing of each reaction. Screens resolve the symbol here and never store it. */
export const POST_REACTION_SYMBOLS: Record<PostReaction, string> = {
  like: '\u{1F44D}',
  love: '\u2764\uFE0F',
  fire: '\u{1F525}',
  applause: '\u{1F44F}',
  wow: '\u{1F92F}',
  joy: '\u{1F602}',
};

export const NEWS_POST_TITLE_MAX_LENGTH = 200;
export const NEWS_POST_BODY_MAX_LENGTH = 20_000;
export const NEWS_POST_CAPTION_MAX_LENGTH = 300;
/** A feed card keeps this much of the body, cut at a word boundary. */
export const NEWS_POST_EXCERPT_MAX_LENGTH = 280;
/** A hard ceiling before any plan quota; the plan can only lower it. */
export const NEWS_POST_ATTACHMENTS_MAX = 50;

/**
 * The image formats a post may carry in phase 1. Raster only, and only what a browser draws
 * without a decoder of its own: no SVG (it carries script), no HEIC/HEIF and no video.
 */
export const NEWS_POST_IMAGE_MIME_TYPES: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/bmp',
];

export function isNewsPostImageMimeType(mimeType: string | null | undefined): boolean {
  return !!mimeType && NEWS_POST_IMAGE_MIME_TYPES.includes(mimeType.toLowerCase());
}
