import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/**
 * Makes a `tsc` build output loadable by strict Node ESM: relative import specifiers without an
 * extension (`./foo`) gain the `.js` the emitted file actually has on disk (`./foo.js`), or
 * `/index.js` for directory specifiers. The TypeScript source stays extensionless -- the form
 * every in-repo consumer (Jest, Metro, vitest, bun) resolves natively -- and only the published
 * `dist/` is rewritten. Run right after `tsc` from the package build script.
 *
 * Usage: node scripts/rewrite-dist-imports.mjs [distDir]   (default: ./dist)
 */
const distDir = resolve(process.argv[2] ?? 'dist');

const specifierPattern =
  /((?:\bfrom\s+|\bexport\s+(?:\*|\{[^}]*\})\s+from\s+|\bimport\s+(?=['"])|\bimport\s*\(\s*|^\s*import\s+))(['"])(\.{1,2}\/[^'"]+?)\2/gm;

let rewritten = 0;
let unresolved = 0;

function rewriteFile(file) {
  const before = readFileSync(file, 'utf8');
  const after = before.replace(specifierPattern, (match, pre, quote, spec) => {
    const lastSegment = spec.slice(spec.lastIndexOf('/') + 1);
    if (lastSegment.includes('.')) return match;
    const target = resolve(dirname(file), spec);
    if (existsSync(`${target}.js`)) {
      rewritten += 1;
      return `${pre}${quote}${spec}.js${quote}`;
    }
    if (existsSync(join(target, 'index.js'))) {
      rewritten += 1;
      return `${pre}${quote}${spec}/index.js${quote}`;
    }
    unresolved += 1;
    console.warn(`rewrite-dist-imports: no emitted file for '${spec}' imported by ${file}`);
    return match;
  });
  if (after !== before) writeFileSync(file, after);
}

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (name.endsWith('.js')) rewriteFile(path);
  }
}

walk(distDir);
console.log(`rewrite-dist-imports: ${rewritten} specifier(s) rewritten in ${distDir}`);
if (unresolved > 0) {
  console.error(`rewrite-dist-imports: ${unresolved} specifier(s) left unresolved`);
  process.exit(1);
}
