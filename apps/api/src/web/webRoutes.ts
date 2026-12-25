import { Elysia } from 'elysia';
import { existsSync, readFileSync, statSync } from 'fs';
import { desktopIconPath } from '@/config/resourceRoot';
import { isApiOrLegacyApiPath } from '@/api';
import { deliverDistFile, distDelivery } from '@/services/static-delivery/distStaticDelivery';
import {
  HOSTED_CLIENT_PATH_PREFIX,
  hostedClientRelativePath,
  isHostedClientPath,
  isShowcasePath,
  resolveHostedClientFile,
  SHOWCASE_PATH_PREFIX,
} from '@/services/static-delivery/hostedClient';
import {
  hostedClientDelivery,
  hostedClientDeliveryInput,
} from '@/services/static-delivery/hostedClientDelivery';
import { sendStaticDelivery } from '@/services/static-delivery/staticDelivery';
import {
  applyAdminUiSecurityHeaders,
  applyClientAppIsolationHeaders,
  applyRobotsNoindexHeader,
} from '@/services/static-delivery/uiSecurityHeaders';
import { injectHead, type HeadInjection } from '@/services/showcase/headInjection';
import { ogCardService, type OgCardKind } from '@/services/showcase/ogCardService';
import { buildRobotsTxt } from '@/services/showcase/robotsTxt';
import { sitemapService } from '@/services/showcase/SitemapService';
import { buildSitemapXml } from '@/services/showcase/sitemapXml';
import { showcaseSettingsService } from '@/services/showcase/ShowcaseSettingsService';
import { logger } from '@/utils/logger';
import type { WebSurface, WebSurfaces } from './webSurfaces';

type Reply = { status?: number | string; headers: Record<string, string | number> };
type Served = Uint8Array | string | Response | { message: string };

const NOT_FOUND = { message: 'Not found' };

function notFound(set: Reply): { message: string } {
  set.status = 404;
  return NOT_FOUND;
}

function redirect(set: Reply, location: string): void {
  set.status = 302;
  set.headers.location = location;
}

/**
 * An HTML entry page, with the headers every co-hosted page carries. Delivered like a dist file
 * (compression, `ETag`, a bodiless `304` when the browser comes back with its tag), but revalidated
 * on every visit: the page names its bundle by hash, so a kept copy would go on asking for the
 * previous build - whose hashed files a rebuild may have removed. The hashed files themselves are
 * kept for a year (see `distFileCacheControl`).
 */
async function servePage(
  set: Reply,
  surface: WebSurface,
  request: Request,
  head: HeadInjection | null = null,
): Promise<Served> {
  applyAdminUiSecurityHeaders(set);
  const stats = statSync(surface.indexPath);
  const delivery = await distDelivery.deliver({
    // A head-injected shell is a different page from the static one: its own cache entry,
    // versioned by the head token so a title or cover change revalidates immediately.
    key: head ? `${surface.indexPath}#${head.cacheToken}` : surface.indexPath,
    version: `${stats.mtimeMs}-${stats.size}${head ? `#${head.cacheToken}` : ''}`,
    contentType: 'text/html; charset=utf-8',
    cacheControl: 'no-cache',
    // Node/Vitest has no `Bun.file`; the HTML is tiny so a sync read is fine.
    load: () => {
      const html = readFileSync(surface.indexPath, 'utf8');
      return new TextEncoder().encode(head ? injectHead(html, head) : html);
    },
    request: {
      acceptEncoding: request.headers.get('accept-encoding'),
      ifNoneMatch: request.headers.get('if-none-match'),
    },
  });
  return sendStaticDelivery(set, delivery);
}

/**
 * The admin panel: a file of its build, or - for a route of the panel that is not a file (say,
 * /admin/users, which React Router resolves in the browser) - the same index.html. Without that
 * fallback an F5 on /admin/users would give a 404.
 *
 * Shared by `/admin` and `/admin/*`: the router sees them as two paths, and only one of them used to be
 * registered, so `/admin` fell to the catch-all and was sent to the root while `/admin/` opened the panel.
 */
async function serveAdminUi(
  admin: WebSurface,
  set: Reply,
  request: Request,
  requestPath: string,
): Promise<Served> {
  // Do not let the removed `/admin/api/*` contract become a 200 with index.html.
  if (requestPath === '/admin/api' || requestPath.startsWith('/admin/api/')) {
    return notFound(set);
  }
  if (!admin.available) {
    set.status = 404;
    return { message: "Admin UI not built. Run 'bun run build' in apps/api first." };
  }
  applyAdminUiSecurityHeaders(set);
  // A file of the build (compressed and cacheable, see `StaticDelivery`)...
  const file = await deliverDistFile(admin.distPath, requestPath.slice('/admin'.length), request);
  if (file) return sendStaticDelivery(set, file);
  // ...otherwise, the SPA fallback.
  return servePage(set, admin, request);
}

