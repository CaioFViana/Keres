import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsPostDetail, NewsPostSummary } from '@keres/shared';
import { ShowcaseApp } from '@/showcase/App';
import { click, flush, render } from '@test/helpers/react';

const mocks = vi.hoisted(() => ({
  fetchStories: vi.fn(),
  fetchFacets: vi.fn(async () => ({ genres: [], languages: [], mediums: [], types: [] })),
  fetchStory: vi.fn(),
  unlockStory: vi.fn(),
  fetchDownloadUrl: vi.fn(),
  fetchManuscriptDownloadUrl: vi.fn(),
  fetchConfig: vi.fn(),
  fetchPacks: vi.fn(),
  fetchPack: vi.fn(),
  fetchNews: vi.fn(),
  fetchTimeline: vi.fn(),
  fetchTimelineFavorites: vi.fn(),
  setTimelineFavoriteAuthor: vi.fn(),
  setTimelineFavoriteStory: vi.fn(),
  setTimelineFavoritePost: vi.fn(),
  fetchAuthors: vi.fn(),
  fetchAuthorPosts: vi.fn(),
  fetchPostDetail: vi.fn(),
  reactToPost: vi.fn(),
  fetchPostMediaObjectUrl: vi.fn(),
  postMediaUrl: vi.fn(
    (postId: string, hash: string) =>
      `/api/public/news-posts/${encodeURIComponent(postId)}/media/${encodeURIComponent(hash)}`,
  ),
  viewer: null as null | {
    userId: string;
    username: string;
    tag: string;
    isAdultVerified: boolean;
    showNsfw: boolean;
  },
}));

vi.mock('@/showcase/api/showcaseApi', () => ({
  fetchStories: mocks.fetchStories,
  fetchFacets: mocks.fetchFacets,
  fetchStory: mocks.fetchStory,
  unlockStory: mocks.unlockStory,
  fetchDownloadUrl: mocks.fetchDownloadUrl,
  fetchManuscriptDownloadUrl: mocks.fetchManuscriptDownloadUrl,
  fetchConfig: mocks.fetchConfig,
  fetchPacks: mocks.fetchPacks,
  fetchPack: mocks.fetchPack,
  fetchNews: mocks.fetchNews,
  fetchTimeline: mocks.fetchTimeline,
  fetchTimelineFavorites: mocks.fetchTimelineFavorites,
  setTimelineFavoriteAuthor: mocks.setTimelineFavoriteAuthor,
  setTimelineFavoriteStory: mocks.setTimelineFavoriteStory,
  setTimelineFavoritePost: mocks.setTimelineFavoritePost,
  fetchAuthors: mocks.fetchAuthors,
  fetchAuthorPosts: mocks.fetchAuthorPosts,
  fetchPostDetail: mocks.fetchPostDetail,
  reactToPost: mocks.reactToPost,
  fetchPostMediaObjectUrl: mocks.fetchPostMediaObjectUrl,
  postMediaUrl: mocks.postMediaUrl,
}));

vi.mock('@/showcase/api/showcaseAuth', () => ({
  readSessionToken: () => (mocks.viewer ? 'token-1' : null),
  refreshSessionToken: async () => null,
  fetchViewer: async () => mocks.viewer,
  login: vi.fn(),
  logout: vi.fn(),
}));

const author = (username: string, isAdmin: boolean) => ({
  username,
  tag: '0042',
  avatarColor: null,
  avatarIcon: null,
  isAdmin,
});

const attachment = (hash: string, caption: string | null = null) => ({
  hash,
  mimeType: 'image/png',
  sizeBytes: 128,
  sortOrder: 0,
  caption,
});

const noReactions = {
  counts: { like: 0, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 },
  total: 0,
  mine: null,
};

const officialPost: NewsPostSummary = {
  id: 'news-1',
  kind: 'official',
  title: 'Server news',
  excerpt: 'What changed on this server.',
  isNsfw: false,
  publishedAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-01T10:00:00.000Z',
  isEdited: false,
  author: author('root', true),
  cover: attachment('h1'),
  attachmentCount: 1,
  referencedStory: null,
  reactions: { ...noReactions, counts: { ...noReactions.counts, like: 2 }, total: 2 },
};

