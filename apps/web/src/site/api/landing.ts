import {
  POST_REACTIONS,
  POST_REACTION_SYMBOLS,
  type PostReaction,
} from '@keres/shared/metadata/NewsPosts';
import { z } from 'zod';

/**
 * The landing build's two server calls, against the API that serves the page itself - relative
 * URLs on purpose, so the static bundle adapts to whichever server hosts it.
 *
 * Every answer is validated here against a Zod schema, never cast: what an older or broken
 * server sends becomes a `LandingApiError` (or, where the page can simply do without the answer,
 * the same fallback it already had), not garbage flowing into the components. The schemas mirror
 * `PublicTiersResponseSchema` / `ContactCreateSchema` in `@keres/shared` (this package has no
 * dependency on it); the API integration tests assert the payloads parse against those schemas.
 */

export class LandingApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'LandingApiError';
    this.status = status;
  }
}

/** An answer that arrived but is not what the contract promises. */
function unexpectedAnswer(status: number): LandingApiError {
  return new LandingApiError(status, 'The server answer was not understood.');
}

async function readError(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { message?: unknown };
    if (typeof data.message === 'string' && data.message.length > 0) {
      return data.message;
    }
  } catch {
    // Not JSON - fall through to the status-based message.
  }
  return `Request failed with status ${response.status}`;
}

/** Parses an answer body, or refuses it as not understood. The status rides along for the caller. */
function parseAnswer<T>(schema: z.ZodType<T>, body: unknown, status: number): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw unexpectedAnswer(status);
  return parsed.data;
}

const nullableNumber = z.number().nullable();

const LandingTierSchema = z.object({
  id: z.string(),
  name: z.string(),
  isDefault: z.boolean(),
  priceMonthlyCents: nullableNumber,
  priceYearlyCents: nullableNumber,
  maxStories: nullableNumber,
  maxEntitiesPerStory: nullableNumber,
  maxEntitiesTotal: nullableNumber,
  maxStorageBytesPerStory: nullableNumber,
  maxStorageBytesTotal: nullableNumber,
  maxPublicationsPerDay: nullableNumber,
  /** Absent from servers that predate it; null is unlimited. */
  maxPublishedArcs: nullableNumber.optional(),
  /** Absent from servers that predate it; null is unlimited, zero allows no comment. */
  maxCommentsPerStory: nullableNumber.optional(),
  /** Absent from servers that predate it; null is unlimited, zero allows no collaborator. */
  maxContributorsPerStory: nullableNumber.optional(),
});
export type LandingTier = z.infer<typeof LandingTierSchema>;

const LandingTiersResponseSchema = z.object({
  currency: z.string(),
  /** `info`: the plans are listed with their limits only, nothing is for sale. Absent from an older server, which sells. */
  display: z.enum(['sale', 'info']).optional(),
  tiers: z.array(LandingTierSchema),
});
export type LandingTiersResponse = z.infer<typeof LandingTiersResponseSchema>;

export async function fetchLandingTiers(): Promise<LandingTiersResponse> {
  const response = await fetch('/api/public/tiers', { headers: { accept: 'application/json' } });
  if (!response.ok) {
    throw new LandingApiError(response.status, await readError(response));
  }
  return parseAnswer(LandingTiersResponseSchema, await response.json(), response.status);
}

export interface LegalDocumentSection {
  heading: string;
  paragraphs: string[];
}

export interface LegalDocument {
  version: number;
  updatedAt: string;
  sections: LegalDocumentSection[];
}

const LegalDocumentSectionSchema = z.object({
  heading: z.string(),
  paragraphs: z.array(z.string()),
});

const LegalPayloadSchema = z.object({
  version: z.number(),
  updatedAt: z.string().optional(),
  en: z.array(LegalDocumentSectionSchema).optional(),
  pt: z.array(LegalDocumentSectionSchema).optional(),
});

/**
 * The server's own legal texts (`GET /api/keres-tos`, `GET /api/keres-privacy`),
 * public so they can be read before any account exists. Picks the visitor's
 * language the way the client does; answers `null` on servers predating either
 * route, which simply have no public text to show.
 */
export async function fetchLegalDocument(
  path: '/api/keres-tos' | '/api/keres-privacy',
  language: string,
): Promise<LegalDocument | null> {
  const response = await fetch(path, { headers: { accept: 'application/json' } });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new LandingApiError(response.status, await readError(response));
  }
  // An unusable payload reads the same as a predated server: no text to show, never a crash.
  const parsed = LegalPayloadSchema.safeParse(await response.json());
  if (!parsed.success) return null;
  const data = parsed.data;
  const sections = (language.split('-')[0] === 'pt' ? data.pt : data.en) ?? data.en ?? [];
  if (sections.length === 0) return null;
  return {
    version: data.version,
    updatedAt: data.updatedAt ?? '',
    sections,
  };
}

const ShowcaseConfigSchema = z.object({
  showcaseEnabled: z.boolean(),
  /** Absent on servers that predate it: the posts read as open, as they were. */
  newsTimelineLoginRequired: z.boolean().optional(),
});

