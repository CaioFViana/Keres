import type { ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import {
  assembleProbeSources,
  probeKindCounts,
  type ProbeKindCountsDeps,
} from '@/src/hooks/notifications/probeKindCounts';
import { favoriteOriginKey, type OriginFavorites } from '@/src/state/ui/timelineFavoritesStore';
import { defaultServerUrl } from '@/src/utils/auth/defaultServer';

const mockToken = jest.fn<string | null, []>();
jest.mock('@/src/services/api/apiClient', () => ({
  getServerAccessToken: () => mockToken(),
}));

const serverSource = (id: string, url: string): ShowcaseSource =>
  ({ kind: 'server', server: { id, url } }) as ShowcaseSource;
const guestSource = (origin: string): ShowcaseSource => ({ kind: 'guest', origin });

const item = (publishedAt: string) => ({ publishedAt, id: `post-${publishedAt}` });
const pageOf = (...items: ReturnType<typeof item>[]) => ({ items, total: items.length });

function depsWith(
  sources: ShowcaseSource[],
  over: Record<string, unknown> = {},
): ProbeKindCountsDeps {
  // The fakes answer with the two fields the probe reads; the full wire shapes are cast away.
  return {
    listSources: async () => sources,
    getConfig: jest.fn(async () => ({ newsPosts: true, newsTimelineLoginRequired: false })),
    listNews: jest.fn(async () => pageOf(item('2026-02-01T00:00:00Z'))),
    listTimeline: jest.fn(async () => pageOf(item('2026-02-01T00:00:00Z'))),
    signedIn: () => false,
    ...over,
  } as unknown as ProbeKindCountsDeps;
}

const nameOf = (source: ShowcaseSource) =>
  source.kind === 'server' ? `srv:${source.server.id}` : source.origin;

beforeEach(() => {
  jest.clearAllMocks();
  mockToken.mockReturnValue(null);
});

describe('assembleProbeSources', () => {
  it('keeps registered servers, adds unknown guests, and leads with the default server', () => {
    const sources = assembleProbeSources(
      [{ id: 'srv1', url: 'https://a.example' } as never],
      [
        { url: 'https://a.example/' },
        { url: 'https://other.example' },
        { url: defaultServerUrl() },
      ],
    );

    expect(sources).toEqual([
      { kind: 'guest', origin: defaultServerUrl() },
      { kind: 'server', server: { id: 'srv1', url: 'https://a.example' } },
      { kind: 'guest', origin: 'https://other.example' },
    ]);
  });

  it('does not add the default server twice when it is already registered', () => {
    const sources = assembleProbeSources([{ id: 'srv1', url: defaultServerUrl() } as never], []);

    expect(sources).toEqual([{ kind: 'server', server: { id: 'srv1', url: defaultServerUrl() } }]);
  });
});

describe('probeKindCounts for news', () => {
  it('counts only what is fresher than the threshold, per answering source', async () => {
    const srv = serverSource('srv1', 'https://a.example');
    const guest = guestSource('https://guest.example');
    const deps = depsWith([srv, guest], {
      getConfig: jest.fn(async (source: ShowcaseSource) => {
        if (source.kind === 'guest') throw new Error('down');
        return { newsPosts: true, newsTimelineLoginRequired: false };
      }),
      listNews: jest.fn(async () =>
        pageOf(item('2026-02-01T00:00:00Z'), item('2026-01-01T00:00:00Z')),
      ),
    });

    const result = await probeKindCounts(deps, 'news', '2026-01-15T00:00:00Z', true, nameOf);

    expect(result.lines).toEqual([{ category: 'news', serverId: 'server:srv1', count: 1 }]);
    expect(result.newestAt).toBe('2026-02-01T00:00:00Z');
    expect(result.names.get('server:srv1')).toBe('srv:srv1');
    expect(result.names.has('guest:https://guest.example')).toBe(false);
  });

  it('baselines without lines: only the newest time and the names come back', async () => {
    const deps = depsWith([guestSource('https://guest.example')]);

    const result = await probeKindCounts(deps, 'news', null, false, nameOf);

    expect(result.lines).toEqual([]);
    expect(result.newestAt).toBe('2026-02-01T00:00:00Z');
    expect(result.names.get('guest:https://guest.example')).toBe('https://guest.example');
  });

  it('skips a source whose server has no news, or whose config does not load', async () => {
    const listNews = jest.fn(async () => pageOf(item('2026-02-01T00:00:00Z')));
    const deps = depsWith(
      [serverSource('srv1', 'https://a.example'), guestSource('https://g.example')],
      {
        getConfig: jest.fn(async (source: ShowcaseSource) =>
          source.kind === 'server' ? null : { newsPosts: false, newsTimelineLoginRequired: false },
        ),
        listNews,
      },
    );

    const result = await probeKindCounts(deps, 'news', null, true, nameOf);

    expect(result.lines).toEqual([]);
    expect(result.names.size).toBe(0);
    expect(listNews).not.toHaveBeenCalled();
  });

  it('obeys the login gate: a locked source is probed only when signed in', async () => {
    const srv = serverSource('srv1', 'https://a.example');
    const locked = { newsPosts: true, newsTimelineLoginRequired: true };
    const listNews = jest.fn(async () => pageOf(item('2026-02-01T00:00:00Z')));

    const signedOut = depsWith([srv], {
      getConfig: jest.fn(async () => locked),
      listNews,
      signedIn: () => false,
    });
    expect((await probeKindCounts(signedOut, 'news', null, true, nameOf)).lines).toEqual([]);
    expect(listNews).not.toHaveBeenCalled();

    const signedIn = depsWith([srv], {
      getConfig: jest.fn(async () => locked),
      listNews,
      signedIn: () => true,
    });
    expect((await probeKindCounts(signedIn, 'news', null, true, nameOf)).lines).toEqual([
      { category: 'news', serverId: 'server:srv1', count: 1 },
    ]);
  });
});

describe('probeKindCounts for timeline', () => {
  it('skips a guest with no favourites: an empty query would read as unfiltered', async () => {
    const listTimeline = jest.fn(async () => pageOf(item('2026-02-01T00:00:00Z')));
    const deps = depsWith([guestSource('https://guest.example')], { listTimeline });

    const result = await probeKindCounts(deps, 'timeline', null, true, nameOf);

    expect(result.lines).toEqual([]);
    expect(listTimeline).not.toHaveBeenCalled();
  });

  it('asks after a guest’s favourited authors', async () => {
    const guest = guestSource('https://guest.example');
    const favorites: Record<string, OriginFavorites> = {
      [favoriteOriginKey('https://guest.example')]: {
        authors: [{ username: 'Ana', tag: 'ana1' }],
        stories: [],
        posts: [],
        pendingAuthorRemovals: [],
        pendingStoryRemovals: [],
        pendingPostRemovals: [],
      },
    };
    const listTimeline = jest.fn(async () => pageOf(item('2026-02-01T00:00:00Z')));
    const deps = depsWith([guest], { listTimeline });

    const result = await probeKindCounts(deps, 'timeline', null, true, nameOf, favorites);

    expect(listTimeline).toHaveBeenCalledWith(
      guest,
      // A guest query spells the favourites out as lists; the signed-in server-side
      // `favoritesOnly` flag is not part of it.
      expect.objectContaining({ authors: ['ana'], stories: [], posts: [], limit: 50, offset: 0 }),
    );
    expect(result.lines).toEqual([
      { category: 'timeline', serverId: 'guest:https://guest.example', count: 1 },
    ]);
  });

  it('probes a signed-in server even with an empty favourites query', async () => {
    mockToken.mockReturnValue('token-1');
    const srv = serverSource('srv1', 'https://a.example');
    const listTimeline = jest.fn(async () => pageOf(item('2026-02-03T00:00:00Z')));
    const deps = depsWith([srv], { listTimeline, signedIn: () => true });

    const result = await probeKindCounts(deps, 'timeline', null, true, nameOf);

    expect(listTimeline).toHaveBeenCalledTimes(1);
    expect(result.lines).toEqual([{ category: 'timeline', serverId: 'server:srv1', count: 1 }]);
  });
});
