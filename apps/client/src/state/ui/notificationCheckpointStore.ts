import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { logger } from '@/src/utils/logging/logger';

const STORAGE_KEY = '@keres/notification-checkpoints';

/**
 * What one server's background summary has already announced on this device. Every mark only
 * ever moves forward, like the unseen stores' `seenAt`: a background wake is a fresh process
 * with no memory, so the "never twice the same thing" rule (ADR-05) must live here, not in a
 * module-level map. The foreground paths advance the same marks when they consume the same
 * change, so socket and summary never double-announce.
 */
export interface ServerNotificationCheckpoint {
  /** The server-issued watermark (`serverNow`) the next summary call resumes from. */
  watermark: string | null;
  /** Newest News post already included in a digest (the persisted twin of the center's `announcedAt`). */
  announcedNewsAt: string | null;
  /** Newest Timeline post already included in a digest. */
  announcedTimelineAt: string | null;
  /** Last announced message id per conversation peer key (`admin` or the peer's user id). */
  lastMessageIdByPeer: Record<string, string>;
}

export const EMPTY_CHECKPOINT: ServerNotificationCheckpoint = {
  watermark: null,
  announcedNewsAt: null,
  announcedTimelineAt: null,
  lastMessageIdByPeer: {},
};

interface Persisted {
  servers: Record<string, ServerNotificationCheckpoint>;
}

interface NotificationCheckpointState {
  servers: Record<string, ServerNotificationCheckpoint>;
  hydrate: () => Promise<void>;
  checkpointOf: (serverId: string) => ServerNotificationCheckpoint;
  /**
   * Moves the given marks forward (never backward) and persists. Message marks arrive keyed by
   * peer; a mark at or behind the stored id is ignored, which is what stops a re-announcement.
   */
  advance: (
    serverId: string,
    marks: {
      watermark?: string | null;
      newsAt?: string | null;
      timelineAt?: string | null;
      messageIdByPeer?: Record<string, string>;
    },
  ) => Promise<void>;
  reset: () => void;
}

/** The later of two ISO instants, either side possibly absent. */
function laterOf(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

let hydration: Promise<void> | null = null;
let writeChain: Promise<void> = Promise.resolve();

const persist = (state: Persisted) => {
  // Serialized: two advances in the same wake must not let the older write land last.
  writeChain = writeChain
    .then(() => AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state)))
    .catch((error) => {
      // The marks are a convenience: losing a write only brings a repeated announcement back.
      logger.debug('Persisting notification checkpoints failed.', error);
    });
  return writeChain;
};

function readCheckpoint(raw: unknown): ServerNotificationCheckpoint {
  if (typeof raw !== 'object' || raw === null) return { ...EMPTY_CHECKPOINT };
  const parsed = raw as Partial<ServerNotificationCheckpoint>;
  return {
    watermark: typeof parsed.watermark === 'string' ? parsed.watermark : null,
    announcedNewsAt: typeof parsed.announcedNewsAt === 'string' ? parsed.announcedNewsAt : null,
    announcedTimelineAt:
      typeof parsed.announcedTimelineAt === 'string' ? parsed.announcedTimelineAt : null,
    lastMessageIdByPeer:
      parsed.lastMessageIdByPeer && typeof parsed.lastMessageIdByPeer === 'object'
        ? parsed.lastMessageIdByPeer
        : {},
  };
}

/**
 * Per-server dedup checkpoints for background summaries — device-only, like every unseen store:
 * the server never learns what was announced or read here.
 */
export const useNotificationCheckpointStore = create<NotificationCheckpointState>((set, get) => ({
  servers: {},

  hydrate: () => {
    hydration ??= (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<Persisted>;
        const servers: Record<string, ServerNotificationCheckpoint> = {};
        for (const [serverId, checkpoint] of Object.entries(parsed.servers ?? {})) {
          servers[serverId] = readCheckpoint(checkpoint);
        }
        set({ servers });
      } catch {
        // A corrupt entry reads as empty.
      }
    })();
    return hydration;
  },

  checkpointOf: (serverId) => get().servers[serverId] ?? EMPTY_CHECKPOINT,

  advance: async (serverId, marks) => {
    await get().hydrate();
    const current = get().checkpointOf(serverId);
    const lastMessageIdByPeer = { ...current.lastMessageIdByPeer };
    for (const [peer, messageId] of Object.entries(marks.messageIdByPeer ?? {})) {
      if ((lastMessageIdByPeer[peer] ?? '') < messageId) lastMessageIdByPeer[peer] = messageId;
    }
    const next: ServerNotificationCheckpoint = {
      watermark: laterOf(current.watermark, marks.watermark ?? null),
      announcedNewsAt: laterOf(current.announcedNewsAt, marks.newsAt ?? null),
      announcedTimelineAt: laterOf(current.announcedTimelineAt, marks.timelineAt ?? null),
      lastMessageIdByPeer,
    };
    if (
      next.watermark === current.watermark &&
      next.announcedNewsAt === current.announcedNewsAt &&
      next.announcedTimelineAt === current.announcedTimelineAt &&
      Object.keys(lastMessageIdByPeer).length === Object.keys(current.lastMessageIdByPeer).length
    ) {
      return;
    }
    const servers = { ...get().servers, [serverId]: next };
    set({ servers });
    await persist({ servers });
  },

  reset: () => {
    hydration = null;
    set({ servers: {} });
    AsyncStorage.removeItem(STORAGE_KEY).catch((error) =>
      logger.debug('Clearing notification checkpoints failed.', error),
    );
  },
}));
