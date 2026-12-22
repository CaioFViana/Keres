import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = resolve(__dirname, '../../src');

/** The one file allowed to write a checkbox `<input>` itself: the shared component. */
const ALLOWED = new Set(['components/Checkbox.tsx']);

function tsxFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...tsxFiles(path));
    else if (/\.tsx$/.test(entry.name)) files.push(path);
  }
  return files;
}

/**
 * Every checkbox in the web app - admin and showcase alike - goes through the one styled
 * `Checkbox` component, exactly like text fields go through `SearchInput`: a bare
 * `<input type="checkbox">` paints as the browser's raw box wherever the admin switch
 * stylesheet is not loaded, which is how the showcase Timeline ended up with a stock,
 * unstyled "favourites only" toggle while the admin switches looked designed.
 */
describe('raw checkboxes in the web app', () => {
  it('allows checkbox inputs only inside the Checkbox component', () => {
    const offenders: string[] = [];
    for (const file of tsxFiles(SRC_ROOT)) {
      const rel = relative(SRC_ROOT, file).replace(/\\/g, '/');
      if (ALLOWED.has(rel)) continue;
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/<input\b[^>]*>/g)) {
        const tag = match[0];
        if (
          /type\s*=\s*["']checkbox["']/.test(tag) ||
          /type\s*=\s*\{\s*["']checkbox["']\s*\}/.test(tag)
        )
          offenders.push(`${rel}: ${tag.slice(0, 80)}`);
      }
    }
    expect(offenders).toEqual([]);
  }, 30_000);
});
