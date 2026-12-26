import type { NewsPostSummary } from '@keres/shared';
import type { ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import {
  buildTimelinePickOptions,
  feedQueryForSource,
  type TimelineFilterState,
} from '@/src/screens/showcase/timelineFeedFilter';
import type { AggregatedNewsItem } from '@/src/screens/showcase/useAggregatedNews';
import type { OriginFavorites } from '@/src/state/ui/timelineFavoritesStore';

jest.mock('@/src/services/api/apiClient', () => ({
  getServerAccessToken: jest.fn(),
}));

const { getServerAccessToken } = jest.requireMock('@/src/services/api/apiClient') as {
  getServerAccessToken: jest.Mock;
};

const serverSource = {
  kind: 'server',
  server: { id: 'srv-1', url: 'https://a.example' },
} as unknown as ShowcaseSource;
const guestSource: ShowcaseSource = { kind: 'guest', origin: 'https://guest.example' };

const favoritesByOrigin: Record<string, OriginFavorites> = {
  'https://a.example': {
    authors: [{ username: 'Ana', tag: 'ana1' }],
    stories: [{ storyId: 'story-1', title: 'One' }],
    posts: [{ postId: 'post-9', title: 'Nine' }],
    pendingAuthorRemovals: [],
    pendingStoryRemovals: [],
    pendingPostRemovals: [],
  },
  'https://guest.example': {
    authors: [{ username: 'gia', tag: 'gia1' }],
    stories: [],
    posts: [],
    pendingAuthorRemovals: [],
    pendingStoryRemovals: [],
    pendingPostRemovals: [],
  },
};

const filter = (over: Partial<TimelineFilterState> = {}): TimelineFilterState => ({
  onlyFavorites: false,
  pickedAuthors: [],
  pickedStories: [],
  ...over,
});

beforeEach(() => {
  getServerAccessToken.mockReset();
  getServerAccessToken.mockReturnValue(null);
});

describe('feedQueryForSource', () => {
  it('asks a signed-in server for the account favorites and the picks of that server only', () => {
    getServerAccessToken.mockReturnValue('token');
    const query = feedQueryForSource(
      serverSource,
      filter({
        onlyFavorites: true,
        pickedAuthors: ['server:srv-1|ana', 'guest:https://guest.example|gia'],
        pickedStories: ['server:srv-1|story-9'],
      }),
      favoritesByOrigin,
    );
    expect(query).toEqual({
      authors: ['ana'],
      stories: ['story-9'],
      favoritesOnly: true,
    });
  });

  it('spells a guest server\u2019s device favorites out as named authors and stories', () => {
    const query = feedQueryForSource(
      guestSource,
      filter({ onlyFavorites: true, pickedAuthors: ['guest:https://guest.example|bob'] }),
      favoritesByOrigin,
    );
    expect(query).toEqual({
      authors: ['bob', 'gia'],
      stories: [],
      posts: [],
      favoritesOnly: false,
    });
  });

  it('treats a registered server without a session as a guest, and an unfiltered read as empty', () => {
    expect(feedQueryForSource(serverSource, filter(), favoritesByOrigin)).toEqual({
      authors: [],
      stories: [],
      posts: [],
      favoritesOnly: false,
    });
    expect(
      feedQueryForSource(serverSource, filter({ onlyFavorites: true }), favoritesByOrigin),
    ).toEqual({ authors: ['ana'], stories: ['story-1'], posts: ['post-9'], favoritesOnly: false });
  });
});

const post = (username: string, storyId: string | null): NewsPostSummary => ({
  id: `p-${username}-${storyId ?? 'none'}`,
  kind: 'user',
  title: 'T',
  excerpt: 'E',
  isNsfw: false,
  publishedAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  isEdited: false,
  author: { username, tag: `${username}1`, avatarColor: null, avatarIcon: null, isAdmin: false },
  cover: null,
  attachmentCount: 0,
  referencedStory: storyId ? { storyId, title: `Story ${storyId}`, linkable: true } : null,
  reactions: {
    counts: { like: 0, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 },
    total: 0,
    mine: null,
  },
});

describe('buildTimelinePickOptions', () => {
  it('offers loaded authors and stories, favourites first, plus favourited entries not loaded', () => {
    const items: AggregatedNewsItem[] = [
      { post: post('zoe', null), source: serverSource },
      { post: post('ana', 'story-2'), source: serverSource },
    ];
    const options = buildTimelinePickOptions(
      [serverSource, guestSource],
      items,
      favoritesByOrigin,
      (source) => (source.kind === 'server' ? 'Main' : String(source.origin)),
    );

    // Ana is favourited on this origin, so she - and guest Gia, never loaded - lead the list.
    expect(options.authors.map((option) => option.label)).toEqual([
      '@ana#ana1 · Main',
      '@gia#gia1 · https://guest.example',
      '@zoe#zoe1 · Main',
    ]);
    expect(options.authors[0]).toMatchObject({ value: 'server:srv-1|ana', favorited: true });
    expect(options.stories).toEqual([
      { value: 'server:srv-1|story-1', label: 'One · Main', favorited: true },
      { value: 'server:srv-1|story-2', label: 'Story story-2 · Main', favorited: false },
    ]);
  });
});