/**
 * The hosted client: its entry page and everything it loads, all under `/client`. The entry is what the
 * administrator can switch off (`isHostedClientEnabled`); the assets it asks for are served regardless,
 * as they always were - without the entry nobody asks for them, and a database query per asset would be
 * a poor trade.
 */
async function serveHostedClient(
  client: WebSurface,
  set: Reply,
  request: Request,
): Promise<Served> {
  if (!client.available) {
    return notFound(set);
  }
  const resolved = resolveHostedClientFile(
    client.distPath,
    hostedClientRelativePath(new URL(request.url).pathname),
  );
  if (!resolved) {
    return notFound(set);
  }
  // The same default as the root had: on while the database is starting up or is down.
  if (resolved.html && !(await showcaseSettingsService.isHostedClientEnabled().catch(() => true))) {
    return notFound(set);
  }
  const delivery = await hostedClientDelivery.deliver({
    ...hostedClientDeliveryInput(client.distPath, resolved.filePath, resolved.html),
    request: {
      acceptEncoding: request.headers.get('accept-encoding'),
      ifNoneMatch: request.headers.get('if-none-match'),
    },
  });
  applyClientAppIsolationHeaders(set);
  // Only the entry page is marked: assets carry no indexable content, and the panel gets
  // the same header from the after-handle hook below (docs/structure/seo.md, decision 4).
  if (resolved.html) {
    applyRobotsNoindexHeader(set);
  }
  return sendStaticDelivery(set, delivery);
}

/**
 * The static files of a bundle whose pages live elsewhere, under the prefix Vite built them for. The
 * showcase and the landing page are served that way: mounting their files directly at `/` would make
 * them shadow the API routes, so the pages are served at `/showcase` and `/`, and only what the pages
 * load comes from here.
 */
function prefixedStatics(surface: WebSurface, prefix: string) {
  return async ({
    set,
    request,
    path: requestPath,
  }: {
    set: Reply;
    request: Request;
    path: string;
  }) => {
    const file = surface.available
      ? await deliverDistFile(surface.distPath, requestPath.slice(prefix.length), request)
      : null;
    if (!file) {
      return notFound(set);
    }
    return sendStaticDelivery(set, file);
  };
}

/**
 * Whether this server wants to be found (docs/structure/seo.md): the single gate behind
 * robots.txt allowances, the sitemap and every injected head tag. A database that cannot
 * answer reads as off - discovery is opt-in, never accidental.
 */
async function isDiscoverable(): Promise<boolean> {
  return showcaseSettingsService.isSearchEngineDiscoverable().catch(() => false);
}

/**
 * The head tags of one public showcase route, or null to serve the static shell unchanged:
 * discovery off, an unknown entity, or a failed lookup all fall back to the generic tags
 * the bundle shipped - injection is progressive enhancement, never a reason to fail a page.
 */
async function showcaseHead(request: Request): Promise<HeadInjection | null> {
  if (!(await isDiscoverable())) return null;
  const url = new URL(request.url);
  const segments = url.pathname.split('/').filter(Boolean);
  const rest = segments.slice(1); // after `showcase`
  try {
    if (rest[0] === 'story' && rest[1]) {
      const storyId = decodeURIComponent(rest[1]);
      const canonical =
        rest[2] === 'read'
          ? `${url.origin}/showcase/story/${encodeURIComponent(storyId)}`
          : undefined;
      return await ogCardService.headFor(
        'story',
        storyId,
        url.href,
        url.origin,
        undefined,
        canonical,
      );
    }
    if (rest[0] === 'author' && rest[1]) {
      return await ogCardService.headFor(
        'author',
        decodeURIComponent(rest[1]),
        url.href,
        url.origin,
      );
    }
    if (rest[0] === 'news' && rest[1]) {
      return await ogCardService.headFor(
        'post',
        decodeURIComponent(rest[1]),
        url.href,
        url.origin,
        'official',
      );
    }
    if (rest[0] === 'timeline' && rest[1]) {
      return await ogCardService.headFor(
        'post',
        decodeURIComponent(rest[1]),
        url.href,
        url.origin,
        'user',
      );
    }
    if (rest[0] === 'pack' && rest[1]) {
      return await ogCardService.headFor('pack', decodeURIComponent(rest[1]), url.href, url.origin);
    }
    return await ogCardService.headFor('generic', '', url.href, url.origin);
  } catch (error) {
    logger.error('[web] head injection lookup failed; serving the static shell:', error);
    return null;
  }
}

