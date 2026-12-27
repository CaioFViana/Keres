/** @jest-environment node */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SRC_ROOT = resolve(__dirname, '../../src');

/**
 * The 1-based argument position of `dependencies` in each Reanimated hook that takes one.
 * On native the argument is always ignored - and since 4.x it warns in development
 * ("Dependencies should only be used on the web…"). It only does anything on the web when
 * the worklets Babel plugin is off, which this app never is (babel-preset-expo wires it in),
 * so the supported shape on every platform is the one CollapsibleCard uses: mirror plain
 * React state into a shared value and let the worklet read that. `null`/`undefined` in the
 * slot stay legal: they are what a caller passes to reach the adapters argument after it.
 */
const DEPENDENCIES_ARGUMENT: Record<string, number> = {
  useAnimatedStyle: 2,
  useAnimatedProps: 2,
  useDerivedValue: 2,
  useAnimatedScrollHandler: 2,
  useHandler: 2,
  useAnimatedGestureHandler: 2,
  useAnimatedReaction: 3,
};

const sourceFiles = (directory: string): string[] =>
  readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    return statSync(path).isDirectory()
      ? sourceFiles(path)
      : (entry.endsWith('.ts') || entry.endsWith('.tsx')) && !entry.endsWith('.d.ts')
        ? [path]
        : [];
  });

type ScanMode = 'code' | 'single' | 'double' | 'template' | 'lineComment' | 'blockComment';

/** The top-level arguments of the call whose `(` sits at `openIndex`, commas inside nested brackets, strings and comments excluded. */
function callArguments(source: string, openIndex: number): string[] {
  const parts: string[] = [];
  let depth = 1;
  let start = openIndex + 1;
  let mode: ScanMode = 'code';
  for (let i = openIndex + 1; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (mode === 'lineComment') {
      if (ch === '\n') mode = 'code';
      continue;
    }
    if (mode === 'blockComment') {
      if (ch === '*' && next === '/') {
        mode = 'code';
        i++;
      }
      continue;
    }
    if (mode !== 'code') {
      const quote = mode === 'single' ? "'" : mode === 'double' ? '"' : '`';
      if (ch === '\\') i++;
      else if (ch === quote) mode = 'code';
      continue;
    }
    if (ch === '/' && next === '/') {
      mode = 'lineComment';
      i++;
    } else if (ch === '/' && next === '*') {
      mode = 'blockComment';
      i++;
    } else if (ch === "'") mode = 'single';
    else if (ch === '"') mode = 'double';
    else if (ch === '`') mode = 'template';
    else if (ch === '(' || ch === '{' || ch === '[') depth++;
    else if (ch === ')' || ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) {
        parts.push(source.slice(start, i));
        return parts;
      }
    } else if (ch === ',' && depth === 1) {
      parts.push(source.slice(start, i));
      start = i + 1;
    }
  }
  return parts;
}

const lineOf = (source: string, index: number) => source.slice(0, index).split('\n').length;

describe('reanimated hook dependencies', () => {
  it('are never passed in src (ignored - and warned about - on native)', () => {
    const offenders: string[] = [];
    for (const path of sourceFiles(SRC_ROOT)) {
      const source = readFileSync(path, 'utf8');
      if (!source.includes('react-native-reanimated')) continue;
      for (const [hook, dependenciesAt] of Object.entries(DEPENDENCIES_ARGUMENT)) {
        const call = new RegExp(`\\b${hook}\\s*\\(`, 'g');
        let match: RegExpExecArray | null;
        while ((match = call.exec(source)) !== null) {
          const args = callArguments(source, match.index + match[0].lastIndexOf('('));
          const dependencies = args[dependenciesAt - 1]?.trim();
          if (dependencies && dependencies !== 'null' && dependencies !== 'undefined') {
            offenders.push(
              `${path.slice(SRC_ROOT.length + 1).replace(/\\/g, '/')}:${lineOf(source, match.index)} passes dependencies to ${hook}()`,
            );
          }
        }
      }
    }

    expect(offenders.sort()).toEqual([]);
  });
});
