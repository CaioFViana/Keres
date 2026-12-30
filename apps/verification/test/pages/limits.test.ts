import { describe, expect, it } from 'vitest';
import { limitsOf, RateLimiter, UPLOAD_PAGE_LIMIT } from '../../src/pages/limits';
import { harness } from '../helpers/harness';

describe('RateLimiter', () => {
  it('allows up to the max inside the window, then refuses until it slides', () => {
    const limiter = new RateLimiter(2, 1000);
    expect(limiter.allow('key', 0)).toBe(true);
    expect(limiter.allow('key', 100)).toBe(true);
    expect(limiter.allow('key', 200)).toBe(false);
    expect(limiter.allow('key', 999)).toBe(false);
    // The oldest hit leaves the window, so there is room again.
    expect(limiter.allow('key', 1000)).toBe(true);
    // Another key has its own budget.
    expect(limiter.allow('other', 200)).toBe(true);
  });

  it('forgets expired keys when the map is full, and evicts the oldest when none expired', () => {
    const limiter = new RateLimiter(1, 1000);
    for (let index = 0; index < 10_000; index += 1) {
      expect(limiter.allow(`key-${index}`, 0)).toBe(true);
    }
    // Nothing expired yet: making room evicts the oldest key, which then starts fresh.
    expect(limiter.allow('new-key', 0)).toBe(true);
    expect(limiter.allow('key-0', 0)).toBe(true);
    // After the window, a full map forgets every expired key instead of evicting one by one.
    expect(limiter.allow('after-window', 2000)).toBe(true);
    expect(limiter.allow('key-5000', 2000)).toBe(true);
  });
});

describe('limitsOf', () => {
  it('creates one pair of limiters per service instance and keeps it', () => {
    const first = harness();
    const second = harness();
    try {
      const limits = limitsOf(first.state);
      expect(limitsOf(first.state)).toBe(limits);
      expect(limitsOf(second.state)).not.toBe(limits);
      expect(limits.uploadView).toBeInstanceOf(RateLimiter);
      expect(UPLOAD_PAGE_LIMIT.max).toBeGreaterThan(0);
    } finally {
      first.close();
      second.close();
    }
  });
});
