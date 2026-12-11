import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COMPACTION_MIN_INTERVAL_MS,
  DEFAULT_COMPACTION_THROTTLE_MAX_SCOPES,
  createCompactionThrottle,
} from '../core/compactionTiming.js';

const HOUR = 60 * 60 * 1000;

describe('compaction throttle', () => {
  it('allows one run per scope per window, then allows it again', () => {
    const throttle = createCompactionThrottle();
    expect(throttle.shouldCompact('story', 0)).toBe(true);
    expect(throttle.shouldCompact('story', 1)).toBe(false);
    expect(throttle.shouldCompact('story', HOUR - 1)).toBe(false);
    expect(throttle.shouldCompact('story', HOUR)).toBe(true);
  });

  it('treats scopes independently', () => {
    const throttle = createCompactionThrottle();
    expect(throttle.shouldCompact('one', 0)).toBe(true);
    expect(throttle.shouldCompact('two', 0)).toBe(true);
    expect(throttle.shouldCompact('one', 1)).toBe(false);
    expect(throttle.shouldCompact('two', 1)).toBe(false);
  });

  it('honours a custom interval and clears on reset', () => {
    const throttle = createCompactionThrottle({ minIntervalMs: 10 });
    expect(throttle.shouldCompact('story', 0)).toBe(true);
    expect(throttle.shouldCompact('story', 9)).toBe(false);
    expect(throttle.shouldCompact('story', 10)).toBe(true);
    throttle.reset();
    expect(throttle.shouldCompact('story', 11)).toBe(true);
  });

  it('bounds the map by evicting the oldest scope', () => {
    const throttle = createCompactionThrottle({ maxScopes: 2 });
    expect(throttle.shouldCompact('one', 0)).toBe(true);
    expect(throttle.shouldCompact('two', 0)).toBe(true);
    expect(throttle.shouldCompact('three', 0)).toBe(true);
    // `one` was evicted, so it is free to run again; that evicts `two`.
    expect(throttle.shouldCompact('one', 0)).toBe(true);
    expect(throttle.shouldCompact('two', 0)).toBe(true);
  });

  it('defaults to an hour and a thousand scopes', () => {
    expect(DEFAULT_COMPACTION_MIN_INTERVAL_MS).toBe(HOUR);
    expect(DEFAULT_COMPACTION_THROTTLE_MAX_SCOPES).toBe(1000);
  });
});
