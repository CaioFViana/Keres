import { swagger } from '@elysiajs/swagger';
import { APP_RELEASE, SYNC_PROTOCOL_RANGE } from '@keres/shared';
import { Elysia } from 'elysia';
import { adminRoutes } from './modules/admin/admin.route';
import {
  ageVerificationEventsRoutes,
  ageVerificationPublicRoutes,
} from './modules/age-verification/ageVerification.route';
import { authRoutes } from './modules/auth/auth.route';
import { SERVER_TERMS_UPDATED_AT, SERVER_TERMS_VERSION, serverTermsFor } from './legal/serverTerms';
import {
  PRIVACY_POLICY_UPDATED_AT,
  PRIVACY_POLICY_VERSION,
  privacyPolicyFor,
} from './legal/privacyPolicy';
import { ageVerificationMode } from './services/age-verification/ageVerificationMode';
import { packRoutes } from './modules/pack/pack.route';
import { friendRoutes } from './modules/friend/friend.route';
import { storyInvitationRoutes } from './modules/friend/storyInvitation.route';
import { messageRoutes } from './modules/message/message.route';
import { notificationRoutes } from './modules/notification/notification.route';
import { mediaRoutes } from './modules/media/media.route';
import { paymentRoutes, paymentEventsRoutes } from './modules/payments/payment.route';
import { publicLandingRoutes } from './modules/public/publicLanding.route';
import { publicNewsRoutes } from './modules/public/publicNews.route';
import { publicRoutes } from './modules/public/public.route';
import { publicationRoutes } from './modules/story/publication.route';
import { storyRoutes } from './modules/story/story.route';
import { storyReportRoutes } from './modules/story/storyReport.route';
import { storyPermissionRoutes } from './modules/story-permission/storyPermission.route';
import { syncRoute } from './modules/sync/sync.route';
import { userNewsPostRoutes } from './modules/user/userNewsPost.route';
import { userRoutes } from './modules/user/user.route';
import { wsRoutes } from './modules/web-socket/webSocket.route';

/**
 * Keres's HTTP contract. The hosted interface occupies the origin (`/`, `/admin`, `/showcase`);
 * every programmatic route, WebSocket and documentation included, lives here.
 */
export const API_PREFIX = '/api';

/** Routes that disappeared from the root in the move to `/api`; they must never fall into the SPA fallback. */
export const LEGACY_API_PATH_PREFIXES = [
  '/auth',
  '/sync',
  '/stories',
  '/media',
  '/story-permissions',
  '/friend',
  '/user',
  '/ws',
  '/public',
  '/swagger',
  '/kerescheck',
  '/admin/api',
];