/** The landing's own head: a news detail gets its post's tags, the index pages the generic card. */
async function landingHead(request: Request): Promise<HeadInjection | null> {
  if (!(await isDiscoverable())) return null;
  const url = new URL(request.url);
  const segments = url.pathname.split('/').filter(Boolean);
  try {
    if (segments[0] === 'news' && segments[1]) {
      return await ogCardService.headFor(
        'post',
        decodeURIComponent(segments[1]),
        url.href,
        url.origin,
        'official',
      );
    }
    if (segments.length === 0 || (segments[0] === 'news' && segments.length === 1)) {
      return await ogCardService.headFor('generic', '', url.href, url.origin);
    }
    return null;
  } catch (error) {
    logger.error('[web] landing head injection lookup failed; serving the static shell:', error);
    return null;
  }
}

/** The landing page for one of its own paths (`/terms`, `/privacy`): only while the landing is built and switched on. */
async function serveLandingDocument(
  landing: WebSurface,
  set: Reply,
  request: Request,
): Promise<Served> {
  const settings = await showcaseSettingsService.getOrCreate().catch(() => null);
  if (landing.available && (settings?.isLandingEnabled ?? false)) {
    return servePage(set, landing, request, await landingHead(request));
  }
  return notFound(set);
}

/**
 * What answers before the API's routes: the root, the hosted client and the favicon.
 *
 * The root resolves in order: the landing page when the administrator enabled it, the hosted client at
 * /client, the showcase, and finally the API docs. Each step needs both its build and its switch - an
 * enabled page whose bundle was never built falls through to the next, so the root always answers with
 * something useful. It has never depended on the database: while it is starting up or is down, the
 * defaults (landing off, client on) apply rather than trading a useful page for a 503.
 */
