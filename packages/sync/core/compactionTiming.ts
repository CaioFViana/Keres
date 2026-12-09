/**
 * Per-scope throttle for best-effort compaction. Process memory is enough: the worst a restart
 * causes is one extra scan, and the map is bounded so a server that has seen many scopes does not
 * keep them all.
 */
export interface CompactionThrottleOptions {
  /** At most one compaction run per scope in this window. Defaults to one hour. */
  minIntervalMs?: number;
  /** Hard ceiling on remembered scopes. Defaults to 1000. */
  maxScopes?: number;
}

export interface CompactionThrottle {
  shouldCompact(scopeId: string, nowMs?: number): boolean;
  reset(): void;
}

export const DEFAULT_COMPACTION_MIN_INTERVAL_MS = 60 * 60 * 1000;
export const DEFAULT_COMPACTION_THROTTLE_MAX_SCOPES = 1000;

export function createCompactionThrottle(
  options: CompactionThrottleOptions = {},
): CompactionThrottle {
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_COMPACTION_MIN_INTERVAL_MS;
  const maxScopes = options.maxScopes ?? DEFAULT_COMPACTION_THROTTLE_MAX_SCOPES;
  const lastCompactionByScope = new Map<string, number>();

  return {
    shouldCompact(scopeId: string, nowMs: number = Date.now()): boolean {
      const last = lastCompactionByScope.get(scopeId);
      if (last !== undefined && nowMs - last < minIntervalMs) return false;
      // Re-insert so the map is ordered oldest-first for eviction.
      lastCompactionByScope.delete(scopeId);
      lastCompactionByScope.set(scopeId, nowMs);
      if (lastCompactionByScope.size > maxScopes) {
        const oldest = lastCompactionByScope.keys().next();
        if (!oldest.done) lastCompactionByScope.delete(oldest.value);
      }
      return true;
    },

    reset(): void {
      lastCompactionByScope.clear();
    },
  };
}
