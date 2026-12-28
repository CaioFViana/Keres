import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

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
