import { validatePackContent } from '@keres/shared';
import type {
  NewsPostDetail,
  NewsPostKind,
  NewsPostReactionSummary,
  NewsPostSummary,
  PostReaction,
  TimelineFavorites,
  ShowcaseAuthorCard,
  ShowcaseAuthorPage,
  ShowcaseFacets,
  ShowcasePackCard,
  ShowcasePackDetail,
  ShowcaseSearchQuery,
  ShowcaseStoryCard,
  ShowcaseStoryResponse,
} from '@keres/shared';
import type { ServerSelect } from '@/src/db/schemas/servers';
import { authTokenManager } from '@/src/services/auth/AuthTokenManager';
import { isAllowedServerUrl } from '@/src/utils/auth/serverUrl';
import {
  apiBaseUrl,
  createKeresAxiosInstance,
  createPlainAxiosInstance,
  getServerAccessToken,
} from './apiClient';

/**
 * Whose public site is being read: a server the person registered (their session, if they have one, rides
 * along - it is what shows the adults-only shelf to a verified adult), or one they only have a link to, which
 * is read the way any visitor would, with nothing of theirs sent.
 */
export type ShowcaseSource =
  | { kind: 'server'; server: ServerSelect }
  | { kind: 'guest'; origin: string };

export function showcaseSourceUrl(source: ShowcaseSource): string {
  return source.kind === 'server' ? source.server.url : source.origin;
}

/** One page of a listing, and how many there are in all - `null` when the server's answer does not say. */
export interface ShowcasePage<T> {
  items: T[];
  total: number | null;
}

/**
 * The address of a story's cover (or of one of its works'): an image anybody can load, when the story is open.
 * Built through `apiBaseUrl` like every HTTP call: a stored address already ending in `/api` must not
 * grow a second one, or the image alone 404s while every list reads fine.
 */
export function showcaseCoverUrl(source: ShowcaseSource, storyId: string, workId?: string): string {
  const base = `${apiBaseUrl(showcaseSourceUrl(source))}/public/stories/${encodeURIComponent(storyId)}`;
  return workId ? `${base}/works/${encodeURIComponent(workId)}/cover` : `${base}/cover`;
}

/** The address of a post's image on a source's server, absolute like a cover's. */
export function showcasePostMediaUrl(source: ShowcaseSource, postId: string, hash: string): string {
  return `${apiBaseUrl(showcaseSourceUrl(source))}/public/news-posts/${encodeURIComponent(postId)}/media/${encodeURIComponent(hash)}`;
}

/** A Timeline feed narrowing, as the server reads it: named authors/stories, or the viewer's favourites. */
export interface TimelineFeedQuery {
  authors?: string[];
  stories?: string[];
  posts?: string[];
  favoritesOnly?: boolean;
}

/** The query without what is not asked: an empty filter is no filter. */
function withoutBlanks(query: object): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(query).filter(
      ([, value]) => value !== undefined && value !== null && value !== '',
    ),
  ) as Record<string, string | number>;
}

/** The feed query on the wire: the lists comma-joined (one value the server splits), favourites as `true`. */
function feedParams(query: TimelineFeedQuery & { limit?: number; offset?: number }) {
  return withoutBlanks({
    limit: query.limit,
    offset: query.offset,
    authors: query.authors?.length ? query.authors.join(',') : undefined,
    stories: query.stories?.length ? query.stories.join(',') : undefined,
    posts: query.posts?.length ? query.posts.join(',') : undefined,
    favoritesOnly: query.favoritesOnly ? 'true' : undefined,
  });
}

/** The match count the server sends along, when it does (a browser cannot read it from another origin). */
function totalOf(headers: Record<string, unknown> | undefined): number | null {
  const total = Number(headers?.['x-total-count']);
  return Number.isFinite(total) ? total : null;
}

/** What a server says about its public site; `showcaseEnabled` is false when the site is switched off. */
export interface ShowcaseServerConfig {
  showcaseEnabled: boolean;
  siteName?: string;
  serverVersion?: string;
  /** Absent on older servers: only a server that says so serves News and Timeline posts. */
  newsPosts?: boolean;
  /** Whether News and Timeline need a sign-in on this server. Absent on older servers: open. */
  newsTimelineLoginRequired?: boolean;
}

export type ShowcaseUnlockFailure = 'wrong' | 'locked' | 'failed';

/** Why a story could not be unlocked: the password was not it, too many tries were made, or the server failed. */
export class ShowcaseUnlockError extends Error {
  readonly reason: ShowcaseUnlockFailure;

