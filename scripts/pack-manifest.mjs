/**
 * Packs this monorepo's publishable packages with their `publishConfig` applied.
 *
 * `npm pack` does not apply `publishConfig` (verified in Phase 8: the tarball kept the
 * source-mode `main`/`exports`), so `prepack` swaps the publish manifest in and `postpack`
 * restores the source manifest. Usage from a package root:
 *
 *   "prepack": "node ../../scripts/pack-manifest.mjs apply"
 *   "postpack": "node ../../scripts/pack-manifest.mjs restore"
 *
 * The backup lives under `node_modules/.pack-manifest/` so it is never packed or committed.
 * Build `dist/` first (`bun run build`); this script only rewrites the manifest.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = join(process.cwd(), 'package.json');
const backupDir = join(root, 'node_modules', '.pack-manifest');
const backupPath = join(backupDir, `${process.cwd().replace(/[^a-zA-Z0-9]/g, '_')}.json`);

const mode = process.argv[2];

if (mode === 'apply') {
  const raw = readFileSync(manifestPath);
  const manifest = JSON.parse(raw.toString('utf8'));
  const publish = manifest.publishConfig;
  if (!publish) {
    console.error('pack-manifest: no publishConfig in package.json');
    process.exit(1);
  }
  mkdirSync(backupDir, { recursive: true });
  // Raw bytes back up, raw bytes restored: the source manifest survives the swap untouched.
  writeFileSync(backupPath, raw);
  for (const key of ['main', 'types', 'exports']) {
    if (key in publish) manifest[key] = publish[key];
  }
  delete manifest.publishConfig;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
} else if (mode === 'restore') {
  if (existsSync(backupPath)) {
    writeFileSync(manifestPath, readFileSync(backupPath, 'utf8'));
    rmSync(backupPath, { force: true });
  }
} else {
  console.error('pack-manifest: expected "apply" or "restore"');
  process.exit(1);
}
