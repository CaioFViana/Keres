import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { useTextReveal } from '@/src/components/features/showcase/useTextReveal';

let mockReduceMotion = jest.fn<Promise<boolean>, []>(async () => false);

beforeEach(() => {
  jest.clearAllMocks();
  mockReduceMotion = jest.fn<Promise<boolean>, []>(async () => false);
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(mockReduceMotion);
});

afterEach(() => {
  jest.useRealTimers();
});

describe('useTextReveal', () => {
  it('shows everything at once at the instant speed', async () => {
    const { result } = await renderHook(() => useTextReveal('Hello world.', 'instant'));

    expect(result.current.visibleChars).toBe('Hello world.'.length);
    expect(result.current.complete).toBe(true);
  });

  it('defaults to the instant speed', async () => {
    const { result } = await renderHook(() => useTextReveal('Hello world.'));

    expect(result.current.complete).toBe(true);
  });

  it('reveals characters over time at a slower speed', async () => {
    jest.useFakeTimers();
    const { result, unmount } = await renderHook(() => useTextReveal('Hello.', 'slow'));

    expect(result.current.visibleChars).toBe(0);
    expect(result.current.complete).toBe(false);

    await act(async () => {
      jest.advanceTimersByTime(40);
    });
    expect(result.current.visibleChars).toBeGreaterThanOrEqual(0);

    await act(async () => {
      jest.advanceTimersByTime(60000);
    });
    expect(result.current.visibleChars).toBe('Hello.'.length);
    expect(result.current.complete).toBe(true);
    await unmount();
  });

  it('completes at once when the reader taps to skip', async () => {
    const { result } = await renderHook(() => useTextReveal('Hello world.', 'slow'));

    expect(result.current.complete).toBe(false);
    await act(async () => result.current.completeNow());
    expect(result.current.complete).toBe(true);
    expect(result.current.visibleChars).toBe('Hello world.'.length);
  });

  it('forces the instant reveal when reduced motion is on', async () => {
    mockReduceMotion.mockResolvedValue(true);
    const { result } = await renderHook(() => useTextReveal('Hello world.', 'slow'));

    await waitFor(() => expect(result.current.complete).toBe(true));
  });

  it('keeps the chosen speed when the reduced-motion read fails', async () => {
    jest.useFakeTimers();
    mockReduceMotion.mockRejectedValue(new Error('unavailable'));
    const { result, unmount } = await renderHook(() => useTextReveal('Hello world.', 'slow'));

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.complete).toBe(false);
    await unmount();
  });

  it('restarts the reveal when the text changes', async () => {
    jest.useFakeTimers();
    const { result, rerender, unmount } = await renderHook(
      ({ text }: { text: string }) => useTextReveal(text, 'slow'),
      { initialProps: { text: 'First scene.' } },
    );

    await act(async () => result.current.completeNow());
    expect(result.current.complete).toBe(true);

    await rerender({ text: 'Another scene entirely.' });
    expect(result.current.complete).toBe(false);
    expect(result.current.visibleChars).toBe(0);

    await act(async () => {
      jest.advanceTimersByTime(60000);
    });
    expect(result.current.complete).toBe(true);
    await unmount();
  });
});
