import { renderHook, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import type { NewsPostSummary } from '@keres/shared';
import { useNewsPostCoverUrl } from '@/src/screens/showcase/useNewsPostCoverUrl';

const mockFetchPostImageObjectUrl = jest.fn();

jest.mock('@/src/services/api/ShowcaseApiService', () => ({
  showcasePostMediaUrl: (_source: unknown, postId: string, hash: string) =>
    `post://${postId}/${hash}`,
  showcaseApiService: {
    fetchPostImageObjectUrl: (...args: unknown[]) => mockFetchPostImageObjectUrl(...args),
  },
}));

const source = { kind: 'server', server: { id: 'srv-1', url: 'https://keres.example' } } as never;

const cover = { hash: 'h1', mimeType: 'image/png', sizeBytes: 10, sortOrder: 0, caption: null };

const post = (over: Partial<NewsPostSummary> = {}): NewsPostSummary =>
  ({
    id: 'post-1',
    isNsfw: false,
    cover,
    ...over,
  }) as NewsPostSummary;

const originalOs = Platform.OS;

beforeEach(() => {
  jest.clearAllMocks();
  mockFetchPostImageObjectUrl.mockResolvedValue('blob:cover');
  (URL as { createObjectURL?: unknown; revokeObjectURL?: unknown }).revokeObjectURL = jest.fn();
});

afterEach(() => {
  (Platform as { OS: string }).OS = originalOs;
});

describe('useNewsPostCoverUrl', () => {
  it('has no address for a post without a cover', async () => {
    const { result } = await renderHook(() => useNewsPostCoverUrl(source, post({ cover: null })));

    expect(result.current).toBeNull();
    expect(mockFetchPostImageObjectUrl).not.toHaveBeenCalled();
  });

  it('reads a safe cover straight from its address', async () => {
    const { result } = await renderHook(() => useNewsPostCoverUrl(source, post()));

    expect(result.current).toBe('post://post-1/h1');
    expect(mockFetchPostImageObjectUrl).not.toHaveBeenCalled();
  });

  it('draws no adults-only cover on native, where no fetch is made', async () => {
    const { result } = await renderHook(() => useNewsPostCoverUrl(source, post({ isNsfw: true })));

    expect(result.current).toBeNull();
    expect(mockFetchPostImageObjectUrl).not.toHaveBeenCalled();
  });

  it('fetches an adults-only cover on the web and revokes it when the row goes away', async () => {
    (Platform as { OS: string }).OS = 'web';
    const { result, unmount } = await renderHook(() =>
      useNewsPostCoverUrl(source, post({ isNsfw: true })),
    );

    await waitFor(() => expect(result.current).toBe('blob:cover'));
    expect(mockFetchPostImageObjectUrl).toHaveBeenCalledWith(source, 'post-1', 'h1');

    await unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:cover');
  });

  it('stays empty on the web when the adults-only image cannot be fetched', async () => {
    (Platform as { OS: string }).OS = 'web';
    mockFetchPostImageObjectUrl.mockResolvedValue(null);
    const { result } = await renderHook(() => useNewsPostCoverUrl(source, post({ isNsfw: true })));

    await waitFor(() => expect(mockFetchPostImageObjectUrl).toHaveBeenCalled());
    expect(result.current).toBeNull();
  });
});
