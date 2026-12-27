/**
 * @jest-environment node
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * The experimental music tools never enter the cold install: the first-run welcome asks only for
 * the choices every profile starts with, and an experimental feature is a Settings decision a
 * person makes later, on purpose. A welcome file that mentions music (or the experimental label)
 * fails the run instead of quietly growing a toggle nobody asked for at install time.
 */

const SOURCE_ROOT = resolve(__dirname, '../../src');
const WELCOME_COMPONENTS = join(SOURCE_ROOT, 'components/features/welcome');
const COLD_INSTALL_SCREEN = join(SOURCE_ROOT, 'screens/enter-stack/account/ColdInstallScreen.tsx');

function listWelcomeFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return listWelcomeFiles(path);
    return /\.tsx?$/.test(entry) ? [path] : [];
  });
}

/** Source with block and line comments removed, so explaining the rule here is not breaking it. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('the cold install and the experimental music tools', () => {
  it('keeps every mention of music, and of experimental, out of the welcome', () => {
    const files = [...listWelcomeFiles(WELCOME_COMPONENTS), COLD_INSTALL_SCREEN];
    const offenders = files
      .map((path) => relative(SOURCE_ROOT, path).replace(/\\/g, '/'))
      .filter((path) =>
        /\bmusic\b|music_tools|musicTools|\bexperimental\b/i.test(
          withoutComments(readFileSync(join(SOURCE_ROOT, path), 'utf8')),
        ),
      )
      .sort();

    expect(offenders).toEqual([]);
  });
});