  constructor(reason: ShowcaseUnlockFailure) {
    super(`Could not unlock the story: ${reason}.`);
    this.name = 'ShowcaseUnlockError';
    this.reason = reason;
  }
}

/** A package can be tens of megabytes: the default HTTP patience is for small answers. */
export const SHOWCASE_DOWNLOAD_TIMEOUT_MS = 300_000;

interface DownloadOptions {
  /** Called with 0–1 while the bytes arrive; never when the server does not say how many there are. */
  onProgress?: (fraction: number) => void;
}

/**
 * The server's public site, read from the app. Every route here asks for no sign-in: what it answers is what a
 * visitor of the website is shown.
 *
 * A story behind a password is opened with the token its unlock returns, sent as `Authorization: Showcase …`
 * - joined to the session as the website does it, because the two credentials are read independently.
 */
export class ShowcaseApiService {
  private clientFor(source: ShowcaseSource) {
    const client = createKeresAxiosInstance({ baseURL: showcaseSourceUrl(source) });
    if (source.kind === 'server') {
      client.setTokenProvider(authTokenManager);
      client.setActiveServer(source.server);
    }
    return client;
  }

  /** The header that carries the session (when this is a registered server and there is one) and the unlock. */
  private authorization(source: ShowcaseSource, unlockToken?: string | null): string | undefined {
    const session = source.kind === 'server' ? getServerAccessToken(source.server.id) : null;
    const parts = [
      session ? `Bearer ${session}` : null,
      unlockToken ? `Showcase ${unlockToken}` : null,
    ];
    const joined = parts.filter(Boolean).join(', ');
    return joined || undefined;
  }

  private headersFor(source: ShowcaseSource, unlockToken?: string | null) {
    const authorization = this.authorization(source, unlockToken);
    return authorization && unlockToken ? { Authorization: authorization } : undefined;
  }

  /** The server's public config, `null` when it cannot say: unreachable, or not a Keres server at all. */
  async getConfig(source: ShowcaseSource): Promise<ShowcaseServerConfig | null> {
    try {
      const response =
        await this.clientFor(source).get<Partial<ShowcaseServerConfig>>('/public/config');
      const data = response.data;
      if (!data || typeof data.showcaseEnabled !== 'boolean') return null;
      return {
        showcaseEnabled: data.showcaseEnabled,
        siteName: data.siteName,
        serverVersion: data.serverVersion,
        newsPosts: data.newsPosts === true ? true : undefined,
        newsTimelineLoginRequired: data.newsTimelineLoginRequired === true ? true : undefined,
      };
    } catch {
      return null;
    }
  }

  /**
   * A story's page: its detail, or - when it is behind a password and none was given - the stub that says so.
   * A story that is not there, or not for this viewer, is a 404 the caller reads with `isNotFoundError`.
   */
  async getStory(
    source: ShowcaseSource,
    storyId: string,
    unlockToken?: string | null,
  ): Promise<ShowcaseStoryResponse> {
    const response = await this.clientFor(source).get<ShowcaseStoryResponse>(
      `/public/stories/${encodeURIComponent(storyId)}`,
      { headers: this.headersFor(source, unlockToken) },
    );
    return response.data;
  }

  /** Trades the password for the token that opens the story for an hour. */
  async unlockStory(source: ShowcaseSource, storyId: string, password: string): Promise<string> {
    try {
      const response = await this.clientFor(source).post<{ token: string }>(
        `/public/stories/${encodeURIComponent(storyId)}/unlock`,
        { password },
      );
      return response.data.token;
    } catch (error) {
      const status = (error as { response?: { status?: number } }).response?.status;
      throw new ShowcaseUnlockError(
        status === 401 ? 'wrong' : status === 429 ? 'locked' : 'failed',
      );
    }
  }

  /** The stories on show, newest first unless the query sorts them otherwise; the filters add up. */
  async listStories(
    source: ShowcaseSource,
    query: Partial<ShowcaseSearchQuery>,
  ): Promise<ShowcasePage<ShowcaseStoryCard>> {
    const response = await this.clientFor(source).get<ShowcaseStoryCard[]>('/public/stories', {
      params: withoutBlanks(query),
    });
    return { items: response.data, total: totalOf(response.headers) };
  }

  /** What the list can be filtered by, counted over what this viewer may see. */
  async getFacets(source: ShowcaseSource): Promise<ShowcaseFacets> {
    const response = await this.clientFor(source).get<ShowcaseFacets>('/public/stories/facets');
    return response.data;
  }

