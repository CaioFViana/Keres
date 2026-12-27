import { APP_RELEASE, ShowcaseSearchQuerySchema } from '@keres/shared';
import { Elysia, t } from 'elysia';
import { jwtShowcase } from '@/config/jwt';
import type { JWTPayload } from '@/index';
import { registrationSettingsService } from '@/services/admin/RegistrationSettingsService';
import { mediaStorageService } from '@/services/media-storage/MediaStorageService';
import { packService } from '@/services/story-packages/PackService';
import { publicationStorageService } from '@/services/publication/PublicationStorageService';
import { showcaseLogoStorageService } from '@/services/showcase/ShowcaseLogoStorageService';
import { showcaseService } from '@/services/showcase/ShowcaseService';
import { showcaseSettingsService } from '@/services/showcase/ShowcaseSettingsService';
import { AppError } from '@/utils/errors';
import { createAttemptLimiter } from '@/utils/rateLimiter';
import { publicDirectoryRoutes } from './publicDirectory.route';
import { publicReaderRoutes } from './publicReader.route';
import { publicDocumentRoutes } from './publicDocument.route';
import {
  manuscriptMetaOf,
  OwnerSchema,
  SnapshotSchema,
  slugify,
  VersionSchema,
} from './publicShapes';
import {
  DOWNLOAD_URL_TTL_SECONDS,
  signedPublicationUrl,
  verifyNsfwToken,
  verifyShowcaseToken,
} from './showcaseAccess';
import { openShowcaseStory } from './showcaseGate';
import { publicationCacheControl, publicationOr404 } from './showcasePublication';

/**
 * The public site. No route here requires authentication, and none of them returns anything a
 * story's owner has not chosen to publish.
 *
 * With the Showcase off (the default), everything here answers 404 - not 403: a server that does not
 * want a public face also does not need to announce that the feature exists. The landing page's
 * own calls (`/tiers`, `/contact`) live in `publicLanding.route.ts`, mounted next to this module
 * but outside its guard.
 */

/** The same window as /login: 5 attempts per 15 minutes, per story and per IP. */
const unlockLimiter = createAttemptLimiter({ maxAttempts: 5, windowMs: 15 * 60 * 1000 });

/** A single message for "does not exist" and "wrong password" - see the comment on `/unlock`. */
const UNLOCK_FAILURE = 'Incorrect password.';

/**
 * Whether this request may see NSFW showcase content: a live age-verified session (resolved by
 * the global derive, from Bearer or cookie), or - for one story - a content token issued to such
 * a session. Anything else sees only the safe catalog. Never throws.
 */
async function maySeeNsfw(
  user: JWTPayload | null,
  showcaseJwt: {
    verify: (token: string) => Promise<{ storyId?: string; nsfwOk?: boolean } | false>;
  },
  authorization: string | undefined,
  storyId: string,
): Promise<boolean> {
  if (await showcaseService.viewerIncludesNsfw(user)) {
    return true;
  }
  return verifyNsfwToken(showcaseJwt, authorization, storyId);
}

