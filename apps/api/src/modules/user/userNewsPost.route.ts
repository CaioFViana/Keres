import {
  isNewsPostImageMimeType,
  NewsPostPageQuerySchema,
  NewsPostWriteSchema,
} from '@keres/shared';
import { Elysia, t } from 'elysia';
import { env } from '@/config/env';
import type { JWTPayload } from '@/index';
import {
  MediaHashMismatchError,
  mediaStorageService,
} from '@/services/media-storage/MediaStorageService';
import { newsPostWriteService } from '@/services/news/NewsPostWriteService';
import {
  NewsBlobNotReferencedError,
  TierLimitExceededError,
  tierEnforcementService,
} from '@/services/tiers/TierEnforcementService';
import { AppError } from '@/utils/errors';

const HASH_PATTERN = /^[a-f0-9]{32}$/;

/** The shape a write may carry; the Zod schema is the real gate, this only declares the keys. */
const writeBody = t.Object({
  title: t.Optional(t.String()),
  body: t.Optional(t.String()),
  referencedStoryId: t.Optional(t.Nullable(t.String())),
  isNsfw: t.Optional(t.Boolean()),
  attachments: t.Optional(
    t.Array(
      t.Object({
        hash: t.String(),
        mimeType: t.String(),
        sizeBytes: t.Optional(t.Number()),
        sortOrder: t.Optional(t.Number()),
        caption: t.Optional(t.Nullable(t.String())),
      }),
    ),
  ),
});

/**
 * The user's own News/Timeline posts, mounted at `/api/user/news-posts`: drafts and published
 * alike, plus the media channel for a post's images. Every write fixes `kind=user`, even for an
 * administrator - this is the user surface, and the panel is the official one.
 *
 * Online-only, like the public profile: the client asks the server directly and shows its error
 * instead of queueing locally. Nothing here passes through the synchronization engine.
 */
