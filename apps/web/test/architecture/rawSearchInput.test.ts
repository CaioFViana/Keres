import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SHOWCASE_ROOT = resolve(__dirname, '../../src/showcase');

/** Files allowed to write a text-bearing `<input>` themselves, with their styling beside it. */
const ALLOWED = new Set([
  'components/SearchInput.tsx',
  'components/LoginDialog.tsx',
  'components/PasswordGate.tsx',
]);

/** Types that take typed text: a bare `<input>` has no type and is `text` in the browser. */
const TEXTUAL_TYPES = new Set(['search', 'text', 'tel', 'url', 'email']);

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
 * Search/text fields go through the one styled `SearchInput` component, exactly like the app
 * bans the raw React Native `TextInput`: a bare `<input>` falls back to the browser default
 * look, which is what left the Timeline filters unstyled while the Authors search was classed.
 * Checkboxes (styled through their label) and the credential forms above are exempt.
 */
describe('raw inputs in the showcase', () => {
  it('allows text-bearing inputs only inside the shared components', () => {
    const offenders: string[] = [];
    for (const file of tsxFiles(SHOWCASE_ROOT)) {
      const rel = relative(SHOWCASE_ROOT, file).replace(/\\/g, '/');
      if (ALLOWED.has(rel)) continue;
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/<input\b[^>]*>/g)) {
        const tag = match[0];
        const type = /type\s*=\s*"([^"]+)"/.exec(tag)?.[1] ?? /type\s*=\s*'([^']+)'/.exec(tag)?.[1];
        if (type === undefined || TEXTUAL_TYPES.has(type))
          offenders.push(`${rel}: ${tag.slice(0, 80)}`);
      }
    }
    expect(offenders).toEqual([]);
  }, 30_000);
});
