import { AppState } from 'react-native';
import { logger } from '@/src/utils/logging/logger';
import type { BackgroundDeliveryPort } from './backgroundDeliveryPort';

/**
 * The app-lifecycle source the coordinator observes. `AppState` is the native reading; web and
 * desktop never construct the real one (their background port is unavailable, so the coordinator
 * is inert there beyond the discard-on-focus the notification hook already owns).
 */
export interface LifecycleSourcePort {
  currentState(): string;
  subscribe(callback: (state: string) => void): () => void;
}

/** Socket control, implemented by whoever owns the realtime connections (`SyncInitializer`). */
export interface RealtimeControlPort {
  setSuppressed(suppressed: boolean): void | Promise<void>;
}

export interface NotificationLifecycleDeps {
  lifecycle: LifecycleSourcePort;
  realtime: RealtimeControlPort;
  background: BackgroundDeliveryPort;
  /** The digest window setting; the OS floor (ADR-04) applies on top of it. */
  intervalMinutes: () => number;
}

/** WorkManager's periodic minimum — the background floor no setting may go below. */
export const BACKGROUND_INTERVAL_FLOOR_MINUTES = 15;

/**
 * Swaps notification transport with the app lifecycle (ADR-01), by injected ports only — the
 * composition root (`useNotifications`, wired from `SyncInitializer`) builds it, the way
 * `appSyncEngine` builds the sync engine. No notification is ever *shown* from here: while the
 * app is focused the center discards (its rule, unchanged); this coordinator only decides which
 * transport is awake — sockets in the foreground, the periodic background check behind.
 *
 * `inactive` is transient on both OSes (permission dialogs, call banners) and changes nothing:
 * only a real `background` suppresses sockets, only `active` restores them.
 */
export class NotificationLifecycleCoordinator {
  private unsubscribe: (() => void) | null = null;
  private suppressed = false;

  constructor(private readonly deps: NotificationLifecycleDeps) {}

  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.deps.lifecycle.subscribe((state) => {
      void this.applyState(state);
    });
    void this.applyState(this.deps.lifecycle.currentState());
  }

  /** Unsubscribes and disarms the background check. Sockets are left to their owner to stop. */
  async stop(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.suppressed) {
      this.suppressed = false;
      await this.deps.background.cancel();
    }
  }

  async applyState(state: string): Promise<void> {
    if (!this.deps.background.isAvailable()) return;
    try {
      if (state === 'background') {
        if (this.suppressed) return;
        this.suppressed = true;
        await this.deps.realtime.setSuppressed(true);
        const minutes = Math.max(this.deps.intervalMinutes(), BACKGROUND_INTERVAL_FLOOR_MINUTES);
        await this.deps.background.register(minutes);
      } else if (state === 'active') {
        if (!this.suppressed) return;
        this.suppressed = false;
        await this.deps.background.cancel();
        await this.deps.realtime.setSuppressed(false);
      }
    } catch (error) {
      logger.debug('Notification lifecycle transition failed.', error);
    }
  }
}

/** The real lifecycle source: React Native's `AppState`, the one reading the OS maintains. */
export function createAppStateLifecycleSource(): LifecycleSourcePort {
  return {
    currentState: () => AppState.currentState ?? 'active',
    subscribe: (callback) => {
      const subscription = AppState.addEventListener('change', callback);
      return () => subscription.remove();
    },
  };
}
