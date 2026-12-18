import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsPostReactionSummary, NewsPostSummary } from '@keres/shared';
import { usePostList } from '@/showcase/hooks/usePostList';
import { click, flush, render } from '@test/helpers/react';

const mocks = vi.hoisted(() => ({
  reactToPost: vi.fn(),
  auth: {
    status: 'anonymous' as 'loading' | 'anonymous' | 'signed-in',
    viewer: null as { userId: string } | null,
    seesNsfw: false,
    login: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
  },
}));

vi.mock('@/showcase/api/showcaseApi', () => ({ reactToPost: mocks.reactToPost }));
vi.mock('@/showcase/auth/ShowcaseAuthProvider', () => ({
  useShowcaseAuth: () => mocks.auth,
}));

const post = (id: string): NewsPostSummary =>
  ({
    id,
    title: `Post ${id}`,
    reactions: {
      counts: { like: 0, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 },
      total: 0,
      mine: null,
    },
  }) as NewsPostSummary;

const summary: NewsPostReactionSummary = {
  counts: { like: 3, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 },
  total: 3,
  mine: 'like',
};

/** A minimal screen over the hook: what a feed shows, plus the three actions it offers. */
function Probe({
  fetchPage,
}: {
  fetchPage: (
    offset: number,
    limit: number,
  ) => Promise<{ items: NewsPostSummary[]; total: number }>;
}) {
  const [listKey, setListKey] = useState('feed-a');
  const [bump, setBump] = useState(0);
  void bump;
  const list = usePostList(listKey, fetchPage);
  return (
    <div>
      <output data-testid="state">
        {JSON.stringify({
          ids: list.posts?.map((item) => item.id) ?? null,
          mine: list.posts?.map((item) => item.reactions.mine) ?? null,
          counts: list.posts?.map((item) => item.reactions.counts) ?? null,
          total: list.total,
          error: list.error,
          hasMore: list.hasMore,
        })}
      </output>
      <button type="button" data-testid="more" onClick={list.showMore}>
        more
      </button>
      <button type="button" data-testid="apply" onClick={() => list.applyReaction('p1', summary)}>
        apply
      </button>
      <button
        type="button"
        data-testid="apply-early"
        onClick={() => list.applyReaction('p1', summary)}
      >
        apply early
      </button>
      <button
        type="button"
        data-testid="react"
        onClick={() => {
          void list.react('p1', 'like');
        }}
      >
        react
      </button>
      <button type="button" data-testid="other-key" onClick={() => setListKey('feed-b')}>
        other key
      </button>
      <button
        type="button"
        data-testid="auth-ready"
        onClick={() => {
          mocks.auth.status = 'anonymous';
          setBump((current) => current + 1);
        }}
      >
        auth ready
      </button>
    </div>
  );
}

const stateOf = (container: HTMLElement) =>
  JSON.parse(container.querySelector('[data-testid="state"]')!.textContent!) as {
    ids: string[] | null;
    mine: (string | null)[] | null;
    counts: Array<Record<string, number>> | null;
    total: number | null;
    error: string | null;
    hasMore: boolean;
  };

/** The stream the hook opens: the test drives its frames by hand. */
class MockEventSource {
  static latest: MockEventSource | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  close = vi.fn();
  constructor(readonly url: string) {
    MockEventSource.latest = this;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.status = 'anonymous';
  mocks.auth.viewer = null;
  mocks.reactToPost.mockResolvedValue(summary);
});