export function isApiOrLegacyApiPath(pathname: string): boolean {
  return [API_PREFIX, ...LEGACY_API_PATH_PREFIXES].some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

const scalarCss = `
  .light-mode {
    --scalar-color-accent: #6200EE;
    --scalar-background-1: #FFFFFF;
    --scalar-background-2: #F5F5F5;
    --scalar-background-3: #F5F5F5;
    --scalar-background-accent: #EADDFF;
    --scalar-color-1: #000000;
    --scalar-color-2: #666666;
    --scalar-color-3: #666666;
    --scalar-border-color: #E0E0E0;
  }
  .dark-mode {
    --scalar-color-accent: #BB86FC;
    --scalar-background-1: #121212;
    --scalar-background-2: #1E1E1E;
    --scalar-background-3: #1E1E1E;
    --scalar-background-accent: #4F378B;
    --scalar-color-1: #FFFFFF;
    --scalar-color-2: #AAAAAA;
    --scalar-color-3: #AAAAAA;
    --scalar-border-color: #333333;
  }
`;

/** Mounts the API below `/api`; the main app only hosts the static UIs. */
export function createApiRoutes() {
  return new Elysia({ prefix: API_PREFIX })
    .use(
      swagger({
        path: '/swagger',
        provider: 'scalar',
        scalarConfig: { theme: 'none', customCss: scalarCss },
        documentation: {
          info: { title: 'Keres API Documentation', version: APP_RELEASE.version },
          components: {
            securitySchemes: {
              bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
            },
          },
          security: [{ bearerAuth: [] }],
        },
      }),
    )
    .get(
      '/kerescheck',
      ({ set }) => {
        set.status = 200;
        /**
         * `version` is the release, kept first and unchanged because every existing client reads
         * it. `syncProtocol` is what compatibility is actually decided on - see
         * `packages/shared/metadata/SyncProtocol.ts`. The two move independently: most releases
         * bump the first and leave the second alone.
         */
        // `notificationSummary` is a capability flag, not a protocol version: old clients ignore
        // the extra field, new clients fall back to the reads they already had when it is absent.
        return {
          version: APP_RELEASE.version,
          syncProtocol: SYNC_PROTOCOL_RANGE,
          notificationSummary: true,
        };
      },
      {
        detail: {
          summary: 'Check API Status',
          description:
            'Returns this server release and the synchronization protocol range it supports. ' +
            'A client compares its own protocol version against that range before registering.',
          tags: ['Health Check'],
        },
      },
    )
    .get(
      '/keres-tos',
      ({ set }) => {
        set.status = 200;
        // Public on purpose: a person reads and accepts these terms *before* creating an
        // account, and a client keeps a local copy to show again without asking the server.
        // Third-party operators serve their own text here - this is always this server's rules.
        // The text of the mode this server runs in: a server without verification says so in its terms.
        const terms = serverTermsFor(ageVerificationMode());
        return {
          version: SERVER_TERMS_VERSION,
          updatedAt: SERVER_TERMS_UPDATED_AT,
          en: terms.en,
          pt: terms.pt,
        };
      },
      {
        detail: {
          summary: "This server's terms of service",
          description:
            'Returns the versioned terms of service of this server in every supported language. ' +
            'A client presents them at registration and records which version was accepted.',
          tags: ['Health Check'],
        },
      },
    )
    .get(
      '/keres-privacy',
      ({ set }) => {
        set.status = 200;
        // Public on purpose, like the terms: a person reads the policy *before* creating an
        // account, the site renders it as the public legal page, and a client keeps track of
        // which version applies. Third-party operators serve their own text here.
        const policy = privacyPolicyFor(ageVerificationMode());
        return {
          version: PRIVACY_POLICY_VERSION,
          updatedAt: PRIVACY_POLICY_UPDATED_AT,
          en: policy.en,
          pt: policy.pt,
        };
      },
      {
        detail: {
          summary: "This server's privacy policy",
          description:
            'Returns the versioned privacy policy of this server in every supported language. ' +
            'A client presents it at registration and the site renders it as a public page.',
          tags: ['Health Check'],
        },
      },
    )
    .group('/admin', (app) => app.use(adminRoutes))
    .group('/auth', (app) => app.use(authRoutes))
    .group('/sync', (app) => app.use(syncRoute))
    .group('/stories', (app) => app.use(storyRoutes).use(storyReportRoutes).use(publicationRoutes))
    .group('/media', (app) => app.use(mediaRoutes))
    .group('/story-permissions', (app) => app.use(storyPermissionRoutes))
    .group('/friend/story-invitations', (app) => app.use(storyInvitationRoutes))
    .group('/friend', (app) => app.use(friendRoutes))
    .group('/messages', (app) => app.use(messageRoutes))
    .group('/notifications', (app) => app.use(notificationRoutes))
    .group('/payments', (app) => app.use(paymentEventsRoutes).use(paymentRoutes))
    .group('/age-verification', (app) =>
      app.use(ageVerificationEventsRoutes).use(ageVerificationPublicRoutes),
    )
    .group('/packs', (app) => app.use(packRoutes))
    .group('/user', (app) => app.use(userRoutes).use(userNewsPostRoutes))
    .group('/ws', (app) => app.use(wsRoutes))
    .group('/public', (app) =>
      app.use(publicRoutes).use(publicLandingRoutes).use(publicNewsRoutes),
    );
}