/**
 * Whether this server's public showcase is on (`GET /api/public/config`, the one showcase route that
 * answers while it is off). Any failure reads as off: a link to a page that may not exist is worse than
 * none, and the landing never depended on this answer to work.
 */
export async function fetchShowcaseEnabled(): Promise<boolean> {
  try {
    const response = await fetch('/api/public/config', { headers: { accept: 'application/json' } });
    if (!response.ok) return false;
    const parsed = ShowcaseConfigSchema.safeParse(await response.json());
    return parsed.success && parsed.data.showcaseEnabled === true;
  } catch {
    return false;
  }
}

/**
 * Whether this server's News and Timeline require a sign-in. Any failure - or a server that
 * predates the flag - reads as open: the landing has no sign-in of its own, so a wrong "yes"
 * would lock its readers out of a blog that was always public.
 */
export async function fetchNewsTimelineLoginRequired(): Promise<boolean> {
  try {
    const response = await fetch('/api/public/config', { headers: { accept: 'application/json' } });
    if (!response.ok) return false;
    const parsed = ShowcaseConfigSchema.safeParse(await response.json());
    return parsed.success && parsed.data.newsTimelineLoginRequired === true;
  } catch {
    return false;
  }
}

/**
 * The landing blog's posts: the server's official News, newest first. The post types below
 * mirror the shared contracts (the API integration tests assert the payloads parse against
 * those schemas); the reaction values and symbols are the shared ones, imported - a second
 * copy here would silently stop counting a reaction the server adds.
 */
export const LANDING_REACTIONS = POST_REACTIONS;
export type LandingReaction = PostReaction;

export const LANDING_REACTION_SYMBOLS: Record<LandingReaction, string> = POST_REACTION_SYMBOLS;

const LandingNewsAttachmentSchema = z.object({
  hash: z.string(),
  caption: z.string().nullable(),
});
/** Every reaction present as a key, so the row never reads a count that is not there. */
const LandingReactionCountsSchema = z
  .partialRecord(z.enum(LANDING_REACTIONS), z.number())
  .transform((counts) => ({
    like: counts.like ?? 0,
    love: counts.love ?? 0,
    fire: counts.fire ?? 0,
    applause: counts.applause ?? 0,
    wow: counts.wow ?? 0,
    joy: counts.joy ?? 0,
  }));

const LandingNewsPostSchema = z.object({
  id: z.string(),
  title: z.string(),
  excerpt: z.string(),
  isNsfw: z.boolean(),
  publishedAt: z.string(),
  updatedAt: z.string(),
  isEdited: z.boolean(),
  author: z.object({ username: z.string(), tag: z.string(), isAdmin: z.boolean() }),
  cover: LandingNewsAttachmentSchema.nullable(),
  referencedStory: z
    .object({ storyId: z.string(), title: z.string(), linkable: z.boolean() })
    .nullable(),
  reactions: z.object({ counts: LandingReactionCountsSchema, total: z.number() }),
  /** Absent unless this viewer may see the post's favourites total. */
  favoritesCount: z.number().int().nonnegative().optional(),
});
export type LandingNewsPost = z.infer<typeof LandingNewsPostSchema>;

const LandingNewsDetailSchema = LandingNewsPostSchema.extend({
  body: z.string(),
  attachments: z.array(LandingNewsAttachmentSchema),
});
export type LandingNewsDetail = z.infer<typeof LandingNewsDetailSchema>;

/** The plain address of a post image on the server serving this page. */
export function landingPostMediaUrl(postId: string, hash: string): string {
  return `/api/public/news-posts/${encodeURIComponent(postId)}/media/${encodeURIComponent(hash)}`;
}

export interface LandingNewsPage {
  items: LandingNewsPost[];
  total: number;
}

/** One page of the official posts (`GET /api/public/news`); the total rides in `X-Total-Count`. */
export async function fetchLandingNews(offset: number, limit: number): Promise<LandingNewsPage> {
  const response = await fetch(`/api/public/news?limit=${limit}&offset=${offset}`, {
    headers: { accept: 'application/json' },
  });
  if (!response.ok) {
    throw new LandingApiError(response.status, await readError(response));
  }
  const items = parseAnswer(z.array(LandingNewsPostSchema), await response.json(), response.status);
  const total = Number(response.headers.get('x-total-count'));
  return { items, total: Number.isFinite(total) ? total : items.length };
}

/** One official post opened (`GET /api/public/news/:id`). */
export async function fetchLandingNewsDetail(postId: string): Promise<LandingNewsDetail> {
  const response = await fetch(`/api/public/news/${encodeURIComponent(postId)}`, {
    headers: { accept: 'application/json' },
  });
  if (!response.ok) {
    throw new LandingApiError(response.status, await readError(response));
  }
  return parseAnswer(LandingNewsDetailSchema, await response.json(), response.status);
}

const ContactCreatedSchema = z.object({ id: z.string() });

export async function sendContactMessage(input: {
  subject: string;
  body: string;
  contactEmail: string;
}): Promise<{ id: string }> {
  const response = await fetch('/api/public/contact', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new LandingApiError(response.status, await readError(response));
  }
  return parseAnswer(ContactCreatedSchema, await response.json(), response.status);
}
