import { NewsPostPageQuerySchema, NewsPostReactionInputSchema } from '@keres/shared';
import { Elysia, t } from 'elysia';
import type { JWTPayload } from '@/index';
import { mediaStorageService } from '@/services/media-storage/MediaStorageService';
import { newsPostReactionService } from '@/services/news/NewsPostReactionService';
import { newsPostReadService } from '@/services/news/NewsPostReadService';
import { showcaseService } from '@/services/showcase/ShowcaseService';
import { showcaseSettingsService } from '@/services/showcase/ShowcaseSettingsService';
import { AppError } from '@/utils/errors';

/**
 * The public reading of News and Timeline, mounted at `/api/public` beside the showcase routes but
 * outside their guard: an official post is the landing page's own blog and must answer while the
 * showcase is off. Each route decides its surface - the official ones need the landing or the
 * showcase, the user ones the showcase - and answers 404 otherwise, like everything public.
 */

const HASH_PATTERN = /^[a-f0-9]{32}$/;

/** The landing page's blog needs the landing or the showcase; the app and showcase need only the latter. */
async function assertOfficialSurface(): Promise<void> {
  const settings = await showcaseSettingsService.getOrCreate();
  if (!settings.isLandingEnabled && !settings.isShowcaseEnabled) {
    throw new AppError(404, 'Not found.');
  }
}

async function assertShowcase(): Promise<void> {
  if (!(await showcaseSettingsService.isEnabled())) {
    throw new AppError(404, 'Not found.');
  }
}

export const publicNewsRoutes = new Elysia()
  .decorate('user', null as JWTPayload | null)

  .get(
    '/news',
    async ({ query, set, user }) => {
      await assertOfficialSurface();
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
      set.headers['cache-control'] = 'public, max-age=0, must-revalidate';
      set.headers['x-total-count'] = String(total);
      return items;
    },
    {
      query: t.Object({
        limit: t.Optional(t.String()),
        offset: t.Optional(t.String()),
      }),
      detail: {
        summary: 'The official News feed',
        description:
          'Posts written by the administrators, newest published first. Answers while the landing is on even with the showcase off, because /news is the landing blog.',
        tags: ['News'],
      },
    },
  )

  .get(
    '/news/:postId',
    async ({ params, user }) => {
      await assertOfficialSurface();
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
      await assertShowcase();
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
      set.headers['cache-control'] = 'public, max-age=0, must-revalidate';
      set.headers['x-total-count'] = String(total);
      return items;
    },
    {
      query: t.Object({
        limit: t.Optional(t.String()),
        offset: t.Optional(t.String()),
      }),
      detail: {
        summary: 'The global Timeline feed',
        description:
          "Every author's published user posts, newest first. Only with the showcase on.",
        tags: ['News'],
      },
    },
  )

  .get(
    '/timeline/:postId',
    async ({ params, user }) => {
      await assertShowcase();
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
      query: t.Object({
        limit: t.Optional(t.String()),
        offset: t.Optional(t.String()),
      }),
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
      if (!HASH_PATTERN.test(params.hash)) {
        throw new AppError(400, 'Invalid media hash.');
      }
      const includeNsfw = await showcaseService.viewerIncludesNsfw(user);
      const kind = await newsPostReadService.kindOf(params.postId, includeNsfw);
      if (!kind) {
        throw new AppError(404, 'Not found.');
      }
      // An official post's image is the landing blog's too; a user post's needs the showcase.
      if (kind === 'official') {
        await assertOfficialSurface();
      } else {
        await assertShowcase();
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
      set.headers['x-content-type-options'] = 'nosniff';
      // A hash's content never changes; an adults-only post's image is not for a shared cache.
      set.headers['cache-control'] = includeNsfw
        ? 'private, max-age=3600'
        : 'public, max-age=31536000, immutable';
      return blob.body;
    },
    {
      params: t.Object({ postId: t.String(), hash: t.String() }),
      detail: {
        summary: 'An image attached to a post',
        description:
          'Serves the bytes of an image the post declares, provided the post is visible to this viewer and its surface is enabled.',
        tags: ['News'],
      },
    },
  )

  .put(
    '/news-posts/:postId/reaction',
    async ({ params, body, user }) => {
      await assertShowcase();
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
  );
