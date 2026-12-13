import {
  DEFAULT_COMPACTION_MIN_INTERVAL_MS,
  DEFAULT_COMPACTION_THROTTLE_MAX_SCOPES,
  createCompactionThrottle,
} from '@keres/charon';
import type { StoryUpdate, UpdateStoryUpdate } from '@keres/shared';

export const compactionThrottle = createCompactionThrottle({
  minIntervalMs: DEFAULT_COMPACTION_MIN_INTERVAL_MS,
  maxScopes: DEFAULT_COMPACTION_THROTTLE_MAX_SCOPES,
});

/**
 * Best-effort hygiene must not scan the whole log on every push: at most one compaction run per
 * story per hour. The throttle lives in `@keres/charon`; this binding keeps the Keres vocabulary.
 */
export function shouldCompactStoryNow(storyId: string, nowMs: number = Date.now()): boolean {
  return compactionThrottle.shouldCompact(storyId, nowMs);
}

/** Test seam for the process-memory throttle above. */
export function resetCompactionThrottle(): void {
  compactionThrottle.reset();
}

/**
 * Whether an applied Story update may have flipped `favoriteBehavior` (the only change that can
 * expose imported favorites with no operation logs). Reorders, deletes, creates, and unrelated
 * edits cannot - and the pull-time fingerprint repair self-heals anything this misses.
 */
export function storyUpdateFlipsFavorites(update: StoryUpdate): boolean {
  return (
    update.entity === 'Story' &&
    update.type === 'update' &&
    typeof (update as UpdateStoryUpdate).changes?.favoriteBehavior !== 'undefined'
  );
}

/**
 * Whether an applied Story update touched `isNsfw`. Turning the flag on expels non-verified
 * collaborators (see `SyncPushService`); turning it off needs no repair. Creates cannot carry
 * collaborators yet, so only updates matter.
 */
export function storyUpdateTouchesNsfw(update: StoryUpdate): boolean {
  return (
    update.entity === 'Story' &&
    update.type === 'update' &&
    typeof (update as UpdateStoryUpdate).changes?.isNsfw !== 'undefined'
  );
}