export function webEntryRoutes(surfaces: WebSurfaces) {
  const { admin, showcase, landing, client } = surfaces;
  /** Fallback before any build exists - the same PNG desktop uses, not copied into the apps. */
  const desktopIconFilePath = desktopIconPath();

  return (
    new Elysia()
      .get(
        '/',
        async ({ set, request }) => {
          const settings = await showcaseSettingsService.getOrCreate().catch(() => null);
          const landingEnabled = settings?.isLandingEnabled ?? false;
          const hostedClientEnabled = settings?.isHostedClientEnabled ?? true;
          if (landing.available && landingEnabled) {
            return servePage(set, landing, request, await landingHead(request));
          }
          if (client.available && hostedClientEnabled) {
            return redirect(set, `${HOSTED_CLIENT_PATH_PREFIX}/`);
          }
          if (showcase.available && (await showcaseSettingsService.isEnabled())) {
            return redirect(set, SHOWCASE_PATH_PREFIX);
          }
          return redirect(set, '/api/swagger');
        },
        {
          detail: {
            summary: 'Origin root (landing, hosted client, showcase or Swagger)',
            description:
              'Serves the landing page when enabled, else redirects to the hosted web client at /client, the showcase, or the API docs.',
            tags: ['Client'],
          },
        },
      )
      // `/client` and `/client/` are one path to the router, so there is no redirect between them: it
      // would answer itself forever. The entry is the same either way.
      .get('/client', ({ set, request }) => serveHostedClient(client, set, request), {
        detail: { summary: 'Hosted Keres client (entry)', tags: ['Client'] },
      })
      .get('/client/*', ({ set, request }) => serveHostedClient(client, set, request), {
        detail: {
          summary: 'Hosted Keres client',
          description:
            'Serves the web export of apps/client built for /client (KERES_WEB_BASE_URL), with COOP/COEP so expo-sqlite can use SharedArrayBuffer. A path with no file falls back to the entry page.',
          tags: ['Client'],
        },
      })
      // The landing's own pages - the server's terms and its privacy policy. They are the landing's single page, which
      // reads its path and shows the document; with no landing there is no such page, so they answer 404 instead of
      // sending the visitor somewhere that does not say what they asked for.
      .get('/terms', ({ set, request }) => serveLandingDocument(landing, set, request), {
        detail: {
          summary: 'Terms of service page of the landing',
          description:
            'The landing page, opened on the terms. 404 while the landing is off or not built.',
          tags: ['Client'],
        },
      })
      .get('/privacy', ({ set, request }) => serveLandingDocument(landing, set, request), {
        detail: {
          summary: 'Privacy policy page of the landing',
          description:
            'The landing page, opened on the privacy policy. 404 while the landing is off or not built.',
          tags: ['Client'],
        },
      })
      // The landing's blog: list and post detail are the same single page reading its path,
      // like the legal documents. Registered before the API fallback would redirect a reload to /.
      .get('/news', ({ set, request }) => serveLandingDocument(landing, set, request), {
        detail: {
          summary: 'News list page of the landing',
          description:
            'The landing page opened on its official posts list. 404 while the landing is off or not built.',
          tags: ['Client'],
        },
      })
      .get('/news/*', ({ set, request }) => serveLandingDocument(landing, set, request), {
        detail: {
          summary: 'News post page of the landing',
          description:
            'The landing page opened on one official post. 404 while the landing is off or not built.',
          tags: ['Client'],
        },
      })
      // The crawl policy (docs/structure/seo.md): deny-all until the administrator turns
      // search-engine discovery on; the builder keeps every blocked agent blocked either
      // way. A database that is down answers deny-all, never open.
      .get(
        '/robots.txt',
        async ({ set, request }) => {
          const settings = await showcaseSettingsService.getOrCreate().catch(() => null);
          set.headers['content-type'] = 'text/plain; charset=utf-8';
          set.headers['cache-control'] = 'public, max-age=300';
          return buildRobotsTxt({
            discoverable: settings?.isSearchEngineDiscoverable ?? false,
            origin: new URL(request.url).origin,
          });
        },
        {
          detail: {
            summary: 'Robots crawl policy',
            description:
              'Deny-all until the administrator enables search-engine discovery; AI training crawlers stay disallowed in every job.',
            tags: ['Client'],
          },
        },
      )
      // The public URLs of this server (docs/structure/seo.md): advertised only while
      // discovery is on and a surface is enabled - with nothing to advertise the answer is
      // 404, never an empty urlset pretending otherwise.
      .get(
        '/sitemap.xml',
        async ({ set, request }) => {
          const entries = await sitemapService.entries().catch(() => []);
          if (entries.length === 0) {
            return notFound(set);
          }
          set.headers['content-type'] = 'application/xml; charset=utf-8';
          set.headers['cache-control'] = 'public, max-age=3600';
          return buildSitemapXml(entries, new URL(request.url).origin);
        },
        {
          detail: {
            summary: 'Sitemap of the public pages',
            description:
              'Canonical public URLs (landing, showcase stories, authors, posts, packs) with lastmod. 404 while search-engine discovery is off or nothing is enabled.',
            tags: ['Client'],
          },
        },
      )
      // The generated social cards (docs/structure/seo.md, decision 3): one PNG per entity
      // version, addressed by the token the injected head carries. Discovery off, an
      // unknown kind or an invisible entity answers 404 - there is no card to show.
      .get(
        '/showcase/og/*',
        async ({ set, request, path: requestPath }) => {
          if (!(await isDiscoverable())) {
            return notFound(set);
          }
          const segments = requestPath
            .slice('/showcase/og/'.length)
            .split('/')
            .filter(Boolean)
            .map((segment) => decodeURIComponent(segment));
          const kind = segments[0] as OgCardKind | undefined;
          const kinds: OgCardKind[] = ['story', 'post', 'author', 'pack', 'generic'];
          if (!kind || !kinds.includes(kind)) {
            return notFound(set);
          }
          const id = kind === 'generic' ? '' : (segments[1]?.replace(/\.png$/, '') ?? '');
          if (kind !== 'generic' && !id) {
            return notFound(set);
          }
          let card: Awaited<ReturnType<typeof ogCardService.getCardPng>>;
          try {
            card = await ogCardService.getCardPng(kind, id);
          } catch (error) {
            logger.error('[web] social card render failed:', error);
            return notFound(set);
          }
          if (!card) {
            return notFound(set);
          }
          const version = new URL(request.url).searchParams.get('v');
          set.headers['content-type'] = 'image/png';
          set.headers['etag'] = `"og-${card.token}"`;
          set.headers['cache-control'] =
            version === card.token
              ? 'public, max-age=31536000, immutable'
              : 'public, max-age=0, must-revalidate';
          return new Uint8Array(card.png);
        },
        {
          detail: {
            summary: 'Generated social card image',
            description:
              'The 1200x630 PNG every public page previews with, addressed by its version token. 404 while discovery is off or the entity is not public.',
            tags: ['Showcase'],
          },
        },
      )
      .get(
        '/favicon.ico',
        ({ set }) => {
          // The panel, the public site and the landing page generate the same .ico, from the same
          // PNG - any one works. Looking in all keeps the tab from having no icon on a server that
          // only built one of them; the client's PNG is the last resort, for when no build exists yet.
          const generatedIcoPath = [admin, showcase, landing]
            .map((surface) => surface.faviconPath)
            .find((candidate) => existsSync(candidate));
          const filePath = generatedIcoPath ?? desktopIconFilePath;
          if (!existsSync(filePath)) {
            return notFound(set);
          }
          set.headers['content-type'] = generatedIcoPath ? 'image/x-icon' : 'image/png';
          set.headers['cache-control'] = 'public, max-age=86400';
          // `readFileSync` instead of `Bun.file`: this route is hit by the Node/Vitest suite
          // (`kerescheck.test.ts`) as well as Bun in production. The file is a few KB.
          return new Uint8Array(readFileSync(filePath));
        },
        {
          detail: {
            summary: 'Favicon',
            description:
              'Serves the ICO generated at web build time from apps/client desktop_icon.png (same source as apps/desktop).',
            tags: ['Admin'],
          },
        },
      )
  );
}

