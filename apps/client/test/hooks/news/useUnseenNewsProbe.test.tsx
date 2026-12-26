import { renderHook, waitFor } from '@testing-library/react-native';
import { useUnseenNewsProbe } from '@/src/hooks/news/useUnseenNewsProbe';

const mockGetConfig = jest.fn();
const mockListNews = jest.fn();
const mockObserve = jest.fn();

const mockCapable = { kind: 'server', server: { id: 'capable', url: 'https://capable.example' } };
const mockOlder = { kind: 'guest', origin: 'https://older.example' };

jest.mock('@/src/screens/showcase/useShowcaseSources', () => ({
  useShowcaseSources: () => ({ servers: [], guestServers: [] }),
  showcaseSourcesOf: () => [mockCapable, mockOlder],
}));
jest.mock('@/src/services/api/ShowcaseApiService', () => ({
  showcaseApiService: {
    getConfig: (...args: unknown[]) => mockGetConfig(...args),
    listNews: (...args: unknown[]) => mockListNews(...args),
  },
}));
jest.mock('@/src/state/ui/unseenNewsStore', () => ({
  useUnseenNewsStore: (selector: (state: { observe: typeof mockObserve }) => unknown) =>
    selector({ observe: mockObserve }),
}));

function configFor(source: { origin?: string }): Promise<unknown> {
  return Promise.resolve(
    source.origin === mockOlder.origin
      ? { showcaseEnabled: true }
      : { showcaseEnabled: true, newsPosts: true },
  );
}

describe('useUnseenNewsProbe', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetConfig.mockImplementation(configFor);
    mockObserve.mockResolvedValue(undefined);
  });

  it('skips a server that does not advertise news and observes the newest post of the rest', async () => {
    mockListNews.mockResolvedValue({
      items: [{ publishedAt: '2026-02-01T00:00:00.000Z' }],
      total: 1,
    });

    await renderHook(() => useUnseenNewsProbe());

    await waitFor(() => expect(mockObserve).toHaveBeenCalledWith('2026-02-01T00:00:00.000Z'));
    expect(mockListNews).toHaveBeenCalledTimes(1);
    expect(mockListNews).toHaveBeenCalledWith(mockCapable, { limit: 1, offset: 0 });
  });

  it('observes nothing when only older servers answer', async () => {
    mockGetConfig.mockResolvedValue({ showcaseEnabled: true });

    await renderHook(() => useUnseenNewsProbe());

    await waitFor(() => expect(mockObserve).toHaveBeenCalledWith(null));
    expect(mockListNews).not.toHaveBeenCalled();
  });

  it('ignores a server whose news request fails', async () => {
    mockListNews.mockRejectedValue(new Error('offline'));

    await renderHook(() => useUnseenNewsProbe());

    await waitFor(() => expect(mockObserve).toHaveBeenCalledWith(null));
  });
});
