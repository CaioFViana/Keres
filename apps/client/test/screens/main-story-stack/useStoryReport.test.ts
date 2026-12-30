import { act, cleanup, renderHook } from '@testing-library/react-native';

import { useStoryReport } from '@/src/screens/main-story-stack/useStoryReport';

const mockGetServerById = jest.fn();
const mockReport = jest.fn();
const mockNotify = jest.fn();
const mockIsOffline = jest.fn<boolean, [unknown]>(() => false);

const mockDb = {};
let mockSelectedStory: { id: string; serverId: string | null } | null = {
  id: 'story-1',
  serverId: 'server-1',
};

jest.mock('@/src/db', () => ({ __esModule: true, useDrizzle: () => mockDb }));
jest.mock('@/src/services/servers/ServerService', () => ({
  __esModule: true,
  createServerService: () => ({
    getServerById: (id: string) => mockGetServerById(id),
  }),
}));
jest.mock('@/src/services/api/StoryReportApiService', () => ({
  __esModule: true,
  storyReportApi: { report: (...args: unknown[]) => mockReport(...args) },
}));
jest.mock('@/src/services/api/apiClient', () => ({
  __esModule: true,
  isOfflineError: (error: unknown) => mockIsOffline(error),
}));
jest.mock('@/src/state/story/storyStore', () => ({
  __esModule: true,
  useStoryStore: (selector?: (state: unknown) => unknown) => {
    const state = { selectedStory: mockSelectedStory };
    return selector ? selector(state) : state;
  },
}));
jest.mock('@/src/state/ui/notificationStore', () => ({
  __esModule: true,
  useNotificationStore: (selector?: (state: unknown) => unknown) => {
    const state = { showNotification: mockNotify };
    return selector ? selector(state) : state;
  },
}));

const SERVER = { id: 'server-1', url: 'https://example.test' };

beforeEach(() => {
  jest.clearAllMocks();
  mockSelectedStory = { id: 'story-1', serverId: 'server-1' };
  mockGetServerById.mockResolvedValue(SERVER);
  mockReport.mockResolvedValue(undefined);
  mockIsOffline.mockReturnValue(false);
});

afterEach(async () => {
  await cleanup();
});

describe('useStoryReport', () => {
  it('offers no report for a local-only story and never looks a server up', async () => {
    mockSelectedStory = { id: 'story-1', serverId: null };
    const { result } = await renderHook(() => useStoryReport('story-1'));

    expect(result.current.canReport).toBe(false);
    await act(async () => {
      await expect(result.current.report('spam')).resolves.toBe(false);
    });
    expect(mockGetServerById).not.toHaveBeenCalled();
    expect(mockReport).not.toHaveBeenCalled();
  });

  it('offers no report without a story either', async () => {
    const { result } = await renderHook(() => useStoryReport(undefined));

    expect(result.current.canReport).toBe(false);
    await act(async () => {
      await expect(result.current.report('spam')).resolves.toBe(false);
    });
    expect(mockGetServerById).not.toHaveBeenCalled();
  });

  it('says so when the linked server is gone from the device', async () => {
    mockGetServerById.mockResolvedValue(null);
    const { result } = await renderHook(() => useStoryReport('story-1'));

    await act(async () => {
      await expect(result.current.report('spam')).resolves.toBe(false);
    });
    expect(mockNotify).toHaveBeenCalledWith('report_no_server', 'error');
    expect(mockReport).not.toHaveBeenCalled();
  });

  it('sends the report to the linked server and confirms it', async () => {
    const { result } = await renderHook(() => useStoryReport('story-1'));

    await act(async () => {
      await expect(result.current.report('spam', 'spam_abuse')).resolves.toBe(true);
    });
    expect(mockReport).toHaveBeenCalledWith(SERVER, 'story-1', 'spam', 'spam_abuse');
    expect(mockNotify).toHaveBeenCalledWith('report_story_sent', 'success');
    expect(result.current.sending).toBe(false);
  });

  it('names the unreachable server, the rate limit and the forbidden server apart', async () => {
    const { result } = await renderHook(() => useStoryReport('story-1'));

    mockIsOffline.mockReturnValue(true);
    mockReport.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      await expect(result.current.report('spam')).resolves.toBe(false);
    });
    expect(mockNotify).toHaveBeenLastCalledWith('server_unreachable', 'error');

    mockIsOffline.mockReturnValue(false);
    mockReport.mockRejectedValueOnce({ response: { status: 429 } });
    await act(async () => {
      await expect(result.current.report('spam')).resolves.toBe(false);
    });
    expect(mockNotify).toHaveBeenLastCalledWith('message_limit_reached', 'error');

    mockReport.mockRejectedValueOnce({ response: { status: 403 } });
    await act(async () => {
      await expect(result.current.report('spam')).resolves.toBe(false);
    });
    expect(mockNotify).toHaveBeenLastCalledWith('report_story_forbidden', 'error');
  });

  it('falls back to the generic failure for anything else', async () => {
    mockReport.mockRejectedValueOnce({ response: { status: 500 } });
    const { result } = await renderHook(() => useStoryReport('story-1'));

    await act(async () => {
      await expect(result.current.report('spam')).resolves.toBe(false);
    });
    expect(mockNotify).toHaveBeenCalledWith('report_story_failed', 'error');
  });
});
