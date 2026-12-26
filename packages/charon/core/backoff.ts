/** Base delay for the backoff after a failed cycle; doubled per consecutive failure. */
export const FAILED_RETRY_BASE_MS = 30_000;
/** Upper bound for the backoff after repeated failed cycles. */
export const FAILED_RETRY_MAX_MS = 300_000;
/** The doubling stops here: base x 2^4 already exceeds the cap. */
export const FAILED_RETRY_MAX_SHIFT = 4;

/**
 * Exponential backoff for consecutive failed cycles: base x 2^min(fails, 4), capped at 5 min,
 * with +/-25% jitter so a fleet of clients does not retry in lockstep.
 *
 * `random` is injectable so tests are deterministic; production passes `Math.random`.
 */
export function failedRetryDelayMs(
  consecutiveFailures: number,
  random: () => number = Math.random,
): number {
  const shift = Math.min(Math.max(consecutiveFailures, 1), FAILED_RETRY_MAX_SHIFT);
  const capped = Math.min(FAILED_RETRY_BASE_MS * 2 ** shift, FAILED_RETRY_MAX_MS);
  return Math.round(capped * (0.75 + random() * 0.5));
}
