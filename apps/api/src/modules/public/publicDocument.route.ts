import { t, Elysia } from 'elysia';
import { jwtShowcase } from '@/config/jwt';
import type { JWTPayload } from '@/index';
import { publicationStorageService } from '@/services/publication/PublicationStorageService';
import { showcaseService } from '@/services/showcase/ShowcaseService';
import { showcaseSettingsService } from '@/services/showcase/ShowcaseSettingsService';
import { AppError } from '@/utils/errors';
import { signedPublicationUrl } from './showcaseAccess';
import { openShowcaseStory } from './showcaseGate';
import { publicationOr404 } from './showcasePublication';

/**
 * The compiled story document of a published version: its zip bytes, and the
 * address that opens them. Mirrors `publicReader.route.ts` gate for gate;
 * the document carries no script, so no CSP of its own is needed — the app
 * validates it against the shared schema before reading a single span.
 */

export const publicDocumentRoutes = new Elysia()
  .decorate('user', null as JWTPayload | null)
  .use(jwtShowcase)
  .onBeforeHandle(async () => {
    if (!(await showcaseSettingsService.isEnabled())) {
      throw new AppError(404, 'Not found.');
    }
  })
  .get(
    '/stories/:storyId/publications/:publicationId/document',
    async ({ params, headers, query, jwtShowcase: showcaseJwt, set, user }) => {
      const { entry } = await openShowcaseStory({
        storyId: params.storyId,
        user,
        showcaseJwt,
        credentials: [
          headers['authorization'],
          query.access ? `Showcase ${query.access}` : undefined,
        ],
      });

      await publicationOr404(
        params.storyId,
        params.publicationId,
        (candidate) => candidate.documentByteSize != null,
      );
      const body = await publicationStorageService.readDocument(
        params.storyId,
        params.publicationId,
      );
      if (!body) {
        throw new AppError(404, 'Not found.');
      }

      set.headers['content-type'] = 'application/zip';
      set.headers['x-content-type-options'] = 'nosniff';
      set.headers['referrer-policy'] = 'no-referrer';
      set.headers['cache-control'] =
        entry.visibility === 'password' || (await showcaseService.isNsfwStory(params.storyId))
          ? 'private, no-store'
          : 'public, max-age=31536000, immutable';
      return body;
    },
    {
      params: t.Object({ storyId: t.String(), publicationId: t.String() }),
      query: t.Object({ access: t.Optional(t.String()) }),
      detail: {
        summary: 'The compiled story document of a published version',
        description:
          'Serves the document zip published alongside the version, for native in-app reading. Gated exactly like the online reader.',
        tags: ['Showcase'],
      },
    },
  )
  .post(
    '/stories/:storyId/publications/:publicationId/document/url',
    async ({ params, headers, jwtShowcase: showcaseJwt, user }) => {
      const { entry, includeNsfw } = await openShowcaseStory({
        storyId: params.storyId,
        user,
        showcaseJwt,
        credentials: [headers['authorization']],
      });
      await publicationOr404(
        params.storyId,
        params.publicationId,
        (candidate) => candidate.documentByteSize != null,
      );

      return signedPublicationUrl({
        showcaseJwt,
        entry,
        storyId: params.storyId,
        publicationId: params.publicationId,
        includeNsfw,
        resource: 'document',
      });
    },
    {
      params: t.Object({ storyId: t.String(), publicationId: t.String() }),
      response: t.Object({ url: t.String() }),
      detail: {
        summary: 'Get the address of the compiled story document of a published version',
        description:
          'For a password-protected story, the address carries a 60-second token, because a header-less fetch cannot send the unlock.',
        tags: ['Showcase'],
      },
    },
  );