/**
 * What answers after the API's routes: the panel, the showcase's pages and files, the landing page's
 * files and the fallback to the root. Registered last so none of it can shadow an API route.
 */
export function webPageRoutes(surfaces: WebSurfaces) {
  const { admin, showcase, landing, client } = surfaces;

  const serveShowcase = async ({ set, request }: { set: Reply; request: Request }) => {
    if (!showcase.available || !(await showcaseSettingsService.isEnabled())) {
      return notFound(set);
    }
    return servePage(set, showcase, request, await showcaseHead(request));
  };

  return (
    new Elysia()
      .onAfterHandle(({ request, set }) => {
        const pathname = new URL(request.url).pathname;
        if (isHostedClientPath(pathname)) {
          applyClientAppIsolationHeaders(set);
          return;
        }
        if (
          pathname.startsWith('/admin') ||
          isShowcasePath(pathname) ||
          pathname.startsWith('/_showcase') ||
          pathname.startsWith('/_landing')
        ) {
          applyAdminUiSecurityHeaders(set);
        }
        if (pathname.startsWith('/admin')) {
          applyRobotsNoindexHeader(set);
        }
      })
      // No compatibility shim: before the panel fallback could return its HTML, the old
      // administrative endpoints receive the same JSON 404 as any removed API route.
      .all('/admin/api', ({ set }) => notFound(set))
      .all('/admin/api/*', ({ set }) => notFound(set))
      .get(
        '/admin',
        ({ set, request, path: requestPath }) => serveAdminUi(admin, set, request, requestPath),
        {
          detail: {
            summary: 'Admin panel (single-page app, entry without the slash)',
            tags: ['Admin'],
          },
        },
      )
      .get(
        '/admin/*',
        ({ set, request, path: requestPath }) => serveAdminUi(admin, set, request, requestPath),
        {
          detail: {
            summary: 'Admin panel (single-page app)',
            description: 'Serves the built apps/web SPA and its client-side routes.',
            tags: ['Admin'],
          },
        },
      )
      .get('/app', ({ set }) => redirect(set, '/'), {
        detail: {
          summary: 'Legacy hosted-client path',
          description:
            'The web client used to live at /app, and then at the root; it is under /client now.',
          tags: ['Client'],
        },
      })
      .get('/app/*', ({ set }) => redirect(set, '/'), {
        detail: { summary: 'Legacy hosted-client path', tags: ['Client'] },
      })
      .get('/showcase', serveShowcase, {
        detail: {
          summary: 'Public showcase',
          description: 'Lists stories published on this server.',
          tags: ['Showcase'],
        },
      })
      .get('/showcase/*', serveShowcase, {
        detail: { summary: 'Public showcase (SPA fallback)', tags: ['Showcase'] },
      })
      // Their pages are served at the root and at /showcase; only what they load comes from here.
      .get('/_showcase/*', prefixedStatics(showcase, '/_showcase'), {
        detail: { summary: 'Showcase static files', tags: ['Showcase'] },
      })
      .get('/_landing/*', prefixedStatics(landing, '/_landing'), {
        detail: { summary: 'Landing page static files', tags: ['Client'] },
      })
      // A path nobody answers - an old bookmark, a stale reload - goes back to the root, which sends it
      // on. The API, /showcase, /client and /_landing were already registered above.
      .get(
        '/*',
        ({ set, path: requestPath }) => {
          if (isApiOrLegacyApiPath(requestPath) || !client.available) {
            return notFound(set);
          }
          return redirect(set, '/');
        },
        {
          detail: {
            summary: 'Fallback to the root',
            description: 'Unknown non-API paths redirect to /.',
            tags: ['Client'],
          },
        },
      )
  );
}
