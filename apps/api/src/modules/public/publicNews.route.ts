import {
  NewsPostPageQuerySchema,
  NewsPostReactionInputSchema,
  TimelineFavoriteAuthorInputSchema,
  TimelineFavoritePostInputSchema,
  TimelineFavoriteStoryInputSchema,
} from '@keres/shared';
import { Elysia, t } from 'elysia';
import type { JWTPayload } from '@/index';
import { mediaStorageService } from '@/services/media-storage/MediaStorageService';
import { newsPostFavoriteService } from '@/services/news/NewsPostFavoriteService';
import { newsPostReactionService } from '@/services/news/NewsPostReactionService';
import { newsPostReadService } from '@/services/news/NewsPostReadService';
import { showcaseService } from '@/services/showcase/ShowcaseService';
import { showcaseSettingsService } from '@/services/showcase/ShowcaseSettingsService';
import { NEWS_BROADCAST_KEY, type RealtimeEvent } from '@/services/sync/RealtimeSessionService';
import { eventManager } from '@/utils/EventManager';
import { AppError } from '@/utils/errors';

/**
 * The public reading of News and Timeline, mounted at `/api/public` beside the showcase routes but
 * outside their guard: News is the one showcase-adjacent feature that always answers - the official
 * posts are the landing page's blog and the timeline is people's writing, and neither waits for the
 * showcase (or the landing) to be switched on. The exception is an author's post list, a showcase
 * author's page's own surface, which keeps the showcase guard.
 *
 * When the host asks posts to require a sign-in (`isNewsTimelineLoginRequired`, on by default),
 * every read here - feeds, one post, an author's posts and the images - answers 401 to an
 * anonymous request. The surface guards in the web showcase, the landing and the app mirror it so
 * nobody is sent to a page that can only fail.
 */

const HASH_PATTERN = /^[a-f0-9]{32}$/;

/** What a feed page may be asked for: the page, and the Timeline's author/story/favorites narrowing. */
const feedQuery = t.Object({
  limit: t.Optional(t.String()),
  offset: t.Optional(t.String()),
  authors: t.Optional(t.String()),
  stories: t.Optional(t.String()),
  posts: t.Optional(t.String()),
  favoritesOnly: t.Optional(t.String()),
});

/** Only an author's public page needs the showcase; News itself never does. */
async function assertShowcase(): Promise<void> {
  if (!(await showcaseSettingsService.isEnabled())) {
    throw new AppError(404, 'Not found.');
  }
}

/**
 * The posts gate: when the host asks News and Timeline to require a sign-in, an anonymous request
 * answers 401 - the posts (and their images) simply are not for visitors. The live reaction
 * stream below is the one exception: it carries counts only, never a post, and a browser
 * `EventSource` cannot send the session token the gate needs.
 */
async function assertPostsViewer(user: JWTPayload | null): Promise<boolean> {
  const required = await showcaseSettingsService.isNewsTimelineLoginRequired();
  if (required && !user) {
    throw new AppError(401, 'Unauthorized.');
  }
  return required;
}