  /** The accounts with something on show, most recently active first; `q` looks in the name. */
  async listAuthors(
    source: ShowcaseSource,
    query: { q?: string; limit?: number; offset?: number },
  ): Promise<ShowcasePage<ShowcaseAuthorCard>> {
    const response = await this.clientFor(source).get<ShowcaseAuthorCard[]>('/public/authors', {
      params: withoutBlanks(query),
    });
    return { items: response.data, total: totalOf(response.headers) };
  }

  /** The official News of a server, newest first: the administrators' posts, with the Admin badge data. */
  async listNews(
    source: ShowcaseSource,
    query: { limit?: number; offset?: number },
  ): Promise<ShowcasePage<NewsPostSummary>> {
    const response = await this.clientFor(source).get<NewsPostSummary[]>('/public/news', {
      params: withoutBlanks(query),
    });
    return { items: response.data, total: totalOf(response.headers) };
  }

  /** The global Timeline of a server: every author's published user posts, newest first. */
  async listTimeline(
    source: ShowcaseSource,
    query: TimelineFeedQuery & { limit?: number; offset?: number },
  ): Promise<ShowcasePage<NewsPostSummary>> {
    const response = await this.clientFor(source).get<NewsPostSummary[]>('/public/timeline', {
      params: feedParams(query),
    });
    return { items: response.data, total: totalOf(response.headers) };
  }

  /** The signed-in account's Timeline favourites on a server. A guest source carries no session, so the server refuses it. */
  async listTimelineFavorites(source: ShowcaseSource): Promise<TimelineFavorites> {
    const response = await this.clientFor(source).get<TimelineFavorites>(
      '/public/timeline-favorites',
    );
    return response.data;
  }

  /** Sets one Timeline favourite absolutely (never a toggle) - the shape the port-on-sign-in push needs. */
  async setTimelineFavoriteAuthor(
    source: ShowcaseSource,
    username: string,
    favorite: boolean,
  ): Promise<{ favorited: boolean }> {
    const response = await this.clientFor(source).put<{ favorited: boolean }>(
      '/public/timeline-favorites/author',
      { username, favorite },
    );
    return response.data;
  }

  /** Sets one post's Timeline favourite absolutely, for the post itself. */
  async setTimelineFavoritePost(
    source: ShowcaseSource,
    postId: string,
    favorite: boolean,
  ): Promise<{ favorited: boolean }> {
    const response = await this.clientFor(source).put<{ favorited: boolean }>(
      '/public/timeline-favorites/post',
      { postId, favorite },
    );
    return response.data;
  }

  /** Sets one story's Timeline favourite absolutely, for the story a post marks. */
  async setTimelineFavoriteStory(
    source: ShowcaseSource,
    storyId: string,
    favorite: boolean,
  ): Promise<{ favorited: boolean }> {
    const response = await this.clientFor(source).put<{ favorited: boolean }>(
      '/public/timeline-favorites/story',
      { storyId, favorite },
    );
    return response.data;
  }

  /** One author's timeline: only their user posts - official posts never appear here. */
  async listAuthorPosts(
    source: ShowcaseSource,
    username: string,
    query: { limit?: number; offset?: number },
  ): Promise<ShowcasePage<NewsPostSummary>> {
    const response = await this.clientFor(source).get<NewsPostSummary[]>(
      `/public/authors/${encodeURIComponent(username)}/posts`,
      { params: withoutBlanks(query) },
    );
    return { items: response.data, total: totalOf(response.headers) };
  }

  /** One post opened, from the collection it belongs to: its whole body and every image. */
  async getPostDetail(
    source: ShowcaseSource,
    kind: NewsPostKind,
    postId: string,
  ): Promise<NewsPostDetail> {
    const base = kind === 'official' ? '/public/news' : '/public/timeline';
    const response = await this.clientFor(source).get<NewsPostDetail>(
      `${base}/${encodeURIComponent(postId)}`,
    );
    return response.data;
  }

  /**
   * Reacts to a post, or removes the reaction when the same value comes again. Answers the new
   * aggregate. A guest source carries no session, so the server refuses it - callers gate on that.
   */
  async reactToPost(
    source: ShowcaseSource,
    postId: string,
    reaction: PostReaction,
  ): Promise<NewsPostReactionSummary> {
    const response = await this.clientFor(source).put<NewsPostReactionSummary>(
      `/public/news-posts/${encodeURIComponent(postId)}/reaction`,
      { reaction },
    );
    return response.data;
  }

