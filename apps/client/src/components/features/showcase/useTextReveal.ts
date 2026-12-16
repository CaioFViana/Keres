import { DEFAULT_TEXT_SPEED, visibleCountAt, type TextSpeed } from '@keres/shared';
import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

const TICK_MS = 40;

/**
 * Reveals `text` over time at the reader's chosen speed, honouring the
 * punctuation pauses of the shared timing table. Reduced motion (and the
 * instant speed) show everything at once. `completeNow` is the tap-to-skip.
 * Elapsed time is tick state, not wall-clock reads during render.
 */
export function useTextReveal(text: string, speed: TextSpeed = DEFAULT_TEXT_SPEED) {
  const [reduceMotion, setReduceMotion] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [skipped, setSkipped] = useState(false);
  const [prevKey, setPrevKey] = useState(`${speed}:${text}`);

  // Reset the reveal when the text or speed changes (adjusting state during
  // render, the React-documented pattern for derived resets).
  const key = `${speed}:${text}`;
  if (key !== prevKey) {
    setPrevKey(key);
    setElapsedMs(0);
    setSkipped(false);
  }

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (alive) setReduceMotion(value);
      })
      .catch(() => setReduceMotion(false));
    return () => {
      alive = false;
    };
  }, []);

  const effectiveSpeed = reduceMotion ? 'instant' : speed;

  useEffect(() => {
    if (effectiveSpeed === 'instant') return;
    const id = setInterval(() => setElapsedMs((value) => value + TICK_MS), TICK_MS);
    return () => clearInterval(id);
  }, [effectiveSpeed, key]);

  const count =
    skipped || effectiveSpeed === 'instant'
      ? text.length
      : visibleCountAt(text, elapsedMs, effectiveSpeed);

  return {
    visibleChars: count,
    complete: count >= text.length,
    completeNow: () => setSkipped(true),
  };
}
