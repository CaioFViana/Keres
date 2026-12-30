import { useCallback, useRef } from 'react';

/**
 * The generation guard every fetch-on-appear hook here shares: only the newest read may
 * answer. `beginRead` stamps a read; `isCurrent` says whether the stamp still counts;
 * `invalidate` drops whatever is still in flight (the screen left, the resource changed).
 */
export function useReadGeneration() {
  const generation = useRef(0);
  const beginRead = useCallback(() => ++generation.current, []);
  const isCurrent = useCallback((stamp: number) => stamp === generation.current, []);
  const invalidate = useCallback(() => {
    generation.current += 1;
  }, []);
  return { beginRead, isCurrent, invalidate };
}
