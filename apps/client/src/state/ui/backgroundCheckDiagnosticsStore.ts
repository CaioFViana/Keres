import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { logger } from '@/src/utils/logging/logger';

const STORAGE_KEY = '@keres/background-check-diagnostics';

/**
 * The outcome of the latest background notification check on this device. `console` is the only
 * log a release build writes to, and on a sideloaded APK that means logcat — unreachable without
 * adb. This record is the on-device answer to "did the periodic wake run, and what did it find?",
 * shown in Settings → Notifications.
 */
export interface BackgroundCheckRecord {
  /** When the check ran (device clock, ISO). */
  ranAt: string;
  ok: boolean;
  serversChecked: number;
  notificationsPosted: number;
  /** Failure message when `ok` is false, else null. */
  error: string | null;
}

interface BackgroundCheckDiagnosticsState {
  last: BackgroundCheckRecord | null;
  hydrate: () => Promise<void>;
  record: (record: BackgroundCheckRecord) => Promise<void>;
}

let hydration: Promise<void> | null = null;

function readRecord(raw: unknown): BackgroundCheckRecord | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const parsed = raw as Partial<BackgroundCheckRecord>;
  if (typeof parsed.ranAt !== 'string') return null;
  return {
    ranAt: parsed.ranAt,
    ok: parsed.ok === true,
    serversChecked: typeof parsed.serversChecked === 'number' ? parsed.serversChecked : 0,
    notificationsPosted:
      typeof parsed.notificationsPosted === 'number' ? parsed.notificationsPosted : 0,
    error: typeof parsed.error === 'string' ? parsed.error : null,
  };
}

/** Device-only diagnostics for the background delivery path; the server never sees this. */
export const useBackgroundCheckDiagnosticsStore = create<BackgroundCheckDiagnosticsState>(
  (set) => ({
    last: null,

    hydrate: () => {
      hydration ??= (async () => {
        try {
          const raw = await AsyncStorage.getItem(STORAGE_KEY);
          if (!raw) return;
          set({ last: readRecord(JSON.parse(raw)) });
        } catch {
          // A corrupt entry reads as "never ran".
        }
      })();
      return hydration;
    },

    record: async (record) => {
      set({ last: record });
      try {
        await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(record));
      } catch (error) {
        // Diagnostics are a convenience: losing a write must never fail the check itself.
        logger.debug('Persisting background check diagnostics failed.', error);
      }
    },
  }),
);
