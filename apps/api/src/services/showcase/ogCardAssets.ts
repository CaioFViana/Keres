import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
// Named import: the .mjs build `bun build --compile` resolves has no default export.
import { parse, type Font } from 'opentype.js';
import { apiPackageRoot, desktopIconPath, firstExistingPath } from '@/config/resourceRoot';
import type { OgCardAssets } from './ogCardLayout';

/**
 * The artwork a generated social card needs, loaded once per process: the Roboto faces the
 * client ships, the Keres logo (downscaled once), and the inner SVG markup of a chosen
 * avatar icon. Resolution follows the same candidates as the icon the favicon route serves:
 * beside the packaged server first, the monorepo checkout second.
 */

// This file's own location resolves the checkout layout in every runner (dev server,
// Vitest, the compiled binary alike); the packaged layout resolves from the resource root.
const apiRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const repoRoot = path.join(apiRoot, '..', '..');

function fontPath(fileName: string): string {
  const found = firstExistingPath([
    path.join(apiPackageRoot(), 'assets', 'fonts', fileName),
    path.join(apiRoot, 'assets', 'fonts', fileName),
    path.join(repoRoot, 'apps', 'client', 'assets', 'fonts', fileName),
  ]);
  if (!found) {
    throw new Error(
      `Social-card font ${fileName} not found (packaged assets/fonts or client assets).`,
    );
  }
  return found;
}

let assetsPromise: Promise<OgCardAssets> | null = null;

export function ogCardAssets(): Promise<OgCardAssets> {
  assetsPromise ??= (async () => {
    const parseFont = (fileName: string) => {
      const bytes = readFileSync(fontPath(fileName));
      return parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    };
    const regular = parseFont('Roboto-Regular.ttf');
    const medium = parseFont('Roboto-Medium.ttf');
    const logo = await sharp(desktopIconPath()).resize(256, 256).png().toBuffer();
    return {
      regular: regular as Font,
      medium: medium as Font,
      logoDataUri: `data:image/png;base64,${logo.toString('base64')}`,
    };
  })();
  return assetsPromise;
}

const avatarInnerCache = new Map<string, string | null>();

function avatarCandidates(icon: string): string[] {
  const isKeres = icon.startsWith('keres:');
  const name = isKeres ? icon.slice('keres:'.length) : icon;
  const fileName = isKeres ? `keres-${name}.svg` : `${name}.svg`;
  const candidates = [
    path.join(apiPackageRoot(), 'assets', 'avatar-icons', fileName),
    path.join(apiRoot, 'assets', 'avatar-icons', fileName),
  ];
  if (isKeres) {
    candidates.push(path.join(repoRoot, 'packages', 'shared', 'metadata', 'keres', `${name}.svg`));
  } else {
    candidates.push(
      path.join(repoRoot, 'node_modules', 'ionicons', 'dist', 'svg', `${name}.svg`),
      path.join(repoRoot, 'apps', 'web', 'node_modules', 'ionicons', 'dist', 'svg', `${name}.svg`),
    );
  }
  return candidates;
}

/**
 * The inner markup of the chosen avatar icon's SVG, tinted by the card - the same extraction
 * the web build performs, so the card shows the drawing the person picked. Null when the
 * artwork cannot be found (the layout then draws a monogram instead).
 */
export function avatarInnerMarkup(icon: string | null): string | null {
  if (!icon) return null;
  const cached = avatarInnerCache.get(icon);
  if (cached !== undefined) return cached;
  let result: string | null = null;
  const found = firstExistingPath(avatarCandidates(icon));
  if (found && existsSync(found)) {
    let inner = readFileSync(found, 'utf8')
      .replace(/^[\s\S]*?<svg[^>]*>/, '')
      .replace(/<\/svg>\s*$/, '')
      .trim();
    if (icon.startsWith('keres:')) {
      // The pack sources carry a black background square plus a white glyph: drop the
      // background and the fills so the shapes inherit the card's tint.
      inner = inner.replace('<path d="M0 0h512v512H0z"/>', '').replace(/\sfill="[^"]*"/g, '');
    }
    result = inner || null;
  }
  avatarInnerCache.set(icon, result);
  return result;
}