describe('usePostList', () => {
  it('loads the first page and reports more while the total is ahead', async () => {
    const fetchPage = vi.fn().mockResolvedValue({ items: [post('p1')], total: 2 });
    const view = await render(<Probe fetchPage={fetchPage} />);
    await flush();

    expect(fetchPage).toHaveBeenCalledWith(0, 20);
    expect(stateOf(view.container)).toMatchObject({ ids: ['p1'], total: 2, hasMore: true });
    await view.unmount();
  });

  it('appends the next page without repeating a post the first page already showed', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ items: [post('p1')], total: 2 })
      .mockResolvedValueOnce({ items: [post('p1'), post('p2')], total: 2 })
      .mockResolvedValueOnce({ items: [post('p1'), post('p2')], total: 2 });
    const view = await render(<Probe fetchPage={fetchPage} />);
    await flush();

    await click(view.container.querySelector('[data-testid="more"]')!);
    await flush();

    expect(stateOf(view.container)).toMatchObject({ ids: ['p1', 'p2'], hasMore: false });
    await view.unmount();
  });

  it('shows the failure message the server gave', async () => {
    const fetchPage = vi.fn().mockRejectedValue(new Error('The feed is down.'));
    const view = await render(<Probe fetchPage={fetchPage} />);
    await flush();

    expect(stateOf(view.container).error).toBe('The feed is down.');
    await view.unmount();
  });

  it('shows the generic failure when the failure is not an Error', async () => {
    const fetchPage = vi.fn().mockRejectedValue('boom');
    const view = await render(<Probe fetchPage={fetchPage} />);
    await flush();

    expect(stateOf(view.container).error).toContain('Could not load');
    await view.unmount();
  });

  it('asks for nothing while the viewer is still loading', async () => {
    mocks.auth.status = 'loading';
    const fetchPage = vi.fn().mockResolvedValue({ items: [post('p1')], total: 1 });
    const view = await render(<Probe fetchPage={fetchPage} />);
    await flush();

    expect(fetchPage).not.toHaveBeenCalled();
    expect(stateOf(view.container).ids).toBeNull();

    await click(view.container.querySelector('[data-testid="auth-ready"]')!);
    await flush();

    expect(fetchPage).toHaveBeenCalled();
    expect(stateOf(view.container).ids).toEqual(['p1']);
    await view.unmount();
  });

  it('asks again, from the first page, when the feed key changes', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ items: [post('p1')], total: 1 })
      .mockResolvedValue({ items: [post('p9')], total: 1 });
    const view = await render(<Probe fetchPage={fetchPage} />);
    await flush();
    expect(stateOf(view.container).ids).toEqual(['p1']);

    await click(view.container.querySelector('[data-testid="other-key"]')!);
    await flush();

    expect(stateOf(view.container)).toMatchObject({ ids: ['p9'], total: 1 });
    await view.unmount();
  });

  it('ignores a page that arrives after its feed was replaced', async () => {
    let resolveSlow!: (value: { items: NewsPostSummary[]; total: number }) => void;
    const slow = new Promise<{ items: NewsPostSummary[]; total: number }>((resolve) => {
      resolveSlow = resolve;
    });
    const fetchPage = vi
      .fn()
      .mockReturnValueOnce(slow)
      .mockResolvedValue({ items: [post('p9')], total: 1 });
    const view = await render(<Probe fetchPage={fetchPage} />);
    await flush();

    await click(view.container.querySelector('[data-testid="other-key"]')!);
    await flush();
    expect(stateOf(view.container).ids).toEqual(['p9']);

    resolveSlow({ items: [post('p1')], total: 1 });
    await flush();

    expect(stateOf(view.container).ids).toEqual(['p9']);
    await view.unmount();
  });

  it('applies a reaction summary to its own post only', async () => {
    const fetchPage = vi.fn().mockResolvedValue({ items: [post('p1'), post('p2')], total: 2 });
    const view = await render(<Probe fetchPage={fetchPage} />);
    await flush();

    await click(view.container.querySelector('[data-testid="apply"]')!);
    await flush();

    expect(stateOf(view.container).mine).toEqual(['like', null]);
    await view.unmount();
  });

  it('tolerates a reaction landing before the first page', async () => {
    let resolvePage!: (value: { items: NewsPostSummary[]; total: number }) => void;
    const pending = new Promise<{ items: NewsPostSummary[]; total: number }>((resolve) => {
      resolvePage = resolve;
    });
    const fetchPage = vi.fn().mockReturnValue(pending);
    const view = await render(<Probe fetchPage={fetchPage} />);
    await flush();
    expect(stateOf(view.container).ids).toBeNull();

    await click(view.container.querySelector('[data-testid="apply-early"]')!);
    await flush();
    expect(stateOf(view.container).ids).toBeNull();

    resolvePage({ items: [post('p1')], total: 1 });
    await flush();
    expect(stateOf(view.container).ids).toEqual(['p1']);
    await view.unmount();
  });

  it('swallows a failure that arrives after the feed went away', async () => {
    let rejectPage!: (reason: unknown) => void;
    const pending = new Promise<{ items: NewsPostSummary[]; total: number }>((_resolve, reject) => {
      rejectPage = reject;
    });
    const fetchPage = vi.fn().mockReturnValue(pending);
    const view = await render(<Probe fetchPage={fetchPage} />);
    await flush();

    await view.unmount();
    rejectPage(new Error('Too late.'));
    await flush();
  });

  it('reacts through the server when signed in, and stays quiet when anonymous', async () => {
    const fetchPage = vi.fn().mockResolvedValue({ items: [post('p1')], total: 1 });
    const view = await render(<Probe fetchPage={fetchPage} />);
    await flush();

    await click(view.container.querySelector('[data-testid="react"]')!);
    await flush();
    expect(mocks.reactToPost).not.toHaveBeenCalled();

    mocks.auth.viewer = { userId: 'user-1' };
    await click(view.container.querySelector('[data-testid="auth-ready"]')!);
    await flush();
    await click(view.container.querySelector('[data-testid="react"]')!);
    await flush();

    expect(mocks.reactToPost).toHaveBeenCalledWith('p1', 'like');
    expect(stateOf(view.container).mine).toEqual(['like']);
    await view.unmount();
  });

  it('patches a post’s counts from the live stream, keeping the viewer’s own reaction', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    try {
      const mine = {
        ...post('p1'),
        reactions: {
          counts: { like: 0, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 },
          total: 0,
          mine: 'wow' as const,
        },
      };
      const fetchPage = vi.fn().mockResolvedValue({ items: [mine], total: 1 });
      const view = await render(<Probe fetchPage={fetchPage} />);
      await flush();
      expect(MockEventSource.latest?.url).toBe('/api/public/news-events');

      // A heartbeat and a malformed frame change nothing.
      MockEventSource.latest?.onmessage?.({ data: ': beat' });
      MockEventSource.latest?.onmessage?.({ data: 'not json' });
      await flush();
      expect(stateOf(view.container).counts).toEqual([
        { like: 0, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 },
      ]);

      MockEventSource.latest?.onmessage?.({
        data: JSON.stringify({
          type: 'news.reaction-changed',
          postId: 'p1',
          counts: { like: 4, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 },
          total: 4,
        }),
      });
      await flush();

      const state = stateOf(view.container);
      expect(state.counts?.[0].like).toBe(4);
      expect(state.mine).toEqual(['wow']);
      expect(fetchPage).toHaveBeenCalledTimes(1);

      await view.unmount();
      expect(MockEventSource.latest?.close).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('says nothing when unmounted while a page is in flight', async () => {
    let resolveSlow!: (value: { items: NewsPostSummary[]; total: number }) => void;
    const slow = new Promise<{ items: NewsPostSummary[]; total: number }>((resolve) => {
      resolveSlow = resolve;
    });
    const fetchPage = vi.fn().mockReturnValue(slow);
    const view = await render(<Probe fetchPage={fetchPage} />);
    await flush();

    await view.unmount();
    resolveSlow({ items: [post('p1')], total: 1 });
    await flush();
  });
});
