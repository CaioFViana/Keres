import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { logger } from '@/src/utils/logging/logger';

const STORAGE_KEY = '@keres/news-seen';

interface Persisted {
  /** The newest official post (by publishedAt, ISO) the person has seen. */
  seenAt: string | null;
  /** The newest official post any probe has observed, seen or not. */
  latestAt: string | null;
  /** Official posts already there on the first probe are taken as seen, like the inbox's first look. */
  baselined: boolean;
}

interface UnseenNewsState extends Persisted {
  hydrate: () => Promise<void>;
  /** What the official feeds say now: the newest post across the probed servers, if any. */
  observe: (latestAt: string | null) => Promise<void>;
  /** The person opened News: everything observed so far is seen. */
  markSeen: () => Promise<void>;
  reset: () => void;
}

let hydration: Promise<void> | null = null;

const persist = (state: Persisted) => {
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state)).catch(() => {
    // The mark is a convenience: losing a write only brings the dot back.
  });
};

/**
 * Whether the administrators wrote an official post this person has not opened yet - kept on this
 * device only, the same arrangement as the unseen messages: the dot on the News drawer entry is
 * the trace, opening News is what clears it.
 */
export const useUnseenNewsStore = create<UnseenNewsState>((set, get) => ({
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
          seenAt: typeof parsed.seenAt === 'string' ? parsed.seenAt : null,
          latestAt: typeof parsed.latestAt === 'string' ? parsed.latestAt : null,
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
    const { seenAt, baselined } = get();
    const firstLook = !baselined;
    const nextSeen = firstLook ? latestAt : seenAt;
    set({ latestAt, seenAt: nextSeen, baselined: true });
    persist({ seenAt: nextSeen, latestAt, baselined: true });
  },

  markSeen: async () => {
    await get().hydrate();
    const { seenAt, latestAt, baselined } = get();
    if (seenAt === latestAt) return;
    set({ seenAt: latestAt });
    persist({ seenAt: latestAt, latestAt, baselined });
  },

  reset: () => {
    hydration = null;
    set({ seenAt: null, latestAt: null, baselined: false });
    AsyncStorage.removeItem(STORAGE_KEY).catch((error) =>
      logger.debug('Clearing the unseen news failed.', error),
    );
  },
}));

/** Whether an official post arrived that News has not opened since. */
export const useHasUnseenNews = (): boolean =>
  useUnseenNewsStore((state) => state.latestAt !== null && state.latestAt !== state.seenAt);
