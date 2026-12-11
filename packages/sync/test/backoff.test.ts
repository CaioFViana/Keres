import { describe, expect, it } from 'vitest';
import {
  FAILED_RETRY_BASE_MS,
  FAILED_RETRY_MAX_MS,
  FAILED_RETRY_MAX_SHIFT,
  failedRetryDelayMs,
} from '../core/backoff.js';

describe('failedRetryDelayMs', () => {
  it('doubles the base per consecutive failure', () => {
    expect(failedRetryDelayMs(1, () => 0.5)).toBe(60_000);
    expect(failedRetryDelayMs(2, () => 0.5)).toBe(120_000);
    expect(failedRetryDelayMs(3, () => 0.5)).toBe(240_000);
  });

  it('caps at five minutes', () => {
    expect(failedRetryDelayMs(4, () => 0.5)).toBe(300_000);
    expect(failedRetryDelayMs(9, () => 0.5)).toBe(300_000);
  });

  it('treats zero or negative failures as the first', () => {
    expect(failedRetryDelayMs(0, () => 0.5)).toBe(60_000);
    expect(failedRetryDelayMs(-3, () => 0.5)).toBe(60_000);
  });

  it('applies plus or minus 25% jitter', () => {
    expect(failedRetryDelayMs(1, () => 0)).toBe(45_000);
    expect(failedRetryDelayMs(1, () => 1)).toBe(75_000);
  });

  it('publishes the base, cap and shift it uses', () => {
    expect(FAILED_RETRY_BASE_MS).toBe(30_000);
    expect(FAILED_RETRY_MAX_MS).toBe(300_000);
    expect(FAILED_RETRY_MAX_SHIFT).toBe(4);
  });
});
