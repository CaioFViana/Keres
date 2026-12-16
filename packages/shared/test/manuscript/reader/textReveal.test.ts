import { describe, expect, it } from 'vitest';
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

  it('owes a paragraph beat at a blank line', () => {
    const text = 'one\n\ntwo';
    const firstBreak = revealDelayAfter(text, 3, 'normal');
    const secondBreak = revealDelayAfter(text, 4, 'normal');
    expect(secondBreak).toBeGreaterThan(firstBreak);
  });
});
