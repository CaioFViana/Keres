import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { showcaseSettings } from '@/db/schema';
import { SHOWCASE_SETTINGS_SINGLETON_ID } from '@/db/schema/tables/showcaseSettings';
import { registerUser, request, uploadTestStory, type TestUser } from '@test/helpers/app';
import { installBunShim } from '@test/helpers/bunShim';
import { truncateAll } from '@test/helpers/database';

// Packaging a publication writes the .zip through the local blob backend, which uses `Bun.write`.
installBunShim();

/**
 * The crawl-policy surfaces of a Keres server (docs/structure/seo.md): robots.txt, the sitemap,
 * the generated social cards and the per-page head tags - all gated on the administrator's
 * discovery switch. Served from build fixtures the test makes itself, over a real database, so
 * the settings, listings and card loaders behind the routes are the production ones.
 */
type App = Awaited<ReturnType<typeof import('@/index').createApp>>;

const root = mkdtempSync(path.join(tmpdir(), 'keres-seo-surfaces-'));
const ICO = Buffer.from([0, 0, 1, 0, 1, 0, 16, 16]);
const PNG_PREFIX = [137, 80, 78, 71];

function put(relative: string, content: string | Buffer) {
  const file = path.join(root, 'full', relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function writeFullTree() {
  put(
    'dist-landing/index.html',
    '<html><head><title>Landing</title></head><body>landing</body></html>',
  );
  put('dist-landing/favicon.ico', ICO);
  put(
    'dist-showcase/index.html',
    '<html><head><title>Showcase</title></head><body>showcase</body></html>',
  );
  put('dist-showcase/favicon.ico', ICO);
  put('dist-admin/index.html', '<html><head><title>Admin</title></head><body>admin</body></html>');
  put('dist-admin/favicon.ico', ICO);
  put('dist-client/index.html', '<html><head><title>Client</title></head><body>app</body></html>');
}

async function loadApp(): Promise<App> {
  vi.resetModules();
  process.env.KERES_RESOURCE_ROOT = path.join(root, 'full');
  const { createApp } = await import('@/index');
  return createApp();
}

async function get(app: App, pathname: string, headers: Record<string, string> = {}) {
  const response = await app.handle(
    new Request(`http://localhost${pathname}`, { headers, redirect: 'manual' }),
  );
  const bytes = new Uint8Array(await response.arrayBuffer());
  return {
    status: response.status,
    headers: response.headers,
    bytes,
    text: new TextDecoder().decode(bytes),
  };
}

interface SeoSettings {
  landing?: boolean;
  showcase?: boolean;
  discoverable?: boolean;
  timelineLoginRequired?: boolean;
}

const setSeoSettings = (values: SeoSettings) => {
  const patch = {
    isLandingEnabled: values.landing ?? false,
    isShowcaseEnabled: values.showcase ?? false,
    isSearchEngineDiscoverable: values.discoverable ?? false,
    isNewsTimelineLoginRequired: values.timelineLoginRequired ?? true,
  };
  return db
    .insert(showcaseSettings)
    .values({ id: SHOWCASE_SETTINGS_SINGLETON_ID, ...patch })
    .onConflictDoUpdate({ target: showcaseSettings.id, set: patch });
};

let ana: TestUser | null = null;

/** A public story by `ana`, published the way the client publishes one. */
async function seedPublishedStory(title = 'A Queda') {
  // Publishing reads the showcase switch at publish time (as in public.integration.test.ts).
  await setSeoSettings({ showcase: true });
  ana ??= await registerUser('ana');
  const story = await uploadTestStory(ana.token, title);
  const stored = await db.query.stories.findFirst({
    where: (stories, { eq }) => eq(stories.id, story.id),
  });
  const { data: publication } = await request('POST', `/stories/${story.id}/publications`, {
    token: ana.token,
    body: { operationVersion: stored!.lastOperationVersion },
  });
  return { story, publication };
}

const previousRoot = process.env.KERES_RESOURCE_ROOT;
let app: App;

beforeAll(async () => {
  writeFullTree();
  app = await loadApp();
});

afterAll(() => {
  if (previousRoot === undefined) delete process.env.KERES_RESOURCE_ROOT;
  else process.env.KERES_RESOURCE_ROOT = previousRoot;
  rmSync(root, { recursive: true, force: true });
});

beforeEach(async () => {
  await truncateAll();
  ana = null;
});

describe('robots.txt and sitemap.xml', () => {
  it('answers deny-all robots and no sitemap while discovery is off (the default)', async () => {
    await setSeoSettings({ landing: true, showcase: true });

    const robots = await get(app, '/robots.txt');
    expect(robots.status).toBe(200);
    expect(robots.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(robots.text).toBe('User-agent: *\nDisallow: /\n');
    expect((await get(app, '/sitemap.xml')).status).toBe(404);
  });

  it('allows the crawl with the training agents still blocked once discovery is on', async () => {
    await setSeoSettings({ discoverable: true });

    const { status, text } = await get(app, '/robots.txt');
    expect(status).toBe(200);
    expect(text).toContain('User-agent: *\nAllow: /');
    expect(text).toContain('User-agent: GPTBot\nDisallow: /');
    expect(text).toContain('User-agent: ClaudeBot\nDisallow: /');
    expect(text).toContain('Sitemap: http://localhost/sitemap.xml');
  });

  it('advertises the landing, the showcase and the seeded story and author in the sitemap', async () => {
    const { story } = await seedPublishedStory();
    await setSeoSettings({
      landing: true,
      showcase: true,
      discoverable: true,
      timelineLoginRequired: false,
    });

    const { status, text, headers } = await get(app, '/sitemap.xml');
    expect(status).toBe(200);
    expect(headers.get('content-type')).toMatch(/application\/xml/);
    expect(text).toContain('<loc>http://localhost/</loc>');
    expect(text).toContain('<loc>http://localhost/terms</loc>');
    expect(text).toContain('<loc>http://localhost/showcase</loc>');
    expect(text).toContain(`<loc>http://localhost/showcase/story/${story.id}</loc>`);
    expect(text).toContain(`<loc>http://localhost/showcase/author/${ana!.username}</loc>`);
  });

  it('answers 404 for the sitemap while discovery is on but nothing is enabled', async () => {
    await setSeoSettings({ discoverable: true });

    expect((await get(app, '/sitemap.xml')).status).toBe(404);
  });
});

describe('the generated social cards', () => {
  it('answers 404 for every card while discovery is off', async () => {
    await setSeoSettings({ showcase: true });

    expect((await get(app, '/showcase/og/generic.png')).status).toBe(404);
    expect((await get(app, '/showcase/og/story/whatever.png')).status).toBe(404);
  });

  it('renders the generic card, caches by version token, and revalidates without one', async () => {
    await setSeoSettings({ discoverable: true });

    const first = await get(app, '/showcase/og/generic.png');
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toBe('image/png');
    expect([...first.bytes.slice(0, 4)]).toEqual(PNG_PREFIX);
    expect(first.headers.get('cache-control')).toContain('must-revalidate');

    const etag = first.headers.get('etag')!;
    expect(etag).toMatch(/^"og-[0-9a-f]{16}"$/);
    const token = etag.slice(4, -1);

    // Re-rendering the same version serves the cached card under the immutable header.
    const versioned = await get(app, `/showcase/og/generic.png?v=${token}`);
    expect(versioned.status).toBe(200);
    expect(versioned.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect([...versioned.bytes.slice(0, 4)]).toEqual(PNG_PREFIX);

    // An unknown kind and unknown entities have no card to show.
    expect((await get(app, '/showcase/og/wat/x.png')).status).toBe(404);
    expect((await get(app, '/showcase/og/story/nope.png')).status).toBe(404);
    expect((await get(app, '/showcase/og/author/nope.png')).status).toBe(404);
    expect((await get(app, '/showcase/og/post/nope.png')).status).toBe(404);
    expect((await get(app, '/showcase/og/pack/nope.png')).status).toBe(404);
    expect((await get(app, '/showcase/og/story.png')).status).toBe(404);
  });

  it('renders the seeded story and author cards', async () => {
    const { story } = await seedPublishedStory();
    await setSeoSettings({ showcase: true, discoverable: true });

    const storyCard = await get(app, `/showcase/og/story/${story.id}.png`);
    expect(storyCard.status).toBe(200);
    expect([...storyCard.bytes.slice(0, 4)]).toEqual(PNG_PREFIX);

    const authorCard = await get(app, `/showcase/og/author/${ana!.username}.png`);
    expect(authorCard.status).toBe(200);
    expect([...authorCard.bytes.slice(0, 4)]).toEqual(PNG_PREFIX);
  });
});

describe('the injected heads', () => {
  it('injects the generic card into the landing index and news list while discovery is on', async () => {
    await setSeoSettings({ landing: true, discoverable: true });

    const home = await get(app, '/');
    expect(home.status).toBe(200);
    expect(home.text).toContain('property="og:image"');
    expect(home.text).toContain('/showcase/og/generic.png?v=');
    expect(home.text).toContain('<title>Keres</title>');

    const news = await get(app, '/news');
    expect(news.status).toBe(200);
    expect(news.text).toContain('/showcase/og/generic.png?v=');

    // A legal page is not a card subject: the shell goes out unchanged.
    const terms = await get(app, '/terms');
    expect(terms.status).toBe(200);
    expect(terms.text).not.toContain('og:image');
  });

  it('serves the landing shell untouched while discovery is off', async () => {
    await setSeoSettings({ landing: true });

    const home = await get(app, '/');
    expect(home.status).toBe(200);
    expect(home.text).toContain('landing');
    expect(home.text).not.toContain('og:image');
  });

  it('injects the story head, with the reader canonicalised onto the story page', async () => {
    const { story, publication } = await seedPublishedStory('A Queda');
    await setSeoSettings({ showcase: true, discoverable: true });

    const page = await get(app, `/showcase/story/${story.id}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('property="og:title" content="A Queda"');
    expect(page.text).toContain(`property="og:image"`);
    expect(page.text).toContain(`/showcase/og/story/${story.id}.png?v=`);

    const read = await get(app, `/showcase/story/${story.id}/read/${publication.id}`);
    expect(read.status).toBe(200);
    expect(read.text).toContain(
      `<link rel="canonical" href="http://localhost/showcase/story/${story.id}" />`,
    );
  });

  it('injects the author head, and leaves an unknown story shell untouched', async () => {
    await seedPublishedStory();
    await setSeoSettings({ showcase: true, discoverable: true });

    const author = await get(app, `/showcase/author/${ana!.username}`);
    expect(author.status).toBe(200);
    expect(author.text).toContain(`property="og:title" content="${ana!.username}"`);
    expect(author.text).toContain(`/showcase/og/author/${ana!.username}.png?v=`);

    const missing = await get(app, '/showcase/story/does-not-exist');
    expect(missing.status).toBe(200);
    expect(missing.text).not.toContain('og:image');

    const home = await get(app, '/showcase');
    expect(home.status).toBe(200);
    expect(home.text).toContain('/showcase/og/generic.png?v=');
  });

  it('serves the showcase shell untouched while discovery is off', async () => {
    await seedPublishedStory();
    await setSeoSettings({ showcase: true });

    const page = await get(app, '/showcase');
    expect(page.status).toBe(200);
    expect(page.text).toContain('showcase');
    expect(page.text).not.toContain('og:image');
  });
});

describe('the noindex headers', () => {
  it('marks the hosted client entry and the panel, never the showcase', async () => {
    await setSeoSettings({ showcase: true });

    const client = await get(app, '/client/');
    expect(client.status).toBe(200);
    expect(client.headers.get('x-robots-tag')).toContain('noindex');

    const admin = await get(app, '/admin');
    expect(admin.status).toBe(200);
    expect(admin.headers.get('x-robots-tag')).toContain('noindex');

    const showcase = await get(app, '/showcase');
    expect(showcase.status).toBe(200);
    expect(showcase.headers.get('x-robots-tag')).toBeNull();
  });
});
