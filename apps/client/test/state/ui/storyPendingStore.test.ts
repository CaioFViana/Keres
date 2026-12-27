import { useStoryPendingStore } from '@/src/state/ui/storyPendingStore';

describe('storyPendingStore', () => {
  beforeEach(() => useStoryPendingStore.getState().reset());

  it('records, updates and clears a story pending count', () => {
    const { setPending } = useStoryPendingStore.getState();

    setPending('story-1', 3);
    expect(useStoryPendingStore.getState().pendingByStoryId).toEqual({ 'story-1': 3 });

    setPending('story-1', 7);
    expect(useStoryPendingStore.getState().pendingByStoryId).toEqual({ 'story-1': 7 });

    setPending('story-1', 0);
    expect(useStoryPendingStore.getState().pendingByStoryId).toEqual({});
  });

  it('keeps the same map reference when the count does not change', () => {
    const { setPending } = useStoryPendingStore.getState();
    setPending('story-1', 3);
    const before = useStoryPendingStore.getState().pendingByStoryId;

    setPending('story-1', 3);
    setPending('story-2', 0);
    expect(useStoryPendingStore.getState().pendingByStoryId).toBe(before);
  });

  it('treats a negative count as no pending and resets everything', () => {
    const { setPending, reset } = useStoryPendingStore.getState();
    setPending('story-1', 2);
    setPending('story-1', -1);
    expect(useStoryPendingStore.getState().pendingByStoryId).toEqual({});

    setPending('story-1', 2);
    reset();
    expect(useStoryPendingStore.getState().pendingByStoryId).toEqual({});
  });
});