const userPost: NewsPostSummary = {
  id: 'post-1',
  kind: 'user',
  title: 'Teaser of my story',
  excerpt: 'A work in progress.',
  isNsfw: false,
  publishedAt: '2026-10-02T10:00:00.000Z',
  updatedAt: '2026-10-03T10:00:00.000Z',
  isEdited: true,
  author: author('ana', false),
  cover: null,
  attachmentCount: 0,
  referencedStory: { storyId: 'story 1', title: 'My story', linkable: true },
  reactions: {
    counts: { ...noReactions.counts, fire: 1 },
    total: 1,
    mine: 'fire',
  },
};

const officialDetail: NewsPostDetail = {
  ...officialPost,
  body: 'The whole announcement, as typed.',
  attachments: [attachment('h1', 'The new banner'), attachment('h2')],
};

const nsfwDetail: NewsPostDetail = {
  ...userPost,
  id: 'post-9',
  title: 'Adults only teaser',
  isNsfw: true,
  referencedStory: { storyId: 'story-9', title: 'Hidden story', linkable: false },
  body: 'After dark.',
  attachments: [attachment('hx', 'Cover art')],
  cover: attachment('hx', 'Cover art'),
};

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ShowcaseApp />
    </MemoryRouter>,
  );
}

const adultViewer = {
  userId: 'user-1',
  username: 'ana',
  tag: '0042',
  isAdultVerified: true,
  showNsfw: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.viewer = null;
  mocks.fetchConfig.mockResolvedValue({ showcaseEnabled: true, serverVersion: '1.8.0' });
  mocks.fetchStories.mockResolvedValue({ stories: [], etag: null });
  mocks.fetchPacks.mockResolvedValue([]);
  mocks.fetchNews.mockResolvedValue({ items: [officialPost], total: 1 });
  mocks.fetchTimeline.mockResolvedValue({ items: [userPost], total: 1 });
  mocks.fetchTimelineFavorites.mockResolvedValue({ authors: [], stories: [], posts: [] });
  mocks.setTimelineFavoriteAuthor.mockResolvedValue({ favorited: true });
  mocks.setTimelineFavoriteStory.mockResolvedValue({ favorited: true });
  mocks.setTimelineFavoritePost.mockResolvedValue({ favorited: true });
  mocks.fetchAuthors.mockResolvedValue({
    authors: [
      {
        owner: { username: 'ana', tag: '0042', avatarColor: null, avatarIcon: null },
        storyCount: 1,
        updatedAt: '2026-10-02T10:00:00.000Z',
      },
    ],
    total: 1,
  });
  mocks.fetchAuthorPosts.mockResolvedValue({ items: [userPost], total: 1 });
  mocks.fetchPostDetail.mockResolvedValue(officialDetail);
  mocks.fetchPostMediaObjectUrl.mockResolvedValue('blob:media');
  mocks.reactToPost.mockResolvedValue({
    counts: { ...noReactions.counts, like: 1 },
    total: 1,
    mine: 'like',
  });
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('showcase News feed', () => {
  it('shows an official post with its badge, cover and read-only reactions to a visitor', async () => {
    const view = await renderAt('/news');
    await flush();

    expect(view.container.textContent).toContain('Server news');
    expect(view.container.textContent).toContain('Admin');
    expect(view.container.querySelector('.post-card-cover img')?.getAttribute('src')).toBe(
      '/api/public/news-posts/news-1/media/h1',
    );
    expect(view.container.querySelectorAll('.reaction-chip')).toHaveLength(1);
    expect(view.container.querySelector('.reaction-hint')?.textContent).toContain(
      'Sign in to react',
    );
    expect(view.container.textContent).toContain('turn on adults-only content');
    await view.unmount();
  });

  it('says so plainly when nothing has been announced', async () => {
    mocks.fetchNews.mockResolvedValue({ items: [], total: 0 });
    const view = await renderAt('/news');
    await flush();

    expect(view.container.textContent).toContain('Nothing has been announced here yet.');
    await view.unmount();
  });

  it('shows the server failure instead of an empty feed', async () => {
    mocks.fetchNews.mockRejectedValue(new Error('Feed unavailable.'));
    const view = await renderAt('/news');
    await flush();

    expect(view.container.querySelector('.error-text')?.textContent).toBe('Feed unavailable.');
    await view.unmount();
  });

  it('appends the next page when the reader asks for more', async () => {
    const second: NewsPostSummary = { ...officialPost, id: 'news-2', title: 'Older news' };
    mocks.fetchNews
      .mockResolvedValueOnce({ items: [officialPost], total: 2 })
      .mockResolvedValue({ items: [officialPost, second], total: 2 });
    const view = await renderAt('/news');
    await flush();

    const more = Array.from(view.container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Show more posts'),
    );
    expect(more).toBeDefined();
    await click(more!);
    await flush();

    expect(view.container.textContent).toContain('Older news');
    expect(mocks.fetchNews).toHaveBeenCalledWith(0, 20);
    expect(mocks.fetchNews).toHaveBeenCalledWith(20, 20);
    await view.unmount();
  });
});

describe('showcase Timeline feed', () => {
  it('shows a user post with its story link, edited badge and live reactions', async () => {
    mocks.viewer = adultViewer;
    const view = await renderAt('/timeline');
    await flush();

    expect(view.container.textContent).toContain('Teaser of my story');
    expect(view.container.textContent).toContain('Edited');
    const storyLink = Array.from(view.container.querySelectorAll('a')).find((link) =>
      link.textContent?.includes('My story'),
    );
    expect(storyLink?.getAttribute('href')).toBe('/story/story%201');

    const like = Array.from(view.container.querySelectorAll('button')).find(
      (button) => button.getAttribute('aria-label') === 'Like',
    );
    expect(like?.getAttribute('aria-pressed')).toBe('false');
    await click(like!);
    await flush();

    expect(mocks.reactToPost).toHaveBeenCalledWith('post-1', 'like');
    expect(like?.getAttribute('aria-pressed')).toBe('true');

    const fire = Array.from(view.container.querySelectorAll('button')).find(
      (button) => button.getAttribute('aria-label') === 'Fire',
    );
    expect(fire?.getAttribute('aria-pressed')).toBe('false');
    await view.unmount();
  });

  it('names a story it cannot link to without making it a link', async () => {
    mocks.fetchTimeline.mockResolvedValue({
      items: [
        {
          ...userPost,
          referencedStory: { storyId: 'story-9', title: 'Hidden story', linkable: false },
        },
      ],
      total: 1,
    });
    const view = await renderAt('/timeline');
    await flush();

    expect(view.container.textContent).toContain('Hidden story');
    const link = Array.from(view.container.querySelectorAll('a')).find(
      (candidate) => candidate.getAttribute('href') === '/story/story-9',
    );
    expect(link).toBeUndefined();
    await view.unmount();
  });

  it('shows the server failure instead of an empty timeline', async () => {
    mocks.fetchTimeline.mockRejectedValue(new Error('Timeline unavailable.'));
    const view = await renderAt('/timeline');
    await flush();

    expect(view.container.querySelector('.error-text')?.textContent).toBe('Timeline unavailable.');
    await view.unmount();
  });

  it('appends the next page of the timeline when asked', async () => {
    const older: NewsPostSummary = { ...userPost, id: 'post-0', title: 'An older post' };
    mocks.fetchTimeline
      .mockResolvedValueOnce({ items: [userPost], total: 2 })
      .mockResolvedValue({ items: [userPost, older], total: 2 });
    const view = await renderAt('/timeline');
    await flush();

    const more = Array.from(view.container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Show more posts'),
    );
    expect(more).toBeDefined();
    await click(more!);
    await flush();

    expect(view.container.textContent).toContain('An older post');
    expect(mocks.fetchTimeline).toHaveBeenCalledWith(20, 20, {
      authors: [],
      stories: [],
      posts: [],
      favoritesOnly: false,
    });
    await view.unmount();
  });

  it('badges an adults-only post on its card', async () => {
    mocks.fetchTimeline.mockResolvedValue({
      items: [{ ...userPost, isNsfw: true }],
      total: 1,
    });
    const view = await renderAt('/timeline');
    await flush();

    expect(view.container.querySelector('.badge-adult')?.textContent).toBe('+18');
    await view.unmount();
  });

  it('says so plainly when nobody has posted', async () => {
    mocks.fetchTimeline.mockResolvedValue({ items: [], total: 0 });
    const view = await renderAt('/timeline');
    await flush();

    expect(view.container.textContent).toContain('Nobody has posted here yet.');
    await view.unmount();
  });

  it('offers no favorite stars and no favorites switch to an anonymous visitor', async () => {
    const view = await renderAt('/timeline');
    await flush();

    expect(view.container.querySelectorAll('.favorite-star')).toHaveLength(0);
    expect(view.container.querySelector('[data-testid="timeline-favorites-only"]')).toBeNull();
    expect(mocks.fetchTimelineFavorites).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('stars the author and the marked story for a signed-in viewer, absolutely', async () => {
    mocks.viewer = adultViewer;
    const view = await renderAt('/timeline');
    await flush();

    const stars = Array.from(view.container.querySelectorAll('button.favorite-star'));
    expect(stars).toHaveLength(3);
    const authorStar = stars.find((star) => star.getAttribute('aria-label')?.includes('@ana'));
    const storyStar = stars.find((star) => star.getAttribute('aria-label')?.includes('My story'));
    const postStar = stars.find((star) =>
      star.getAttribute('aria-label')?.startsWith('Favorite post'),
    );
    expect(authorStar?.getAttribute('aria-pressed')).toBe('false');
    expect(storyStar?.getAttribute('aria-pressed')).toBe('false');
    expect(postStar?.getAttribute('aria-pressed')).toBe('false');

    await click(authorStar!);
    await flush();
    expect(mocks.setTimelineFavoriteAuthor).toHaveBeenCalledWith('ana', true);
    expect(authorStar!.getAttribute('aria-pressed')).toBe('true');

    await click(authorStar!);
    await flush();
    expect(mocks.setTimelineFavoriteAuthor).toHaveBeenCalledWith('ana', false);

    await click(storyStar!);
    await flush();
    expect(mocks.setTimelineFavoriteStory).toHaveBeenCalledWith('story 1', true);

    await click(postStar!);
    await flush();
    expect(mocks.setTimelineFavoritePost).toHaveBeenCalledWith('post-1', true);
    expect(postStar!.getAttribute('aria-pressed')).toBe('true');
    await view.unmount();
  });

  it('puts a failed favorite write back the way it was', async () => {
    mocks.viewer = adultViewer;
    mocks.setTimelineFavoriteAuthor.mockRejectedValue(new Error('down'));
    const view = await renderAt('/timeline');
    await flush();

    const star = Array.from(view.container.querySelectorAll('button.favorite-star')).find((node) =>
      node.getAttribute('aria-label')?.includes('@ana'),
    );
    await click(star!);
    await flush();
    expect(star!.getAttribute('aria-pressed')).toBe('false');
    await view.unmount();
  });

  it('filters by favorites only and by a picked favorite author', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchTimelineFavorites.mockResolvedValue({
      authors: [{ username: 'ana', tag: '0042' }],
      stories: [{ storyId: 'story 1', title: 'My story' }],
      posts: [{ postId: 'post-1', title: 'Teaser of my story' }],
    });
    const view = await renderAt('/timeline');
    await flush();

    const toggle = view.container.querySelector<HTMLInputElement>(
      '[data-testid="timeline-favorites-only"]',
    );
    expect(toggle).not.toBeNull();
    await click(toggle!);
    await flush();
    expect(mocks.fetchTimeline).toHaveBeenCalledWith(
      0,
      20,
      expect.objectContaining({ favoritesOnly: true }),
    );

    const quickPick = Array.from(view.container.querySelectorAll('button.filter-chip')).find(
      (button) => button.textContent?.includes('@ana'),
    );
    expect(quickPick).toBeDefined();
    await click(quickPick!);
    await flush();
    expect(mocks.fetchTimeline).toHaveBeenCalledWith(
      0,
      20,
      expect.objectContaining({ authors: ['ana'], favoritesOnly: true }),
    );

    const postPick = Array.from(view.container.querySelectorAll('button.filter-chip')).find(
      (button) => button.textContent?.includes('Teaser of my story'),
    );
    expect(postPick).toBeDefined();
    await click(postPick!);
    await flush();
    expect(mocks.fetchTimeline).toHaveBeenCalledWith(
      0,
      20,
      expect.objectContaining({ posts: ['post-1'] }),
    );
    await view.unmount();
  });
});

describe('showcase post detail', () => {
  it('opens an official post with its body, dated edits, gallery and way back', async () => {
    const view = await renderAt('/news/news-1');
    await flush();

    expect(view.container.textContent).toContain('The whole announcement, as typed.');
    expect(view.container.textContent).toContain('Admin');
    expect(view.container.querySelector('figcaption')?.textContent).toBe('The new banner');
    const back = Array.from(view.container.querySelectorAll('a')).find((link) =>
      link.textContent?.includes('All news'),
    );
    expect(back?.getAttribute('href')).toBe('/news');
    expect(mocks.fetchPostDetail).toHaveBeenCalledWith('official', 'news-1');
    await view.unmount();
  });

  it('draws an adults-only image through the session and revokes it when leaving', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchPostDetail.mockResolvedValue(nsfwDetail);
    const view = await renderAt('/timeline/post-9');
    await flush();

    expect(mocks.fetchPostMediaObjectUrl).toHaveBeenCalledWith('post-9', 'hx');
    expect(view.container.querySelector('.post-gallery img')?.getAttribute('src')).toBe(
      'blob:media',
    );
    expect(view.container.textContent).toContain('Hidden story');
    expect(view.container.textContent).toContain('+18');

    await view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:media');
  });

  it('leaves an adults-only image undrawn when the server will not hand it over', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchPostDetail.mockResolvedValue(nsfwDetail);
    mocks.fetchPostMediaObjectUrl.mockResolvedValue(null);
    const view = await renderAt('/timeline/post-9');
    await flush();

    expect(view.container.querySelector('.post-gallery img')).toBeNull();
    await view.unmount();
  });

  it('revokes an adults-only image that arrives after the page went away', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchPostDetail.mockResolvedValue(nsfwDetail);
    let resolveMedia!: (url: string | null) => void;
    mocks.fetchPostMediaObjectUrl.mockReturnValue(
      new Promise<string | null>((resolve) => {
        resolveMedia = resolve;
      }),
    );
    const view = await renderAt('/timeline/post-9');
    await flush();
    await flush();

    await view.unmount();
    resolveMedia('blob:late');
    await flush();

    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:late');
  });

  it('says a missing post is not here and offers the way back', async () => {
    mocks.fetchPostDetail.mockRejectedValue(new Error('Not found.'));
    const view = await renderAt('/timeline/nope');
    await flush();

    expect(view.container.textContent).toContain('This post is not here');
    const back = Array.from(view.container.querySelectorAll('a')).find((link) =>
      link.textContent?.includes('Timeline'),
    );
    expect(back?.getAttribute('href')).toBe('/timeline');
    await view.unmount();
  });

  it('marks a new reaction on the open post', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchPostDetail.mockResolvedValue({ ...userPost, body: 'Teaser body.', attachments: [] });
    const view = await renderAt('/timeline/post-1');
    await flush();
    expect(view.container.textContent).toContain('Teaser body.');

    const like = Array.from(view.container.querySelectorAll('button')).find(
      (button) => button.getAttribute('aria-label') === 'Like',
    );
    await click(like!);
    await flush();

    expect(mocks.reactToPost).toHaveBeenCalledWith('post-1', 'like');
    expect(like?.getAttribute('aria-pressed')).toBe('true');
    await view.unmount();
  });
});
