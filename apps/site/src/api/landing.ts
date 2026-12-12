/**
 * The landing build's two server calls, against the API that serves the page itself - relative
 * URLs on purpose, so the static bundle adapts to whichever server hosts it.
 *
 * These types mirror `PublicTiersResponseSchema` / `ContactCreateSchema` in `@keres/shared`
 * (this package has no dependency on it); the API integration tests assert the payloads parse
 * against those schemas.
 */

export interface LandingTier {
  id: string;
  name: string;
  isDefault: boolean;
  priceMonthlyCents: number | null;
  priceYearlyCents: number | null;
  maxStories: number | null;
  maxEntitiesPerStory: number | null;
  maxEntitiesTotal: number | null;
  maxStorageBytesPerStory: number | null;
  maxStorageBytesTotal: number | null;
  maxPublicationsPerDay: number | null;
  /** Absent from servers that predate it; null is unlimited. */
  maxPublishedArcs?: number | null;
  /** Absent from servers that predate it; null is unlimited, zero allows no comment. */
  maxCommentsPerStory?: number | null;
  /** Absent from servers that predate it; null is unlimited, zero allows no collaborator. */
  maxContributorsPerStory?: number | null;
}

export interface LandingTiersResponse {
  currency: string;
  /** `info`: the plans are listed with their limits only, nothing is for sale. Absent from an older server, which sells. */
  display?: 'sale' | 'info';
  tiers: LandingTier[];
}

export class LandingApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'LandingApiError';
    this.status = status;
  }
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

export interface LegalDocumentSection {
  heading: string;
  paragraphs: string[];
}

export interface LegalDocument {
  version: number;
  updatedAt: string;
  sections: LegalDocumentSection[];
}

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
  const data = (await response.json()) as {
    version?: unknown;
    updatedAt?: unknown;
    en?: LegalDocumentSection[];
    pt?: LegalDocumentSection[];
  };
  if (typeof data.version !== 'number') return null;
  const sections = (language.split('-')[0] === 'pt' ? data.pt : data.en) ?? data.en ?? [];
  if (sections.length === 0) return null;
  return {
    version: data.version,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '',
    sections,
  };
}

/**
 * Whether this server's public showcase is on (`GET /api/public/config`, the one showcase route that
 * answers while it is off). Any failure reads as off: a link to a page that may not exist is worse than
 * none, and the landing never depended on this answer to work.
 */
export async function fetchShowcaseEnabled(): Promise<boolean> {
  try {
    const response = await fetch('/api/public/config', { headers: { accept: 'application/json' } });
    if (!response.ok) return false;
    const data = (await response.json()) as { showcaseEnabled?: unknown };
    return data.showcaseEnabled === true;
  } catch {
    return false;
  }
}

export async function fetchLandingTiers(): Promise<LandingTiersResponse> {
  const response = await fetch('/api/public/tiers', { headers: { accept: 'application/json' } });
  if (!response.ok) {
    throw new LandingApiError(response.status, await readError(response));
  }
  return (await response.json()) as LandingTiersResponse;
}

/**
 * The landing blog's posts: the server's official News, newest first. These types mirror the
 * shared post contracts (this package has no dependency on it), and `counts` is keyed by the
 * shared reaction values, drawn here with the standard symbols.
 */
export type LandingReaction = 'like' | 'love' | 'fire' | 'applause' | 'wow' | 'joy';

export const LANDING_REACTION_SYMBOLS: Record<LandingReaction, string> = {
  like: '\u{1F44D}',
  love: '\u2764\uFE0F',
  fire: '\u{1F525}',
  applause: '\u{1F44F}',
  wow: '\u{1F92F}',
  joy: '\u{1F602}',
};

export interface LandingNewsAttachment {
  hash: string;
  caption: string | null;
}

export interface LandingNewsPost {
  id: string;
  title: string;
  excerpt: string;
  isNsfw: boolean;
  publishedAt: string;
  updatedAt: string;
  isEdited: boolean;
  author: { username: string; tag: string; isAdmin: boolean };
  cover: LandingNewsAttachment | null;
  referencedStory: { storyId: string; title: string; linkable: boolean } | null;
  reactions: { counts: Record<LandingReaction, number>; total: number };
}

export interface LandingNewsDetail extends LandingNewsPost {
  body: string;
  attachments: LandingNewsAttachment[];
}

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
  const items = (await response.json()) as LandingNewsPost[];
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
  return (await response.json()) as LandingNewsDetail;
}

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
  return (await response.json()) as { id: string };
}
