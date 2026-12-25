import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '@/index';

describe('GET /api/kerescheck', () => {
  it('responds in memory without opening a server', async () => {
    const app = await createApp();

    const response = await app.handle(new Request('http://localhost/api/kerescheck'));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ version: expect.any(String) });
  });

  it('serves /favicon.ico as the generated ICO (or the source PNG before an admin build)', async () => {
    const app = await createApp();

    const response = await app.handle(new Request('http://localhost/favicon.ico'));

    expect(response.status).toBe(200);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const isIco = bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00;
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    expect(isIco || isPng).toBe(true);
    expect(response.headers.get('content-type')).toMatch(
      isIco ? /image\/(x-icon|vnd\.microsoft\.icon)/ : /image\/png/,
    );
  });

  it('serves /robots.txt deny-all while discovery is off (the default)', async () => {
    const app = await createApp();

    const response = await app.handle(new Request('http://localhost/robots.txt'));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^text\/plain/);
    const body = await response.text();
    expect(body).toBe('User-agent: *\nDisallow: /\n');
  });

  it('answers 404 for /sitemap.xml while discovery is off (the default)', async () => {
    const app = await createApp();

    const response = await app.handle(new Request('http://localhost/sitemap.xml'));

    expect(response.status).toBe(404);
  });

  it('marks the hosted client entry and the admin panel noindex, never the showcase', async () => {
    // The surfaces are resolved when the app module loads, from the checkout's build folders -
    // which a clean checkout may not have. Point the resource root at stub bundles so this
    // asserts the headers, not whatever happens to be built beside the sources.
    const root = mkdtempSync(path.join(os.tmpdir(), 'keres-kerescheck-'));
    for (const bundle of ['dist-admin', 'dist-client', 'dist-showcase']) {
      mkdirSync(path.join(root, bundle));
      writeFileSync(path.join(root, bundle, 'index.html'), '<html></html>');
    }
    vi.stubEnv('KERES_RESOURCE_ROOT', root);
    vi.resetModules();
    try {
      const { createApp: createAppWithStubBundles } = await import('@/index');
      const app = await createAppWithStubBundles();

      const client = await app.handle(new Request('http://localhost/client/'));
      expect(client.status).toBe(200);
      expect(client.headers.get('x-robots-tag')).toContain('noindex');

      const admin = await app.handle(new Request('http://localhost/admin'));
      expect(admin.status).toBe(200);
      expect(admin.headers.get('x-robots-tag')).toContain('noindex');

      const showcase = await app.handle(new Request('http://localhost/showcase'));
      expect(showcase.headers.get('x-robots-tag')).toBeNull();
    } finally {
      vi.unstubAllEnvs();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('answers 404 for a social card while discovery is off (the default)', async () => {
    const app = await createApp();

    const response = await app.handle(new Request('http://localhost/showcase/og/generic.png'));

    expect(response.status).toBe(404);
  });

  it('returns a controlled response before accessing the database for protected routes', async () => {
    const app = await createApp();

    const response = await app.handle(
      new Request('http://localhost/api/stories/publications/mine'),
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      message: 'Unauthorized: User not authenticated.',
    });
  });

  it('does not leave the legacy health endpoint at the root', async () => {
    const app = await createApp();
    const response = await app.handle(new Request('http://localhost/kerescheck'));
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ message: 'Not found' });
  });

  it('serves Swagger under /api and never lets removed API paths fall into a web UI', async () => {
    const app = await createApp();

    const swagger = await app.handle(new Request('http://localhost/api/swagger'));
    expect(swagger.status).toBe(200);

    const legacyAdmin = await app.handle(new Request('http://localhost/admin/api/users'));
    expect(legacyAdmin.status).toBe(404);
    await expect(legacyAdmin.json()).resolves.toEqual({ message: 'Not found' });
  });
});
