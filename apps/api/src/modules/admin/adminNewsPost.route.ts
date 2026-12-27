import {
  AdminNewsPostListQuerySchema,
  isNewsPostImageMimeType,
  NewsPostModerationSchema,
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
import { requireAdmin } from '@/utils/adminAuth';
import { AppError } from '@/utils/errors';

const HASH_PATTERN = /^[a-f0-9]{32}$/;
const security = [{ bearerAuth: [] }];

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
 * The administrators' News, mounted at `/api/admin/news-posts`. Every write fixes `kind=official`;
 * official posts have no plan quota, but they keep the server's per-file ceiling and the same
 * draft/publish lifecycle as user posts.
 *
 * Moderation of user content lives here too: hide and delete, never edit another author's text.
 */
export const adminNewsPostRoutes = new Elysia()
  .decorate('user', null as JWTPayload | null)

  .get(
    '/',
    async ({ query, user }) => {
      await requireAdmin(user);
      const parsed = AdminNewsPostListQuerySchema.safeParse(query);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid query.');
      }
      return newsPostWriteService.listAdmin(parsed.data);
    },
    {
      query: t.Object({
        kind: t.Optional(t.String()),
        status: t.Optional(t.String()),
        includeDeleted: t.Optional(t.String()),
        q: t.Optional(t.String()),
        limit: t.Optional(t.String()),
        offset: t.Optional(t.String()),
      }),
      detail: {
        summary: 'List posts for moderation and editing',
        description:
          'Both collections, drafts included; deleted rows only with includeDeleted=true. Official posts are editable here; a user post is only hidden or deleted.',
        tags: ['Admin'],
        security,
      },
    },
  )

  .post(
    '/',
    async ({ body, user, set }) => {
      const adminId = await requireAdmin(user);
      const parsed = NewsPostWriteSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid post.');
      }
      set.status = 201;
      return newsPostWriteService.createOfficial(adminId, parsed.data);
    },
    {
      body: writeBody,
      detail: {
        summary: 'Start an official post',
        description:
          'Creates a draft owned by the administrator who wrote it. Publishing is a separate step.',
        tags: ['Admin'],
        security,
      },
    },
  )

  .get(
    '/:id',
    async ({ params, user }) => {
      await requireAdmin(user);
      return newsPostWriteService.getAdmin(params.id);
    },
    {
      params: t.Object({ id: t.String() }),
      detail: { summary: 'One post, as the panel sees it', tags: ['Admin'], security },
    },
  )

  .put(
    '/:id',
    async ({ params, body, user }) => {
      const adminId = await requireAdmin(user);
      const parsed = NewsPostWriteSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid post.');
      }
      return newsPostWriteService.updateOfficial(adminId, params.id, parsed.data);
    },
    {
      params: t.Object({ id: t.String() }),
      body: writeBody,
      detail: {
        summary: 'Edit an official post',
        description:
          'Refused with 403 for a user post: an administrator never edits another author’s text.',
        tags: ['Admin'],
        security,
      },
    },
  )

  .delete(
    '/:id',
    async ({ params, user }) => {
      const adminId = await requireAdmin(user);
      await newsPostWriteService.remove(params.id, adminId, { any: true });
      return { ok: true };
    },
    {
      params: t.Object({ id: t.String() }),
      detail: {
        summary: 'Delete any post',
        description:
          'A soft delete of an official or user post. Its images start their grace clock.',
        tags: ['Admin'],
        security,
      },
    },
  )

  .post(
    '/:id/publish',
    async ({ params, user }) => {
      await requireAdmin(user);
      return newsPostWriteService.publishOfficial(params.id);
    },
    {
      params: t.Object({ id: t.String() }),
      detail: {
        summary: 'Publish an official post',
        description: 'Draft to published, once. No plan quota applies to an official post.',
        tags: ['Admin'],
        security,
      },
    },
  )

  .patch(
    '/:id/moderation',
    async ({ params, body, user }) => {
      await requireAdmin(user);
      const parsed = NewsPostModerationSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid moderation.');
      }
      return newsPostWriteService.setHidden(params.id, parsed.data.hidden);
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({ hidden: t.Boolean() }),
      detail: {
        summary: 'Hide or restore a user post',
        description:
          'Hidden means on the record and out of every public feed, reactions included. Only user posts are moderated here.',
        tags: ['Admin'],
        security,
      },
    },
  )

  .post(
    '/:id/blobs/status',
    async ({ params, body, user }) => {
      await requireAdmin(user);
      await newsPostWriteService.getAdmin(params.id);
      const invalid = body.hashes.filter((hash) => !HASH_PATTERN.test(hash));
      if (invalid.length > 0) {
        throw new AppError(400, `Invalid media hash(es): ${invalid.join(', ')}`);
      }
      return mediaStorageService.filterPresentInPost(params.id, body.hashes);
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({ hashes: t.Array(t.String(), { maxItems: 500 }) }),
      detail: { summary: 'Which images the server already has', tags: ['Admin'], security },
    },
  )

  .post(
    '/:id/blobs/:hash',
    async ({ params, body, user }) => {
      await requireAdmin(user);
      await newsPostWriteService.getAdmin(params.id);
      if (!HASH_PATTERN.test(params.hash)) {
        throw new AppError(400, 'Invalid media hash.');
      }
      const declared = await newsPostWriteService.declaredAttachments(params.id, [params.hash]);
      if (declared.length === 0) {
        // Same 409 as the user route: the metadata may simply not have landed yet.
        throw new AppError(409, `No image of this post refers to ${params.hash}.`);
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
        summary: 'Upload an image of an official post',
        description:
          'Official posts are exempt from plan quotas but keep the server’s per-file ceiling. Only raster images in phase 1.',
        tags: ['Admin'],
        security,
      },
    },
  )

  .get(
    '/:id/blobs/:hash',
    async ({ params, user, set }) => {
      await requireAdmin(user);
      await newsPostWriteService.getAdmin(params.id);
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
      detail: { summary: 'Preview a post image in the panel', tags: ['Admin'], security },
    },
  );