  /**
   * An adults-only post's image as a local address (web only): fetched with the session, since an
   * image tag cannot send headers. `null` when it cannot be shown - native draws no cover then,
   * which is the same degradation a story cover gets here.
   */
  async fetchPostImageObjectUrl(
    source: ShowcaseSource,
    postId: string,
    hash: string,
  ): Promise<string | null> {
    try {
      const { data } = await this.clientFor(source).get(
        `/public/news-posts/${encodeURIComponent(postId)}/media/${encodeURIComponent(hash)}`,
        { responseType: 'blob' },
      );
      return typeof Blob !== 'undefined' && data instanceof Blob ? URL.createObjectURL(data) : null;
    } catch {
      return null;
    }
  }

  /** An author's page: their texts and what they have on show. A 404 when they have nothing to show. */
  async getAuthor(source: ShowcaseSource, username: string): Promise<ShowcaseAuthorPage> {
    const response = await this.clientFor(source).get<ShowcaseAuthorPage>(
      `/public/authors/${encodeURIComponent(username)}`,
    );
    return response.data;
  }

  /** The packs on show on the server, most recently updated first. */
  async listPacks(source: ShowcaseSource): Promise<ShowcasePackCard[]> {
    const response = await this.clientFor(source).get<ShowcasePackCard[]>('/public/packs');
    return response.data;
  }

  /**
   * A pack whole. Its content is checked (and migrated, when it is of an older format) before it is handed
   * over: a payload this app cannot read fails here, far from the story it would have broken.
   */
  async getPack(source: ShowcaseSource, packId: string): Promise<ShowcasePackDetail> {
    const response = await this.clientFor(source).get<ShowcasePackDetail>(
      `/public/packs/${encodeURIComponent(packId)}`,
    );
    return { ...response.data, content: validatePackContent(response.data.content) };
  }

  /**
   * The address of a version's online reader, absolute. For a story behind a password (or an adults-only one)
   * it carries a token that lasts a minute, so it is asked for when the reader is about to be opened.
   */
  async getReaderUrl(
    source: ShowcaseSource,
    storyId: string,
    publicationId: string,
    unlockToken?: string | null,
  ): Promise<string> {
    return this.signedUrl(source, storyId, publicationId, 'reader/url', unlockToken);
  }

  /** A version's Keres package (`.zip`): the same bytes as an export, ready for the importer. */
  async downloadPackage(
    source: ShowcaseSource,
    storyId: string,
    publicationId: string,
    unlockToken?: string | null,
    options: DownloadOptions = {},
  ): Promise<Uint8Array> {
    const url = await this.signedUrl(source, storyId, publicationId, 'download-url', unlockToken);
    return this.fetchBytes(url, options);
  }

  /** A version's compiled story document (.zip) for native in-app reading. */
  async downloadDocument(
    source: ShowcaseSource,
    storyId: string,
    publicationId: string,
    unlockToken?: string | null,
    options: DownloadOptions = {},
  ): Promise<Uint8Array> {
    const url = await this.signedUrl(source, storyId, publicationId, 'document/url', unlockToken);
    return this.fetchBytes(url, options);
  }

  /** A version's manuscript, in the one format its author published it in. */
  async downloadManuscript(
    source: ShowcaseSource,
    storyId: string,
    publicationId: string,
    unlockToken?: string | null,
    options: DownloadOptions = {},
  ): Promise<Uint8Array> {
    const url = await this.signedUrl(
      source,
      storyId,
      publicationId,
      'manuscript/download-url',
      unlockToken,
    );
    return this.fetchBytes(url, options);
  }

  private async signedUrl(
    source: ShowcaseSource,
    storyId: string,
    publicationId: string,
    endpoint: string,
    unlockToken?: string | null,
  ): Promise<string> {
    const response = await this.clientFor(source).post<{ url: string }>(
      `/public/stories/${encodeURIComponent(storyId)}/publications/${encodeURIComponent(publicationId)}/${endpoint}`,
      undefined,
      { headers: this.headersFor(source, unlockToken) },
    );
    return new URL(response.data.url, showcaseSourceUrl(source)).href;
  }

  /**
   * The bytes behind a signed address. Fetched with a plain client on purpose: the address carries its own
   * permission, and a storage host the server redirects to must not be handed the session.
   */
  private async fetchBytes(url: string, { onProgress }: DownloadOptions): Promise<Uint8Array> {
    if (!isAllowedServerUrl(url)) {
      throw new Error('Plain http is only allowed on the local network');
    }
    const response = await createPlainAxiosInstance().get<ArrayBuffer>(url, {
      responseType: 'arraybuffer',
      timeout: SHOWCASE_DOWNLOAD_TIMEOUT_MS,
      onDownloadProgress: (event) => {
        if (onProgress && event.total) onProgress(event.loaded / event.total);
      },
    });
    return new Uint8Array(response.data);
  }
}

export const showcaseApiService = new ShowcaseApiService();