export const publicRoutes = new Elysia()
  // The global derive already resolves the session (Bearer or cookie) into `user` for every
  // request - this only declares the field for TypeScript, like the other modules do. Public
  // routes decide per endpoint whether it matters; nothing here 401s on a missing session.
  .decorate('user', null as JWTPayload | null)
  .use(jwtShowcase)
  .get(
    '/config',
    async () => {
      const settings = await showcaseSettingsService.getOrCreate();
      const registration = await registrationSettingsService.getOrCreate();
      return {
        showcaseEnabled: settings.isShowcaseEnabled,
        // The hosted web client sends a new person to sign in or register before anything else.
        // Absent on older servers: a client that finds no such field asks for nothing.
        requireAccountOnboarding: registration.requireAccountOnboarding,
        // Whether the root of this server is the landing page: the showcase offers its way back only then.
        landingEnabled: settings.isLandingEnabled,
        // Absent on older servers: a client that finds no such field publishes the legacy way.
        // A constant, not a setting: this server always takes client-compiled bytes.
        compiledUpload: true,
        // Absent on older servers: a client that finds no such field does not probe for news.
        // A constant, not a setting: this server always serves News and Timeline posts.
        newsPosts: true,
        // Whether the News and Timeline feeds answer only signed-in viewers. Absent on older
        // servers: a client that finds no such field treats the feeds as open, as they were.
        newsTimelineLoginRequired: settings.isNewsTimelineLoginRequired,
        serverVersion: APP_RELEASE.version,
        siteName: settings.siteName,
        sitePalette: settings.sitePalette,
        logoUrl:
          settings.logoContentType && settings.logoUpdatedAt
            ? `/api/public/showcase-logo?v=${settings.logoUpdatedAt.getTime()}`
            : null,
      };
    },
    {
      response: t.Object({
        showcaseEnabled: t.Boolean(),
        requireAccountOnboarding: t.Boolean(),
        landingEnabled: t.Boolean(),
        compiledUpload: t.Boolean(),
        newsPosts: t.Boolean(),
        newsTimelineLoginRequired: t.Boolean(),
        serverVersion: t.String(),
        siteName: t.String(),
        sitePalette: t.String(),
        logoUrl: t.Nullable(t.String()),
      }),
      detail: {
        summary: 'Showcase availability',
        description:
          'Whether this server exposes a public showcase. The only route in this module that answers while it is disabled (the landing calls live in their own module).',
        tags: ['Showcase'],
      },
    },
  )
  // Everything else only exists with the Showcase on.
  .guard({}, (app) =>
    app
      .onBeforeHandle(async ({ path }) => {
        if (path === '/api/public/config') {
          return;
        }
        if (!(await showcaseSettingsService.isEnabled())) {
          throw new AppError(404, 'Not found.');
        }
      })
      .get(
        '/showcase-logo',
        async ({ set, headers }) => {
          const settings = await showcaseSettingsService.getOrCreate();
          if (!settings.logoContentType || !settings.logoUpdatedAt) {
            throw new AppError(404, 'Not found.');
          }
          const body = await showcaseLogoStorageService.read();
          if (!body) {
            throw new AppError(404, 'Not found.');
          }
          // The `?v=` on the config URL changes on every upload, so an hour of caching is safe.
          const etag = `W/"showcase-logo-${settings.logoUpdatedAt.getTime()}"`;
          const cacheControl = 'public, max-age=3600';
          if (headers['if-none-match'] === etag) {
            return new Response(null, {
              status: 304,
              headers: { etag, 'cache-control': cacheControl },
            });
          }
          set.headers['content-type'] = settings.logoContentType;
          set.headers['etag'] = etag;
          set.headers['cache-control'] = cacheControl;
          return body;
        },
        {
          detail: {
            summary: 'The public site logo',
            description:
              'Serves the logo uploaded by the administrator. 404s while the showcase is disabled or no logo was uploaded.',
            tags: ['Showcase'],
          },
        },
      )
      .get(
        '/stories',
        async ({ set, headers, user, query }) => {
          const parsed = ShowcaseSearchQuerySchema.safeParse(query);
          if (!parsed.success) {
            throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid search.');
          }
          const includeNsfw = await showcaseService.viewerIncludesNsfw(user);
          // A listing asked for with filters or a page is a different answer from the whole one: its own tag.
          const etag = await showcaseService.listEtag(
            includeNsfw,
            Object.keys(query).length > 0 ? JSON.stringify(parsed.data) : '',
            user?.userId ?? null,
          );
          const cacheControl = 'public, max-age=0, must-revalidate';
          if (headers['if-none-match'] === etag) {
            // A raw `Response`: a 304 cannot have a body, and returning a value from here would make Elysia
            // build a response with a body on top of that status.
            return new Response(null, {
              status: 304,
              headers: { etag, 'cache-control': cacheControl },
            });
          }
          set.headers['etag'] = etag;
          // The site polls on an interval; without this every repeated visit would download the whole list.
          set.headers['cache-control'] = cacheControl;
          // The list of one viewer class never validates another's cache: the etag carries the
          // class, and a forged etag only earns a refetch of what the forger may already see.
          set.headers['vary'] = 'Authorization';
          const { items, total } = await showcaseService.searchStories(
            includeNsfw,
            parsed.data,
            user?.userId ?? null,
          );
          set.headers['x-total-count'] = String(total);
          return items;
        },
        {
          query: t.Object({
            q: t.Optional(t.String()),
            genre: t.Optional(t.String()),
            language: t.Optional(t.String()),
            type: t.Optional(t.String()),
            medium: t.Optional(t.String()),
            sort: t.Optional(t.String()),
            limit: t.Optional(t.String()),
            offset: t.Optional(t.String()),
          }),
          detail: {
            summary: 'List and search the public stories',
            description:
              'Password-protected stories are never included. Filter by text (q), genre, language, structure (type) and the medium of a released work; order by recent, title or author; cut a page with limit and offset (the match count rides in X-Total-Count). Without a query the whole list answers. Supports If-None-Match so the page can poll cheaply.',
            tags: ['Showcase'],
          },
        },
      )
      .get('/packs', async () => packService.listPublic(), {
        detail: {
          summary: 'List the public packs',
          description:
            'Packs whose author flagged them public. One shared with the server but left private is never included, the same rule the story listing follows.',
          tags: ['Showcase'],
        },
      })
      .get(
        '/packs/:packId',
        async ({ params }) => {
          const pack = await packService.getPublicById(params.packId);
          if (!pack) {
            // A private pack answers 404 rather than 403: it is not on offer here, and saying
            // "forbidden" would confirm it exists.
            throw new AppError(404, 'Not found.');
          }
          return pack;
        },
        {
          params: t.Object({ packId: t.String() }),
          detail: {
            summary: 'Download a public pack',
            description: 'Returns the pack whole. No account is needed.',
            tags: ['Showcase'],
          },
        },
      )
      .get(
        '/stories/:storyId',
        async ({ params, headers, jwtShowcase: showcaseJwt, user }) => {
          const entry = await showcaseService.getEntry(params.storyId);
          if (!entry) {
            throw new AppError(404, 'Not found.');
          }

          if (entry.visibility === 'password') {
            const unlocked = await verifyShowcaseToken(
              showcaseJwt,
              headers['authorization'],
              params.storyId,
            );
            if (!unlocked) {
              // Only this. No title, no author, no count of versions: a leaked link must not be interesting on its
              // own, and the 200 here confirms nothing the ULID in the address did not already say.
              return { storyId: params.storyId, protected: true as const };
            }
          }

          // Shadowbanned (deactivated owner/story) and NSFW-to-unverified answer like
          // unpublished: 404, indistinguishable from a story that was never there.
          const includeNsfw = await maySeeNsfw(
            user,
            showcaseJwt,
            headers['authorization'],
            params.storyId,
          );
          const detail = await showcaseService.getStoryDetail(
            params.storyId,
            includeNsfw,
            user?.userId ?? null,
          );
          if (!detail) {
            throw new AppError(404, 'Not found.');
          }
          return detail;
        },
        {
          params: t.Object({ storyId: t.String() }),
          response: t.Union([
            t.Object({ storyId: t.String(), protected: t.Literal(true) }),
            t.Object({
              storyId: t.String(),
              snapshot: SnapshotSchema,
              owner: OwnerSchema,
              versions: t.Array(VersionSchema),
              hasCover: t.Optional(t.Boolean()),
              workCovers: t.Optional(t.Array(t.String())),
              favoritesCount: t.Optional(t.Numeric({ minimum: 0 })),
              updatedAt: t.String(),
            }),
          ]),
          detail: {
            summary: 'A published story',
            description:
              'For a password-protected story without a valid unlock token, answers with a stub that carries no information about the story.',
            tags: ['Showcase'],
          },
        },
      )
      .get(
        '/stories/:storyId/cover',
        async ({ params, headers, query, jwtShowcase: showcaseJwt, set, user }) => {
          // The same gates as the story's page: a password, an adults-only shelf and a hidden story keep their cover too.
          await openShowcaseStory({
            storyId: params.storyId,
            user,
            showcaseJwt,
            credentials: [
              headers['authorization'],
              query.access ? `Showcase ${query.access}` : undefined,
            ],
          });
          const cover = await showcaseService.coverOf(params.storyId);
          const stored = cover ? await mediaStorageService.read(cover.hash) : null;
          if (!cover || !stored) {
            throw new AppError(404, 'Not found.');
          }
          set.headers['content-type'] = cover.mimeType;
          // Another-origin app clients under COEP may only embed a public image carrying CORP.
          set.headers['cross-origin-resource-policy'] = 'cross-origin';
          set.headers['x-content-type-options'] = 'nosniff';
          // A cover can change; an adults-only story's is not for a shared cache.
          set.headers['cache-control'] = (await showcaseService.isNsfwStory(params.storyId))
            ? 'private, max-age=300'
            : 'public, max-age=300';
          return stored.body;
        },
        {
          params: t.Object({ storyId: t.String() }),
          query: t.Object({ access: t.Optional(t.String()) }),
          detail: {
            summary: 'The cover of a published story',
            description:
              'The picture the author chose as the cover, as it is now. 404 when the story has none, or is not for this viewer.',
            tags: ['Showcase'],
          },
        },
      )
      .post(
        '/stories/:storyId/unlock',
        async ({ params, body, jwtShowcase: showcaseJwt, server, request, user }) => {
          const clientIp = server?.requestIP(request)?.address ?? 'unknown';
          if (!unlockLimiter.registerAttempt(`${params.storyId}:${clientIp}`)) {
            throw new AppError(429, 'Too many attempts. Try again later.');
          }

          // A single answer for "the story does not exist" and "wrong password". Telling them apart would turn
          // this endpoint into an existence oracle, undoing the silence GET /stories/:storyId deliberately
          // keeps.
          if (!(await showcaseService.verifyPassword(params.storyId, body.password))) {
            throw new AppError(401, UNLOCK_FAILURE);
          }

          unlockLimiter.clearAttempts(`${params.storyId}:${clientIp}`);
          // A verified adult keeps their gating through header-less fetches: the token carries
          // the proof, so downloads and the reader of an NSFW+password story keep working.
          const nsfwOk = await showcaseService.viewerIncludesNsfw(user);
          return {
            token: await showcaseJwt.sign(
              nsfwOk ? { storyId: params.storyId, nsfwOk: true } : { storyId: params.storyId },
            ),
          };
        },
        {
          params: t.Object({ storyId: t.String() }),
          body: t.Object({ password: t.String({ minLength: 1, maxLength: 200 }) }),
          detail: {
            summary: 'Unlock a password-protected story',
            description:
              'Returns a token scoped to this one story, valid for one hour. The site sends it back as `Authorization: Showcase <token>`.',
            tags: ['Showcase'],
          },
        },
      )
      .get(
        '/stories/:storyId/publications/:publicationId/download',
        async ({ params, headers, query, jwtShowcase: showcaseJwt, set, user }) => {
          await openShowcaseStory({
            storyId: params.storyId,
            user,
            showcaseJwt,
            credentials: [
              headers['authorization'],
              query.access ? `Showcase ${query.access}` : undefined,
            ],
          });

          // A version made only of a manuscript and/or the reader has no package to serve (nor, on S3,
          // a key to sign).
          const publication = await publicationOr404(
            params.storyId,
            params.publicationId,
            (candidate) => candidate.packageIncluded,
          );

          const fileName = `${slugify(
            (publication.snapshot as { title: string }).title,
          )}-${publication.label}.zip`;

          // On S3, redirect instead of relaying the bytes: keeping the API process from becoming a popular
          // story's bandwidth bottleneck is precisely why remote storage exists. On local disk there is no URL
          // to sign, so we serve it normally.
          const presigned = await publicationStorageService.presignedUrl(
            params.storyId,
            params.publicationId,
            DOWNLOAD_URL_TTL_SECONDS,
          );
          if (presigned) {
            set.status = 302;
            set.headers['location'] = presigned;
            return;
          }

          const body = await publicationStorageService.read(params.storyId, params.publicationId);
          if (!body) {
            throw new AppError(404, 'Not found.');
          }

          set.headers['content-type'] = 'application/zip';
          set.headers['content-disposition'] = `attachment; filename="${fileName}"`;
          set.headers['cache-control'] = await publicationCacheControl(params.storyId);
          return body;
        },
        {
          params: t.Object({ storyId: t.String(), publicationId: t.String() }),
          query: t.Object({ access: t.Optional(t.String()) }),
          detail: {
            summary: 'Download a published version',
            description:
              'Serves the story package (story.json + media), byte-identical to a client export so it imports straight back into the app.',
            tags: ['Showcase'],
          },
        },
      )
      .post(
        '/stories/:storyId/publications/:publicationId/download-url',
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
            (candidate) => candidate.packageIncluded,
          );

          // A token goes into the URL when the plain address would not open: password stories
          // (existing behavior), or a verified adult's NSFW download (the `nsfwOk` proof, so the
          // header-less download keeps the gating without carrying the session).
          return signedPublicationUrl({
            showcaseJwt,
            entry,
            storyId: params.storyId,
            publicationId: params.publicationId,
            includeNsfw,
            resource: 'download',
          });
        },
        {
          params: t.Object({ storyId: t.String(), publicationId: t.String() }),
          response: t.Object({ url: t.String() }),
          detail: {
            summary: 'Get a download link for a published version',
            description:
              'For a password-protected story, returns a link carrying a 60-second token, because a browser download cannot send an Authorization header.',
            tags: ['Showcase'],
          },
        },
      )
      .get(
        '/stories/:storyId/publications/:publicationId/manuscript/download',
        async ({ params, headers, query, jwtShowcase: showcaseJwt, set, user }) => {
          await openShowcaseStory({
            storyId: params.storyId,
            user,
            showcaseJwt,
            credentials: [
              headers['authorization'],
              query.access ? `Showcase ${query.access}` : undefined,
            ],
          });

          const publication = await showcaseService.getPublication(
            params.storyId,
            params.publicationId,
          );
          // A version published without a manuscript answers like a version that was never
          // published: there is nothing to say beyond "not found".
          const meta = publication ? manuscriptMetaOf(publication) : null;
          if (!publication || !meta) {
            throw new AppError(404, 'Not found.');
          }

          const fileName = `${slugify(
            (publication.snapshot as { title: string }).title,
          )}-${publication.label}-manuscript.${meta.extension}`;

          const presigned = await publicationStorageService.presignedManuscriptUrl(
            params.storyId,
            params.publicationId,
            meta.extension,
            DOWNLOAD_URL_TTL_SECONDS,
          );
          if (presigned) {
            set.status = 302;
            set.headers['location'] = presigned;
            return;
          }

          const body = await publicationStorageService.readManuscript(
            params.storyId,
            params.publicationId,
            meta.extension,
          );
          if (!body) {
            throw new AppError(404, 'Not found.');
          }

          set.headers['content-type'] = meta.mimeType;
          set.headers['content-disposition'] = `attachment; filename="${fileName}"`;
          set.headers['cache-control'] = await publicationCacheControl(params.storyId);
          return body;
        },
        {
          params: t.Object({ storyId: t.String(), publicationId: t.String() }),
          query: t.Object({ access: t.Optional(t.String()) }),
          detail: {
            summary: 'Download a published version manuscript',
            description:
              'Serves the readable manuscript published alongside the version, in the rendition the owner chose.',
            tags: ['Showcase'],
          },
        },
      )
      .post(
        '/stories/:storyId/publications/:publicationId/manuscript/download-url',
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
            (candidate) => manuscriptMetaOf(candidate) !== null,
          );

          return signedPublicationUrl({
            showcaseJwt,
            entry,
            storyId: params.storyId,
            publicationId: params.publicationId,
            includeNsfw,
            resource: 'manuscript/download',
          });
        },
        {
          params: t.Object({ storyId: t.String(), publicationId: t.String() }),
          response: t.Object({ url: t.String() }),
          detail: {
            summary: 'Get a download link for a published version manuscript',
            description:
              'For a password-protected story, returns a link carrying a 60-second token, because a browser download cannot send an Authorization header.',
            tags: ['Showcase'],
          },
        },
      ),
  )
  .use(publicDirectoryRoutes)
  .use(publicReaderRoutes)
  .use(publicDocumentRoutes);
