/**
 * Makes bare cargo commands (check/clippy/test) work on a tree where the client has never
 * been built.
 *
 * Tauri's codegen embeds `frontendDist` (../../client/dist) at compile time and panics when
 * the directory is missing — with no devUrl by design (see start.ts), that includes plain
 * `cargo check`. Building the real client just to typecheck would take minutes, and is what
 * `start` and the packaging jobs already do; for check/lint/test a placeholder index.html is
 * enough, because those never ship the embedded assets. A real client build overwrites this
 * directory wholesale, placeholder included.
 *
 * Deliberately NOT wired into build/package: a release binary embedding this placeholder
 * would open on an empty page, so packaging must build the client first (the release and
 * dev-build workflows do).
 *
 *   bun scripts/ensure-frontend-dist.ts   (wired into typecheck, lint and test)
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const indexHtml = join(root, '..', 'client', 'dist', 'index.html');

if (!existsSync(indexHtml)) {
  mkdirSync(dirname(indexHtml), { recursive: true });
  writeFileSync(indexHtml, '<!doctype html><title>Keres</title>\n');
}
