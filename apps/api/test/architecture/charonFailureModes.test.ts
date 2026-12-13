import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Phase 0 freezes the sync contract as a checklist: every failure mode in
 * `docs/structure/charon-failure-modes.md` must name at least one test, and no
 * entry may remain a known gap. This guard turns the document into a build
 * gate instead of prose that silently drifts.
 */

const ROOT = resolve(__dirname, '../../../..');
const CHECKLIST = join(ROOT, 'docs/structure/charon-failure-modes.md');
const TEST_FILE = /\.test\.tsx?$/;

function collectTestBasenames(directory: string): Set<string> {
  const found = new Set<string>();
  const walk = (current: string) => {
    for (const entry of readdirSync(current)) {
      if (entry === 'node_modules' || entry === 'dist' || entry === 'coverage') continue;
      const path = join(current, entry);
      const stats = statSync(path);
      if (stats.isDirectory()) {
        walk(path);
      } else if (TEST_FILE.test(entry)) {
        found.add(entry);
      }
    }
  };
  walk(directory);
  return found;
}

const testFiles = new Set([
  ...collectTestBasenames(join(ROOT, 'apps')),
  ...collectTestBasenames(join(ROOT, 'packages')),
]);

const content = readFileSync(CHECKLIST, 'utf8');
const entries = content.split(/(?=^\d+\. \*\*)/m).filter((block) => /^\d+\. \*\*/.test(block));

describe('sync failure modes checklist', () => {
  it('keeps all 55 failure modes', () => {
    expect(entries).toHaveLength(55);
    expect(entries.map((entry) => Number(/^(\d+)\./.exec(entry)![1]))).toEqual(
      Array.from({ length: 55 }, (_, index) => index + 1),
    );
  });

  it('names a test for every failure mode and leaves no known gap', () => {
    for (const entry of entries) {
      const number = /^(\d+)\./.exec(entry)![1];
      const references = Array.from(entry.matchAll(/`([^`]+\.test\.tsx?)`/g), (match) => match[1]);
      expect(references.length, `failure mode ${number} names no test`).toBeGreaterThan(0);
      expect(entry, `failure mode ${number} is still a known gap`).not.toMatch(
        /\bnone dedicated\b|\bno direct test\b|\bgap\b/i,
      );
    }
  });

  it('only points at test files that exist', () => {
    for (const entry of entries) {
      const number = /^(\d+)\./.exec(entry)![1];
      for (const match of entry.matchAll(/`([^`]+\.test\.tsx?)`/g)) {
        const file = basename(match[1]);
        expect(testFiles.has(file), `failure mode ${number} points at missing ${match[1]}`).toBe(
          true,
        );
      }
    }
  });
});
