/**
 * @jest-environment node
 */
import { createAppSyncNotifier } from '@/src/services/sync/SyncNotifier';

const mockNotify = jest.fn();

jest.mock('@/src/state/ui/notificationStore', () => ({
  __esModule: true,
  useNotificationStore: { getState: () => ({ showNotification: mockNotify }) },
}));
jest.mock('@/src/utils/format/i18n', () => ({
  __esModule: true,
  default: {
    t: (key: string, options?: Record<string, unknown>) => {
      if (!options) return key;
      const phase = options.phase ? `[${String(options.phase)}] ` : '';
      return `${key} ${phase}(${String(options.detail ?? '')})`;
    },
  },
}));

describe('SyncNotifier failure messages', () => {
  beforeEach(() => mockNotify.mockClear());

  it('shows the phase and the failure words on a sync failure', () => {
    createAppSyncNotifier().syncFailed({
      phase: 'pull',
      scopeId: 'story-1',
      message: 'HTTP 500: boom',
    });

    expect(mockNotify).toHaveBeenCalledWith(expect.stringContaining('sync_failed_detail'), 'error');
    const [message] = mockNotify.mock.calls[0] as [string, string];
    expect(message).toContain('sync_phase_pull');
    expect(message).toContain('HTTP 500: boom');
  });

  it('shows the failure words on a push failure', () => {
    createAppSyncNotifier().pushFailed({
      phase: 'push',
      scopeId: 'story-1',
      message: 'HTTP 422: invalid op',
    });

    const [message, type] = mockNotify.mock.calls[0] as [string, string];
    expect(message).toContain('sync_push_failed_detail');
    expect(message).toContain('HTTP 422: invalid op');
    expect(type).toBe('error');
  });

  it('keeps the bare keys only for a detail-less call', () => {
    const notifier = createAppSyncNotifier();
    notifier.syncFailed();
    notifier.pushFailed();

    expect(mockNotify).toHaveBeenCalledWith('sync_failed', 'error');
    expect(mockNotify).toHaveBeenCalledWith('sync_push_failed', 'error');
  });
});
