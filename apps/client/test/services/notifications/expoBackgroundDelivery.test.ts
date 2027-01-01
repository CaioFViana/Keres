import { AppState } from 'react-native';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { runBackgroundNotificationCheck } from '@/src/services/notifications/backgroundNotificationCheck';
// Imported after the mocks below in source order (jest hoists the mocks above imports):
// on Android this module defines the background task at load time.
import {
  BACKGROUND_NOTIFICATION_TASK,
  ExpoBackgroundDelivery,
  noteAppForegroundState,
} from '@/src/services/notifications/expoBackgroundDelivery';

jest.mock('expo-background-task', () => ({
  registerTaskAsync: jest.fn(async () => {}),
  unregisterTaskAsync: jest.fn(async () => {}),
  BackgroundTaskResult: { Success: 1, Failed: 2 },
}));
jest.mock('expo-task-manager', () => ({
  defineTask: jest.fn(),
}));
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: jest.fn(() => ({})),
}));
jest.mock('@/src/utils/platform/clientFlavor', () => ({
  ...jest.requireActual('@/src/utils/platform/clientFlavor'),
  getPlatformOS: () => 'android',
}));
jest.mock('@/src/services/notifications/backgroundNotificationCheck', () => ({
  runBackgroundNotificationCheck: jest.fn(async () => ({
    serversChecked: 0,
    serversViaSummary: 0,
    notificationsPosted: 0,
  })),
}));
const mockRecord = jest.fn(async (_record: unknown) => {});
jest.mock('@/src/state/ui/backgroundCheckDiagnosticsStore', () => ({
  useBackgroundCheckDiagnosticsStore: {
    getState: () => ({ record: (...args: [unknown]) => mockRecord(...args) }),
  },
}));
jest.mock('@/src/state/app/userSettingsStore', () => ({
  useUserSettingsStore: {
    getState: () => ({
      initializeSettings: async () => null,
      notificationSettings: null,
    }),
  },
}));
jest.mock('@/src/state/ui/notificationCheckpointStore', () => ({
  useNotificationCheckpointStore: {
    getState: () => ({
      hydrate: async () => {},
      checkpointOf: () => ({
        watermark: null,
        announcedNewsAt: null,
        announcedTimelineAt: null,
        lastMessageIdByPeer: {},
      }),
      advance: async () => {},
    }),
  },
}));
jest.mock('@/src/db', () => ({
  db: {},
  initializeDrizzle: () => ({}),
}));
jest.mock('@/src/services/servers/ServerService', () => ({
  createServerService: () => ({ getAllServers: async () => [] }),
}));

const defineTask = jest.mocked(TaskManager.defineTask);
// Captured at load: beforeEach clears mock history, which would erase the import-time call.
const taskCallback = defineTask.mock.calls[0][1] as () => Promise<number>;
const check = jest.mocked(runBackgroundNotificationCheck);
const setAppState = (state: string) => {
  noteAppForegroundState(state);
};

beforeEach(() => {
  jest.clearAllMocks();
  noteAppForegroundState('background');
  check.mockResolvedValue({ serversChecked: 0, serversViaSummary: 0, notificationsPosted: 0 });
});

describe('ExpoBackgroundDelivery task definition', () => {
  it('defines the task at module load, before any component could mount', () => {
    // History is cleared per test; the callback captured at import is the proof it ran at load.
    expect(defineTask).toBeDefined();
    expect(taskCallback).toEqual(expect.any(Function));
  });

  it('no-ops while foregrounded and runs the check while backgrounded', async () => {
    const callback = taskCallback;

    setAppState('active');
    await expect(callback()).resolves.toBe(BackgroundTask.BackgroundTaskResult.Success);
    expect(check).not.toHaveBeenCalled();
    expect(mockRecord).not.toHaveBeenCalled();

    setAppState('background');
    await expect(callback()).resolves.toBe(BackgroundTask.BackgroundTaskResult.Success);
    expect(check).toHaveBeenCalledTimes(1);
    expect(mockRecord).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, serversChecked: 0, notificationsPosted: 0 }),
    );
  });

  it('ignores AppState.currentState in a headless process (no lifecycle events ever fired)', async () => {
    // A headless launch has no activity: currentState can read 'active' while no UI exists.
    // The flag stays at its background default until a real 'active' event arrives.
    (AppState as { currentState: string }).currentState = 'active';
    noteAppForegroundState('background');
    await expect(taskCallback()).resolves.toBe(BackgroundTask.BackgroundTaskResult.Success);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('records the check outcome for the on-device diagnostics row', async () => {
    check.mockResolvedValueOnce({
      serversChecked: 2,
      serversViaSummary: 1,
      notificationsPosted: 3,
    });
    setAppState('background');
    await taskCallback();
    expect(mockRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        serversChecked: 2,
        notificationsPosted: 3,
        error: null,
        ranAt: expect.any(String),
      }),
    );
  });

  it('reports Failed when the check throws, and records the failure', async () => {
    check.mockRejectedValueOnce(new Error('boom'));
    setAppState('background');
    const callback = taskCallback;
    await expect(callback()).resolves.toBe(BackgroundTask.BackgroundTaskResult.Failed);
    expect(mockRecord).toHaveBeenCalledWith(expect.objectContaining({ ok: false, error: 'boom' }));
  });
});

describe('ExpoBackgroundDelivery registration', () => {
  it('registers in minutes and unregisters by task name', async () => {
    const port = new ExpoBackgroundDelivery();
    await port.register(15);
    expect(jest.mocked(BackgroundTask.registerTaskAsync)).toHaveBeenCalledWith(
      BACKGROUND_NOTIFICATION_TASK,
      { minimumInterval: 15 },
    );
    await port.cancel();
    expect(jest.mocked(BackgroundTask.unregisterTaskAsync)).toHaveBeenCalledWith(
      BACKGROUND_NOTIFICATION_TASK,
    );
  });

  it('runNowOnBackground runs one immediate check', async () => {
    setAppState('background');
    await new ExpoBackgroundDelivery().runNowOnBackground?.();
    expect(check).toHaveBeenCalledTimes(1);
  });
});
