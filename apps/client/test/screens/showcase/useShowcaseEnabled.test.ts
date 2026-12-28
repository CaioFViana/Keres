import { renderHook, waitFor } from '@testing-library/react-native';
import { useShowcaseEnabled } from '@/src/screens/showcase/useShowcaseEnabled';

const mockGetConfig = jest.fn();

jest.mock('@/src/services/api/ShowcaseApiService', () => ({
  showcaseApiService: {
    getConfig: (...args: unknown[]) => mockGetConfig(...args),
  },
}));

const source = { kind: 'server', server: { id: 'srv-1', url: 'https://keres.example' } } as never;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('useShowcaseEnabled', () => {
  it('stays false while the config is still being read', async () => {
    mockGetConfig.mockReturnValue(new Promise(() => {}));
    const { result } = await renderHook(() => useShowcaseEnabled(source));

    expect(result.current).toBe(false);
    expect(mockGetConfig).toHaveBeenCalledWith(source);
  });

  it('is true only when the server says its showcase is on', async () => {
    mockGetConfig.mockResolvedValue({ showcaseEnabled: true });
    const { result } = await renderHook(() => useShowcaseEnabled(source));

    await waitFor(() => expect(result.current).toBe(true));
  });

  it('stays false when the server showcase is off', async () => {
    mockGetConfig.mockResolvedValue({ showcaseEnabled: false });
    const { result } = await renderHook(() => useShowcaseEnabled(source));

    await waitFor(() => expect(mockGetConfig).toHaveBeenCalled());
    expect(result.current).toBe(false);
  });

  it('stays false when the config cannot be read', async () => {
    mockGetConfig.mockResolvedValue(null);
    const { result } = await renderHook(() => useShowcaseEnabled(source));

    await waitFor(() => expect(mockGetConfig).toHaveBeenCalled());
    expect(result.current).toBe(false);
  });

  it('never asks about a source it does not have', async () => {
    const { result } = await renderHook(() => useShowcaseEnabled(null));

    expect(result.current).toBe(false);
    expect(mockGetConfig).not.toHaveBeenCalled();
  });
});
