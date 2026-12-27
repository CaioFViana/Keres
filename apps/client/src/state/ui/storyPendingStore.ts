import { create } from 'zustand';

/**
 * Reactive mirror of the unfocused-story pending counts the notification watcher computes
 * (server operations not yet applied here, per story). The digest center keeps its own copy
 * for the flush; this store is what the story list reads to badge each row. In-memory only:
 * the startup/reconnect previews recompute every count, so nothing needs persisting.
 */
interface StoryPendingState {
  pendingByStoryId: Record<string, number>;
  setPending: (storyId: string, pending: number) => void;
  reset: () => void;
}

export const useStoryPendingStore = create<StoryPendingState>((set) => ({
  pendingByStoryId: {},

  setPending: (storyId, pending) =>
    set((state) => {
      if (pending <= 0) {
        if (!(storyId in state.pendingByStoryId)) return state;
        const next = { ...state.pendingByStoryId };
        delete next[storyId];
        return { pendingByStoryId: next };
      }
      if (state.pendingByStoryId[storyId] === pending) return state;
      return { pendingByStoryId: { ...state.pendingByStoryId, [storyId]: pending } };
    }),

  reset: () => set({ pendingByStoryId: {} }),
}));

/** One story's pending update count (0 when the server is not ahead of this device). */
export function useStoryPendingUpdates(storyId: string): number {
  return useStoryPendingStore((state) => state.pendingByStoryId[storyId] ?? 0);
}
