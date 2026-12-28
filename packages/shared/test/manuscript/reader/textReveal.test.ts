import { describe, expect, it } from 'vitest';
import { READER_BRANCHING_SOURCE } from '../../../manuscript/reader/readerBranchingSource';
import {
  revealDelayAfter,
  totalRevealMs,
  visibleCountAt,
} from '../../../manuscript/reader/textReveal';

describe('textReveal', () => {
  it('is instant by default', () => {
    expect(totalRevealMs('Hello, world.', 'instant')).toBe(0);
    expect(visibleCountAt('Hello', 0, 'instant')).toBe(5);
  });

  it('pauses longer after sentence punctuation than after commas', () => {
    const text = 'Wait, go. Now';
    const comma = revealDelayAfter(text, text.indexOf(','), 'normal');
    const sentence = revealDelayAfter(text, text.indexOf('.'), 'normal');
    const plain = revealDelayAfter(text, text.indexOf('W'), 'normal');
    expect(sentence).toBeGreaterThan(comma);
    expect(comma).toBeGreaterThan(plain);
  });

  it('reveals progressively by elapsed time', () => {
    const text = 'abcdef';
    expect(visibleCountAt(text, 0, 'fast')).toBe(0);
    const mid = visibleCountAt(text, totalRevealMs(text, 'fast') / 2, 'fast');
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(text.length);
    expect(visibleCountAt(text, totalRevealMs(text, 'fast') + 1, 'fast')).toBe(text.length);
  });

  it('shows the punctuation while its pause elapses, not before it appears', () => {
    const text = 'Hello, world. Next';
    const commaAt = text.indexOf(',');
    const periodAt = text.indexOf('.');
    // At `normal`, the comma is revealed at 84 ms and the following space at 218 ms:
    // between those instants the slice ends with the comma, held for its beat.
    expect(text.slice(0, visibleCountAt(text, 83, 'normal'))).toBe('Hello');
    expect(text.slice(0, visibleCountAt(text, 84, 'normal'))).toBe('Hello,');
    expect(visibleCountAt(text, 217, 'normal')).toBe(commaAt + 1);
    expect(visibleCountAt(text, 218, 'normal')).toBe(commaAt + 2);
    // Same for the period: revealed at 302 ms, held until 666 ms.
    expect(text.slice(0, visibleCountAt(text, 302, 'normal'))).toBe('Hello, world.');
    expect(visibleCountAt(text, 665, 'normal')).toBe(periodAt + 1);
    expect(visibleCountAt(text, 666, 'normal')).toBe(periodAt + 2);
  });

  it('mirrors visibleCountAt in the web reader string', () => {
    // The branching web reader carries this timing as string data; pull its copy of the
    // table and functions out of the source and hold it to the same boundaries.
    const start = READER_BRANCHING_SOURCE.indexOf('var SPEED_TIMING');
    const end = READER_BRANCHING_SOURCE.indexOf('function sceneOf');
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const slice = READER_BRANCHING_SOURCE.slice(start, end);
    const build = new Function(`${slice}; return { visibleAt, SPEED_TIMING };`) as () => {
      visibleAt: (full: string, elapsed: number, timing: unknown) => number;
      SPEED_TIMING: Record<string, unknown>;
    };
    const { visibleAt, SPEED_TIMING } = build();
    const text = 'Hello, world. Next\n\nWait, go... now';
    for (const elapsed of [0, 1, 13, 14, 83, 84, 217, 218, 301, 302, 665, 666, 10_000]) {
      expect(visibleAt(text, elapsed, SPEED_TIMING.normal), `t=${elapsed}`).toBe(
        visibleCountAt(text, elapsed, 'normal'),
      );
    }
  });

  it('owes a paragraph beat at a blank line', () => {
    const text = 'one\n\ntwo';
    const firstBreak = revealDelayAfter(text, 3, 'normal');
    const secondBreak = revealDelayAfter(text, 4, 'normal');
    expect(secondBreak).toBeGreaterThan(firstBreak);
  });
});
