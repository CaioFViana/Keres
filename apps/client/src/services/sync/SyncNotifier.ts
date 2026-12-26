import type { SyncFailureDetail } from '@keres/charon/client';
import { useNotificationStore } from '@/src/state/ui/notificationStore';
import i18n from '@/src/utils/format/i18n';

/**
 * Presentation boundary for synchronization. The engine reports what happened; this adapter decides
 * how that result reaches the user and keeps stores and translations out of the protocol coordinator.
 */
export type SyncNotificationType = 'info' | 'success' | 'warning' | 'error';

export interface SyncNotifier {
  remoteUpdatesReceived(count: number, entities: string[]): void;
  remoteUpdatesFailed(entities: string[]): void;
  conflictsDetected(count: number): void;
  pushedUpdates(count: number): void;
  pushFailed(detail?: SyncFailureDetail): void;
  syncFailed(detail?: SyncFailureDetail): void;
  protocolMismatch(): void;
  scopeNotFound(): void;
  /** Escape hatch for transfer flows that build a finished message before notifying. */
  message(text: string, type: SyncNotificationType): void;
}

export const createAppSyncNotifier = (): SyncNotifier => {
  const notify = (message: string, type: SyncNotificationType) =>
    useNotificationStore.getState().showNotification(message, type);

  return {
    remoteUpdatesReceived: (count, entities) =>
      notify(i18n.t('sync_updates_received', { count, entities: entities.join(', ') }), 'info'),
    remoteUpdatesFailed: (entities) =>
      notify(i18n.t('sync_failed_to_apply_updates', { entities: entities.join(', ') }), 'error'),
    conflictsDetected: (count) => notify(i18n.t('sync_conflicts_detected', { count }), 'warning'),
    pushedUpdates: (count) => notify(i18n.t('sync_pushed_updates', { count }), 'success'),
    // A shown failure always says what happened (phase + the failure's own words); the bare
    // keys remain only for a detail-less call from a future/foreign path.
    pushFailed: (detail) =>
      notify(
        detail
          ? i18n.t('sync_push_failed_detail', { detail: detail.message })
          : i18n.t('sync_push_failed'),
        'error',
      ),
    syncFailed: (detail) =>
      notify(
        detail
          ? i18n.t('sync_failed_detail', {
              phase: i18n.t(`sync_phase_${detail.phase}`),
              detail: detail.message,
            })
          : i18n.t('sync_failed'),
        'error',
      ),
    protocolMismatch: () => notify(i18n.t('sync_protocol_mismatch'), 'error'),
    scopeNotFound: () => notify(i18n.t('sync_story_not_found'), 'error'),
    message: (text, type) => notify(text, type),
  };
};
