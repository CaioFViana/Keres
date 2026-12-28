import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { WEB_BUNDLES } from '@/config/resourceRoot';

const apiRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const repoRoot = join(apiRoot, '..', '..');
const dockerfile = readFileSync(join(apiRoot, 'Dockerfile'), 'utf8');

/** Instruction lines of the final (runtime) stage — the image the API actually runs from. */
function runtimeStage(): string {
  const marker = dockerfile.lastIndexOf('AS runtime');
  if (marker < 0) throw new Error('Dockerfile has no runtime stage');
  return dockerfile.slice(dockerfile.indexOf('\n', marker) + 1).replace(/\\\n/g, ' ');
}

const runtime = runtimeStage();

/**
 * The checkout assets the server resolves at runtime and throws or degrades without: the
 * social-card Roboto faces and logo (ogCardAssets), the PDF serif matrices
 * (publicationPdfFonts), and the avatar-icon SVGs (ogCardAssets' avatarCandidates).
 * The zip packager (scripts/package-server.ts) copies every one of them beside the
 * executable; the Docker runtime stage must carry each to a folder a resolver checks —
 * a missing font only showed up in production, as a failed og:image render, because the
 * unit tests run in the checkout where the client-assets fallback exists.
 */
describe('Docker runtime stage carries the resolved assets', () => {
  it('copies the Roboto faces into apps/api/assets/fonts', () => {
    expect(runtime).toMatch(/COPY[^\n]*Roboto-Regular\.ttf[^\n]*assets\/fonts\//);
    expect(runtime).toMatch(/COPY[^\n]*Roboto-Medium\.ttf[^\n]*assets\/fonts\//);
  });

  it('copies the PDF serif matrices into apps/api/assets/fonts', () => {
    expect(runtime).toMatch(/COPY[^\n]*NotoSerif-Variable\.ttf[^\n]*assets\/fonts\//);
    expect(runtime).toMatch(/COPY[^\n]*NotoSerif-Italic-Variable\.ttf[^\n]*assets\/fonts\//);
  });

  it('copies the desktop icon where desktopIconPath looks in the checkout layout', () => {
    expect(runtime).toMatch(/COPY[^\n]*desktop_icon\.png[^\n]*client\/assets\/images\//);
  });

  it('copies the avatar icons into apps/api/assets/avatar-icons', () => {
    expect(runtime).toMatch(/COPY[^\n]*avatar-icons\//);
  });

  it('points KERES_RESOURCE_ROOT at the API folder the image carries', () => {
    // publicationPdfFonts resolves only through apiPackageRoot(), whose first candidate is
    // the override, then the executable's folder (the bun binary's, in this image) — without
    // the override the copied fonts sit in a folder no resolver for them ever checks.
    expect(runtime).toMatch(/KERES_RESOURCE_ROOT="?\/app\/apps\/api"?/);
  });

  it('copies assets that exist in the checkout and are not docker-ignored', () => {
    const sources = [
      'apps/client/assets/fonts/Roboto-Regular.ttf',
      'apps/client/assets/fonts/Roboto-Medium.ttf',
      'apps/client/assets/fonts/NotoSerif-Variable.ttf',
      'apps/client/assets/fonts/NotoSerif-Italic-Variable.ttf',
      'apps/client/assets/images/desktop_icon.png',
    ];
    for (const source of sources) {
      expect(existsSync(join(repoRoot, source)), source).toBe(true);
      expect(runtime, source).toContain(source);
    }
    const dockerignore = readFileSync(join(repoRoot, '.dockerignore'), 'utf8');
    expect(dockerignore).not.toMatch(/assets\/fonts|\.ttf|desktop_icon/);
  });
});

/** Every COPY destination of the runtime stage, normalized (`./apps/api/src/` → `apps/api/src`). */
function runtimeDestinations(): Set<string> {
  const destinations = new Set<string>();
  for (const line of runtime.split('\n')) {
    if (!line.startsWith('COPY ')) continue;
    const tokens = line.split(/\s+/).filter(Boolean);
    const dest = tokens[tokens.length - 1];
    destinations.add(dest.replace(/^\.\//, '').replace(/\/$/, ''));
  }
  return destinations;
}

/**
 * The rest of the runtime manifest, beyond the resolved assets above: every tree the
 * server reads at boot or on request — its own source and package files (the tsconfig
 * carries the `@/` paths bun resolves), both migration sets (the driver is chosen at
 * runtime), the workspace packages, the production node_modules, and every web bundle
 * `resourceRoot` can be asked for. The bundle dests are read from `WEB_BUNDLES` itself,
 * so a bundle added there without a matching COPY fails here instead of answering 404.
 * What static analysis cannot prove is a stage-internal source (the Ionicons tree inside
 * web-build's node_modules): a wrong path there fails the build at COPY time, loudly.
 */
describe('Docker runtime stage carries the whole runtime tree', () => {
  const destinations = runtimeDestinations();

  it('copies the server itself: source, package files and both migration sets', () => {
    for (const dest of [
      'apps/api',
      'apps/api/src',
      'apps/api/drizzle',
      'apps/api/drizzle-sqlite',
    ]) {
      expect(destinations.has(dest), dest).toBe(true);
    }
    expect(runtime).toContain('apps/api/tsconfig.json');
    expect(existsSync(join(apiRoot, 'src', 'server.ts'))).toBe(true);
  });

  it('copies the workspace packages and the production dependencies', () => {
    for (const dest of [
      'node_modules',
      'packages/shared',
      'packages/charon',
      'packages/charon-drizzle-core',
      'packages/charon-drizzle-postgres',
      'packages/charon-drizzle-sqlite',
    ]) {
      expect(destinations.has(dest), dest).toBe(true);
    }
  });

  it('copies every web bundle resourceRoot can be asked for, in the checkout layout', () => {
    for (const bundle of Object.values(WEB_BUNDLES)) {
      const dest = ['apps', ...bundle.checkout].join('/');
      expect(destinations.has(dest), dest).toBe(true);
    }
  });

  it('copies only from stages the Dockerfile defines', () => {
    const stages = new Set(
      [...dockerfile.matchAll(/^FROM \S+(?:\s+AS\s+(\S+))?/gm)].map((match) => match[1]),
    );
    for (const match of dockerfile.matchAll(/COPY --from=(\S+)/g)) {
      expect(stages.has(match[1]), match[1]).toBe(true);
    }
  });
});
