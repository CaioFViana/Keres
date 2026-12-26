import { compileStoryReader, readerScriptBundles } from '@keres/shared';
import type { CompileStoryReaderInput, ReaderOptionsInput } from '@keres/shared';
import { describe, expect, it } from 'vitest';
import { READER_CSP } from '@/modules/public/readerCsp';

/** The executable engine block of a compiled reader page (not its JSON story data). */
function executableScriptOf(html: string): string {
  const match = html.match(/<script>([\s\S]*)<\/script>/);
  if (!match) throw new Error('Expected a compiled reader page to carry an executable script.');
  return match[1];
}

const scene = (
  id: string,
  index: number,
  body: string | null,
  overrides: Record<string, unknown> = {},
) => ({ id, chapterId: null, name: id, index, body, isDeleted: false, ...overrides });

function linearInput(paged: boolean): CompileStoryReaderInput {
  return {
    storyTitle: 'Filed',
    storyType: 'linear',
    chapters: [],
    scenes: [
      paged
        ? scene('s1', 1, null, {
            pages: [{ id: 'p1', mediaId: null, text: 'A panel.', fit: 'contain' }],
          })
        : scene('s1', 1, 'Filed body.'),
    ],
    choices: [],
  };
}

function branchingInput(): CompileStoryReaderInput {
  return {
    storyTitle: 'The Key',
    storyType: 'branching',
    chapters: [],
    scenes: [scene('a', 1, 'You stand in the hall.'), scene('b', 2, 'Damp stone.')],
    choices: [{ id: 'c-on', sceneId: 'a', nextSceneId: 'b', text: 'Go on' }],
    rules: { groups: [], checks: [], effects: [], items: [] },
  };
}

describe('reader Content-Security-Policy', () => {
  it('does not pin script hashes, so a page published under an older engine still runs', () => {
    const scriptSrc = READER_CSP.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('script-src'))!;
    const sources = scriptSrc.replace('script-src', '').trim().split(/\s+/);
    // A pinned hash goes stale the moment the engine changes, and a published page never
    // changes: the sandbox, not the hash, is the boundary (see readerCsp.ts).
    expect(sources).toEqual(["'unsafe-inline'"]);
    expect(READER_CSP).not.toContain('sha256-');
  });

  it('keeps the sandbox, the style fallback and the no-fetch rules', () => {
    expect(READER_CSP).toContain('sandbox allow-scripts');
    expect(READER_CSP).toContain("default-src 'none'");
    expect(READER_CSP).toContain("style-src 'unsafe-inline'");
    expect(READER_CSP).toContain('img-src data:');
    expect(READER_CSP).toContain("base-uri 'none'");
    expect(READER_CSP).toContain("form-action 'none'");
  });

  it.each([
    ['branching', branchingInput(), {}],
    ['linear', linearInput(false), {}],
    ['comic', linearInput(true), { pageLayout: 'sheet' }],
  ] as [string, CompileStoryReaderInput, ReaderOptionsInput][])(
    'serves a %s page the policy lets run',
    (_kind, input, options) => {
      const { bytes } = compileStoryReader(input, options);
      const html = new TextDecoder().decode(bytes);

      // The compiled engine is an inline script the policy must admit, whatever its bytes:
      // the served script's own hash being unpinned is the point (see the first test).
      expect(executableScriptOf(html)).toContain('readerBridge');
      expect(html).toContain("script-src 'unsafe-inline'");
    },
  );

  it('ships engine code with no inline handlers, javascript: links, eval or string timers', () => {
    const sources = Object.values(readerScriptBundles());
    expect(sources).toHaveLength(3);

    for (const source of sources) {
      // A handler becomes code only as a DOM property (`node.onclick = ...`) or inline markup
      // (`<button onclick=...>`); a plain variable that happens to start with "on" is harmless.
      expect(source).not.toMatch(/\.\s*on\w+\s*=/);
      expect(source).not.toMatch(/<\w+[^>]*\son\w+\s*=/);
      expect(source).not.toContain('javascript:');
      expect(source).not.toMatch(/\beval\s*\(/);
      expect(source).not.toContain('new Function');
      // A numeric delay is a timer; a string delay is code.
      expect(source).not.toMatch(/setTimeout\s*\(\s*['"`]/);
      expect(source).not.toMatch(/setInterval\s*\(\s*['"`]/);
    }
  });
});