export const publicNewsRoutes = new Elysia()
  .decorate('user', null as JWTPayload | null)

  .get(
    '/news',
    async ({ query, set, user }) => {
      const loginRequired = await assertPostsViewer(user);
      const parsed = NewsPostPageQuerySchema.safeParse(query);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid query.');
      }
      const includeNsfw = await showcaseService.viewerIncludesNsfw(user);
      const { items, total } = await newsPostReadService.listOfficial(
        includeNsfw,
        parsed.data,
        user?.userId ?? null,
      );
      set.headers['vary'] = 'Authorization';
      // A login-gated feed is one viewer's answer (their own totals included): never shared.
      set.headers['cache-control'] = loginRequired
        ? 'private, max-age=0, must-revalidate'
        : 'public, max-age=0, must-revalidate';
      set.headers['x-total-count'] = String(total);
      return items;
    },
    {
      query: feedQuery,
      detail: {
        summary: 'The official News feed',
        description:
          'Posts written by the administrators, newest published first. Answers even with the showcase and the landing off, because News is always available.',
        tags: ['News'],
      },
    },
  )

  .get(
    '/news/:postId',
    async ({ params, user }) => {
      await assertPostsViewer(user);
      const includeNsfw = await showcaseService.viewerIncludesNsfw(user);
      const detail = await newsPostReadService.getDetail(
        params.postId,
        includeNsfw,
        user?.userId ?? null,
        'official',
      );
      if (!detail) {
        throw new AppError(404, 'Not found.');
      }
      return detail;
    },
    {
      params: t.Object({ postId: t.String() }),
      detail: {
        summary: 'An official post',
        description:
          'The whole post with its images in order. 404 for a draft, a hidden or deleted post.',
        tags: ['News'],
      },
    },
  )

  .get(
    '/timeline',
    async ({ query, set, user }) => {
      const loginRequired = await assertPostsViewer(user);
      const parsed = NewsPostPageQuerySchema.safeParse(query);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid query.');
      }
      const includeNsfw = await showcaseService.viewerIncludesNsfw(user);
      const { items, total } = await newsPostReadService.listTimeline(
        includeNsfw,
        parsed.data,
        user?.userId ?? null,
      );
      set.headers['vary'] = 'Authorization';
      set.headers['cache-control'] = loginRequired
        ? 'private, max-age=0, must-revalidate'
        : 'public, max-age=0, must-revalidate';
      set.headers['x-total-count'] = String(total);
      return items;
    },
    {
      query: feedQuery,
      detail: {
        summary: 'The global Timeline feed',
        description: "Every author's published user posts, newest first.",
        tags: ['News'],
      },
    },
  )

  .get(
    '/timeline/:postId',
    async ({ params, user }) => {
      await assertPostsViewer(user);
      const includeNsfw = await showcaseService.viewerIncludesNsfw(user);
      const detail = await newsPostReadService.getDetail(
        params.postId,
        includeNsfw,
        user?.userId ?? null,
        'user',
      );
      if (!detail) {
        throw new AppError(404, 'Not found.');
      }
      return detail;
    },
    {
      params: t.Object({ postId: t.String() }),
      detail: {
        summary: 'A user post',
        description:
          'The whole user post with its images in order. 404 for a draft, a hidden or deleted post.',
        tags: ['News'],
      },
    },
  )

  .get(
    '/authors/:username/posts',
    async ({ params, query, set, user }) => {
      await assertShowcase();
      await assertPostsViewer(user);
      const parsed = NewsPostPageQuerySchema.safeParse(query);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid query.');
      }
      const includeNsfw = await showcaseService.viewerIncludesNsfw(user);
      const { items, total } = await newsPostReadService.listAuthorPosts(
        params.username,
        includeNsfw,
        parsed.data,
        user?.userId ?? null,
      );
      set.headers['vary'] = 'Authorization';
      set.headers['x-total-count'] = String(total);
      return items;
    },
    {
      params: t.Object({ username: t.String() }),
      query: feedQuery,
      detail: {
        summary: "An author's timeline",
        description:
          "One author's published user posts, newest first. Official posts never appear here, even from an administrator.",
        tags: ['News'],
      },
    },
  )

  .get(
    '/news-posts/:postId/media/:hash',
    async ({ params, set, user }) => {
      const loginRequired = await assertPostsViewer(user);
      if (!HASH_PATTERN.test(params.hash)) {
        throw new AppError(400, 'Invalid media hash.');
      }
      const includeNsfw = await showcaseService.viewerIncludesNsfw(user);
      const kind = await newsPostReadService.kindOf(params.postId, includeNsfw);
      if (!kind) {
        throw new AppError(404, 'Not found.');
      }
      if (
        !(await newsPostReadService.isAttachmentVisible(params.postId, params.hash, includeNsfw))
      ) {
        throw new AppError(404, 'Media not found in this post.');
      }
      const blob = await mediaStorageService.read(params.hash);
      if (!blob) {
        throw new AppError(404, 'Media content not available on this server.');
      }
      set.headers['content-type'] = blob.mimeType;
      // The app client runs on another origin under COEP (the desktop shell, a dev host): without
      // CORP its <img> loads of a public image are blocked wholesale.
      set.headers['cross-origin-resource-policy'] = 'cross-origin';
      set.headers['x-content-type-options'] = 'nosniff';
      // A hash's content never changes; an adults-only post's image is not for a shared cache,
      // and neither is a login-gated one's.
      set.headers['cache-control'] =
        includeNsfw || loginRequired
          ? 'private, max-age=3600'
          : 'public, max-age=31536000, immutable';
      return blob.body;
    },
    {
      params: t.Object({ postId: t.String(), hash: t.String() }),
      detail: {
        summary: 'An image attached to a post',
        description:
          'Serves the bytes of an image the post declares, provided the post is visible to this viewer.',
        tags: ['News'],
      },
    },
  )

  .put(
    '/news-posts/:postId/reaction',
    async ({ params, body, user }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      const parsed = NewsPostReactionInputSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid reaction.');
      }
      const includeNsfw = await showcaseService.viewerIncludesNsfw(user);
      return newsPostReactionService.react(
        params.postId,
        user.userId,
        parsed.data.reaction,
        includeNsfw,
      );
    },
    {
      params: t.Object({ postId: t.String() }),
      body: t.Object({ reaction: t.String() }),
      detail: {
        summary: 'React to a post',
        description:
          'One reaction per account per post: the same value again removes it, another value replaces it. Answers the new aggregate.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  )

  .get(
    '/timeline-favorites',
    async ({ user }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      return newsPostFavoriteService.list(user.userId);
    },
    {
      detail: {
        summary: "The viewer's Timeline favorites",
        description:
          'The authors and stories this account favorited on the Timeline, most recently favorited first. Private to the account: favorites are a reading list, never shown to anyone else.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  )

  .put(
    '/timeline-favorites/author',
    async ({ body, user }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      const parsed = TimelineFavoriteAuthorInputSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid favorite.');
      }
      return newsPostFavoriteService.setAuthor(
        user.userId,
        parsed.data.username,
        parsed.data.favorite,
      );
    },
    {
      body: t.Object({ username: t.String(), favorite: t.Boolean() }),
      detail: {
        summary: 'favorite or unfavorite a Timeline author',
        description:
          'Sets the favorite absolutely (never a toggle): the app ports its device-local favorites to the account on sign-in. Answers whether the author is favorited now.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  )

  .put(
    '/timeline-favorites/story',
    async ({ body, user }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      const parsed = TimelineFavoriteStoryInputSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid favorite.');
      }
      return newsPostFavoriteService.setStory(
        user.userId,
        parsed.data.storyId,
        parsed.data.favorite,
      );
    },
    {
      body: t.Object({ storyId: t.String(), favorite: t.Boolean() }),
      detail: {
        summary: 'favorite or unfavorite a Timeline story',
        description:
          'Sets the favorite absolutely (never a toggle), for the story a post marks. Answers whether the story is favorited now.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  )

  .put(
    '/timeline-favorites/post',
    async ({ body, user }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      const parsed = TimelineFavoritePostInputSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid favorite.');
      }
      const includeNsfw = await showcaseService.viewerIncludesNsfw(user);
      return newsPostFavoriteService.setPost(
        user.userId,
        parsed.data.postId,
        parsed.data.favorite,
        includeNsfw,
      );
    },
    {
      body: t.Object({ postId: t.String(), favorite: t.Boolean() }),
      detail: {
        summary: 'Favorite or unfavorite one Timeline post',
        description:
          'Sets the favourite absolutely (never a toggle), for one post itself. Only a published post visible to the viewer can be added. Answers whether the post is favorited now.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  )

  .get(
    '/news-events',
    ({ request }) => {
      const encoder = new TextEncoder();
      let closed = false;
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const enqueue = (chunk: string) => {
            if (closed) return;
            try {
              controller.enqueue(encoder.encode(chunk));
            } catch {
              closed = true;
            }
          };
          const send = (event: RealtimeEvent) => {
            if (event.type === 'news.reaction-changed') {
              enqueue(
                `data: ${JSON.stringify({
                  type: 'news.reaction-changed',
                  postId: event.postId,
                  counts: event.summary.counts,
                  total: event.summary.total,
                })}\n\n`,
              );
            } else if (event.type === 'news.changed') {
              enqueue('data: {"type":"news.changed"}\n\n');
            }
          };
          eventManager.on(NEWS_BROADCAST_KEY, send);
          heartbeat = setInterval(() => enqueue(': beat\n\n'), 25_000);
          request.signal.addEventListener(
            'abort',
            () => {
              closed = true;
              eventManager.off(NEWS_BROADCAST_KEY, send);
              if (heartbeat) clearInterval(heartbeat);
              try {
                controller.close();
              } catch {
                // Already closed by the runtime: nothing left to release.
              }
            },
            { once: true },
          );
        },
      });
      return new Response(stream, {
        headers: {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        },
      });
    },
    {
      detail: {
        summary: 'Live reaction counts for News and Timeline',
        description:
          "A server-sent stream of reaction changes, so a watching page patches one post's counts instead of re-reading the feed. Counts only: never whose reaction it was.",
        tags: ['News'],
      },
    },
  );