export const userNewsPostRoutes = new Elysia()
  .decorate('user', null as JWTPayload | null)

  .get(
    '/news-posts',
    async ({ query, user }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      const parsed = NewsPostPageQuerySchema.safeParse(query);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid query.');
      }
      return newsPostWriteService.listOwn(user.userId, parsed.data);
    },
    {
      query: t.Object({
        limit: t.Optional(t.String()),
        offset: t.Optional(t.String()),
      }),
      detail: {
        summary: 'Your posts',
        description:
          'Drafts and published posts, newest first. Deleting one takes it off this list.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  )

  .post(
    '/news-posts',
    async ({ body, user, set }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      const parsed = NewsPostWriteSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid post.');
      }
      set.status = 201;
      return newsPostWriteService.createOwn(user.userId, parsed.data);
    },
    {
      body: writeBody,
      detail: {
        summary: 'Start a post',
        description:
          'Creates a draft. The title and body may be empty until publication. Images are declared by hash here and uploaded to the post media route.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  )

  .get(
    '/news-posts/:id',
    async ({ params, user }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      return newsPostWriteService.getOwn(user.userId, params.id);
    },
    {
      params: t.Object({ id: t.String() }),
      detail: {
        summary: 'One of your posts',
        description: 'A draft or a published post, with its current images. Never someone else’s.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  )

  .put(
    '/news-posts/:id',
    async ({ params, body, user }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      const parsed = NewsPostWriteSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid post.');
      }
      return newsPostWriteService.updateOwn(user.userId, params.id, parsed.data);
    },
    {
      params: t.Object({ id: t.String() }),
      body: writeBody,
      detail: {
        summary: 'Edit one of your posts',
        description:
          'Edits a draft or a published post. Editing never changes publishedAt, so the post does not return to the top of a feed; it earns the edited badge.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  )

  .delete(
    '/news-posts/:id',
    async ({ params, user }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      await newsPostWriteService.remove(params.id, user.userId, { any: false });
      return { ok: true };
    },
    {
      params: t.Object({ id: t.String() }),
      detail: {
        summary: 'Delete one of your posts',
        description: 'A soft delete: the post disappears from every feed and from your list.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  )

  .post(
    '/news-posts/:id/publish',
    async ({ params, user }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      return newsPostWriteService.publishOwn(user.userId, params.id);
    },
    {
      params: t.Object({ id: t.String() }),
      detail: {
        summary: 'Publish one of your posts',
        description:
          'Draft to published, once. Refused with 409 while the server has its showcase off, and with 403 when the plan’s daily post limit is reached.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  )

  .post(
    '/news-posts/:id/blobs/status',
    async ({ params, body, user }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      await newsPostWriteService.getOwn(user.userId, params.id);
      const invalid = body.hashes.filter((hash) => !HASH_PATTERN.test(hash));
      if (invalid.length > 0) {
        throw new AppError(400, `Invalid media hash(es): ${invalid.join(', ')}`);
      }
      return mediaStorageService.filterPresentInPost(params.id, body.hashes);
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({ hashes: t.Array(t.String(), { maxItems: 500 }) }),
      detail: {
        summary: 'Which of this post’s images the server already has',
        description:
          'Given the hashes the draft declares, reports which are stored and which still need uploading.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  )

  .post(
    '/news-posts/:id/blobs/:hash',
    async ({ params, body, user }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      await newsPostWriteService.getOwn(user.userId, params.id);
      if (!HASH_PATTERN.test(params.hash)) {
        throw new AppError(400, 'Invalid media hash.');
      }
      const file = body.file;
      const mimeType = (body.mimeType || file.type || '').toLowerCase();
      if (!isNewsPostImageMimeType(mimeType)) {
        throw new AppError(
          415,
          `Unsupported media type "${mimeType}". Phase 1 accepts raster images only (no SVG, no video).`,
        );
      }
      if (file.size > env.MEDIA_MAX_BYTES) {
        throw new AppError(413, `Media exceeds the maximum size of ${env.MEDIA_MAX_BYTES} bytes.`);
      }
      try {
        await tierEnforcementService.assertCanStoreNewsBlob(
          user.userId,
          params.id,
          params.hash,
          file.size,
        );
      } catch (error) {
        if (error instanceof TierLimitExceededError) {
          throw new AppError(403, error.message);
        }
        if (error instanceof NewsBlobNotReferencedError) {
          throw new AppError(409, error.message);
        }
        throw error;
      }
      try {
        const stored = await mediaStorageService.store(
          params.hash,
          mimeType,
          await file.arrayBuffer(),
        );
        await newsPostWriteService.confirmAttachment(
          params.id,
          params.hash,
          mimeType,
          stored.sizeBytes,
        );
        return { hash: stored.hash, sizeBytes: stored.sizeBytes, mimeType };
      } catch (error: unknown) {
        if (error instanceof MediaHashMismatchError) {
          throw new AppError(400, error.message);
        }
        throw error;
      }
    },
    {
      params: t.Object({ id: t.String(), hash: t.String() }),
      body: t.Object({ file: t.File(), mimeType: t.Optional(t.String()) }),
      type: 'multipart/form-data',
      detail: {
        summary: 'Upload an image of your post',
        description:
          'Stores the bytes under their content hash after the attachment was declared. The server recomputes the hash and charges the plan at the uploaded size.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  )

  .get(
    '/news-posts/:id/blobs/:hash',
    async ({ params, user, set }) => {
      if (!user) {
        throw new AppError(401, 'Unauthorized.');
      }
      await newsPostWriteService.getOwn(user.userId, params.id);
      if (!HASH_PATTERN.test(params.hash)) {
        throw new AppError(400, 'Invalid media hash.');
      }
      const declared = await newsPostWriteService.declaredAttachments(params.id, [params.hash]);
      if (declared.length === 0) {
        throw new AppError(404, 'Media not found in this post.');
      }
      const blob = await mediaStorageService.read(params.hash);
      if (!blob) {
        throw new AppError(404, 'Media content not available on this server.');
      }
      set.headers['content-type'] = blob.mimeType;
      set.headers['x-content-type-options'] = 'nosniff';
      set.headers['cache-control'] = 'private, max-age=3600';
      return blob.body;
    },
    {
      params: t.Object({ id: t.String(), hash: t.String() }),
      detail: {
        summary: 'Preview an image of your draft',
        description: 'The owner can read a declared image before the post is published.',
        tags: ['News'],
        security: [{ bearerAuth: [] }],
      },
    },
  );
