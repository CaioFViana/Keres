/**
 * @jest-environment node
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * Which build this is, and which OS it runs on, is decided in exactly one place:
 * `utils/platform/clientFlavor.ts` reads `Platform` from React Native and answers through
 * `getClientFlavor()`, `isWebPlatform()` and `getPlatformOS()`. Every other file asking the
 * platform directly is a second guess at the same question, and the guesses drift (web
 * meaning three different builds in three files). A direct import anywhere else fails here.
 */

const SOURCE_ROOT = resolve(__dirname, '../../src');
const FLAVOR_MODULE = 'utils/platform/clientFlavor.ts';

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.tsx?$/.test(entry) ? [path] : [];
  });
}

/** Source with block and line comments removed, so a sentence mentioning the import is not one. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const PLATFORM_IMPORT = /import\s+(?:type\s+)?\{[^}]*\bPlatform\b[^}]*\}\s*from\s*'react-native'/s;

describe('client flavor decisions', () => {
  it('imports Platform from React Native only in the flavor module', () => {
    const offenders = listSourceFiles(SOURCE_ROOT)
      .map((path) => relative(SOURCE_ROOT, path).replace(/\\/g, '/'))
      .filter((path) =>
        PLATFORM_IMPORT.test(withoutComments(readFileSync(join(SOURCE_ROOT, path), 'utf8'))),
      )
      .filter((path) => path !== FLAVOR_MODULE)
      .sort();

    expect(offenders).toEqual([]);
  });

  it('keeps the flavor module as the one place that reads Platform.OS', () => {
    const flavor = withoutComments(readFileSync(join(SOURCE_ROOT, FLAVOR_MODULE), 'utf8'));

    expect(flavor).toContain('Platform.OS');
    expect(flavor).toContain('export function getClientFlavor');
  });
});
