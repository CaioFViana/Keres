import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { logger } from '@/src/utils/logging/logger';

const STORAGE_KEY = '@keres/timeline-seen';

interface Persisted {
  /** The newest timeline post (by publishedAt, ISO) the person has seen. */
  seenAt: string | null;
  /** The newest timeline post any probe has observed, seen or not. */
  latestAt: string | null;
  /** Timeline posts already there on the first probe are taken as seen, like official News. */
  baselined: boolean;
}

interface UnseenTimelineState extends Persisted {
  hydrate: () => Promise<void>;
  /** What the timeline feeds say now: the newest post across the probed servers, if any. */
  observe: (latestAt: string | null) => Promise<void>;
  /**
   * The person opened the Timeline tab: everything observed so far is seen - and, when the feed
   * itself has loaded a newer post than the probe has reported yet, that too (`upTo`), so the
   * probe landing a moment later cannot resurrect the dot over posts already read.
   */
  markSeen: (upTo?: string | null) => Promise<void>;
  reset: () => void;
}

/** The later of two ISO instants, either side possibly absent: the marks only ever move forward. */
function laterOf(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

let hydration: Promise<void> | null = null;

const persist = (state: Persisted) => {
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state)).catch(() => {
    // The mark is a convenience: losing a write only brings the dot back.
  });
};

/**
 * Whether an author published a timeline post this person has not opened since - kept on this
 * device only, the same arrangement as unseen official News: opening the Timeline tab is what
 * clears it. The digest reads the same checkpoint, so a post already announced in a digest is
 * not announced again once it has been opened.
 */
export const useUnseenTimelineStore = create<UnseenTimelineState>((set, get) => ({
  seenAt: null,
  latestAt: null,
  baselined: false,

  hydrate: () => {
    hydration ??= (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<Persisted>;
        set({
          seenAt: parsed.seenAt ?? null,
          latestAt: parsed.latestAt ?? null,
          baselined: parsed.baselined === true,
        });
      } catch {
        // A corrupt entry reads as empty.
      }
    })();
    return hydration;
  },

  observe: async (latestAt) => {
    await get().hydrate();
    const { seenAt, latestAt: previousLatest, baselined } = get();
    const mergedLatest = laterOf(previousLatest, latestAt);
    const nextSeen = baselined ? seenAt : mergedLatest;
    set({ latestAt: mergedLatest, seenAt: nextSeen, baselined: true });
    persist({ seenAt: nextSeen, latestAt: mergedLatest, baselined: true });
  },

  markSeen: async (upTo) => {
    await get().hydrate();
    const { seenAt, latestAt } = get();
    const nextSeen = laterOf(laterOf(seenAt, latestAt), upTo ?? null);
    if (nextSeen === seenAt) return;
    set({ seenAt: nextSeen });
    persist({ seenAt: nextSeen, latestAt, baselined: true });
  },

  reset: () => {
    hydration = null;
    set({ seenAt: null, latestAt: null, baselined: false });
    AsyncStorage.removeItem(STORAGE_KEY).catch((error) =>
      logger.debug('Clearing the unseen timeline failed.', error),
    );
  },
}));

/** Whether a timeline post arrived that the Timeline tab has not opened since. */
export const useHasUnseenTimeline = (): boolean =>
  useUnseenTimelineStore(
    (state) => state.latestAt !== null && (state.seenAt === null || state.latestAt > state.seenAt),
  );
