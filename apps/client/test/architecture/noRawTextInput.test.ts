/**
 * @jest-environment node
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * Nothing imports the raw React Native `TextInput`: every field goes through the app's own
 * `components/common/inputs/TextInput/TextInput`, which draws the themed focus border and never
 * lets the browser's orange focus ring through. A raw field bypasses both, and the ring shows.
 * Type-only imports (`TextInputInstance`, `TextInputProps`) are fine - they render nothing.
 */

const SOURCE_ROOT = resolve(__dirname, '../../src');
/**
 * The two files allowed the name: the app component itself, which wraps the native one; and the
 * keyboard-aware screen, which reads `TextInput.State` statically and renders no field at all.
 */
const ALLOWED = new Set([
  'components/common/inputs/TextInput/TextInput.tsx',
  'components/layout/KeyboardAwareScreen/KeyboardAwareScreen.tsx',
]);

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.tsx?$/.test(entry) ? [path] : [];
  });
}

/**
 * The value imports of `TextInput` itself in an import from `react-native`: the bare name or an
 * alias of it, never a `type` import and never a longer identifier that merely starts with it.
 */
function importsRawTextInput(source: string): boolean {
  for (const match of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*'react-native'/g)) {
    for (const entry of (match[1] ?? '').split(',')) {
      const name = entry.trim();
      if (name.startsWith('type ')) continue;
      if (name === 'TextInput' || name.startsWith('TextInput as ')) return true;
    }
  }
  return false;
}

describe('the raw React Native TextInput', () => {
  it('is imported nowhere but by the app TextInput component itself', () => {
    const offenders = listSourceFiles(SOURCE_ROOT)
      .map((path) => relative(SOURCE_ROOT, path).replace(/\\/g, '/'))
      .filter((path) => !ALLOWED.has(path))
      .filter((path) => importsRawTextInput(readFileSync(join(SOURCE_ROOT, path), 'utf8')))
      .sort();

    expect(offenders).toEqual([]);
  });
});
