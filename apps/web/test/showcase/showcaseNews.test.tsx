import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsPostDetail, NewsPostSummary } from '@keres/shared';
import { ShowcaseApp } from '@/showcase/App';
import { changeInput, click, flush, render } from '@test/helpers/react';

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

/** The live reaction stream the detail page subscribes to: the test drives its frames by hand. */
class MockEventSource {
  static latest: MockEventSource | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  close = vi.fn();
  constructor(readonly url: string) {
    MockEventSource.latest = this;
  }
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
    // Like a story in the home listing, each post is a node the thread passes through.
    expect(
      view.container.querySelectorAll('.post-card .entry-title[data-thread-knot]'),
    ).toHaveLength(1);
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

describe('the posts login requirement', () => {
  const requiringConfig = {
    showcaseEnabled: true,
    serverVersion: '1.8.0',
    siteName: 'Keres',
    sitePalette: 'default',
    logoUrl: null,
    newsTimelineLoginRequired: true,
  };

  it('offers sign-in instead of the feed to an anonymous reader when the server requires it', async () => {
    mocks.fetchConfig.mockResolvedValue(requiringConfig);
    const view = await renderAt('/news');
    await flush();

    expect(view.container.textContent).toContain('for signed-in readers');
    expect(mocks.fetchNews).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('opens the sign-in dialog from the gate and closes it without leaving the gate', async () => {
    mocks.fetchConfig.mockResolvedValue(requiringConfig);
    const view = await renderAt('/news');
    await flush();

    const gate = view.container.querySelector('.post-detail-page')!;
    const signIn = Array.from(gate.querySelectorAll('button')).find(
      (button) => button.textContent === 'Sign in',
    )!;
    await click(signIn);
    expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();

    const cancel = Array.from(view.container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Cancel',
    )!;
    await click(cancel);
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    expect(view.container.textContent).toContain('for signed-in readers');
    await view.unmount();
  });

  it('serves the feed to a signed-in reader when the server requires sign-in', async () => {
    mocks.fetchConfig.mockResolvedValue(requiringConfig);
    mocks.viewer = adultViewer;
    const view = await renderAt('/timeline');
    await flush();

    expect(view.container.textContent).toContain('Teaser of my story');
    expect(mocks.fetchTimeline).toHaveBeenCalled();
    await view.unmount();
  });

  it('shows a post favourites total when the server sends one, and moves it with the star', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchTimeline.mockResolvedValue({
      items: [{ ...userPost, favoritesCount: 3 }],
      total: 1,
    });
    const view = await renderAt('/timeline');
    await flush();

    const count = view.container.querySelector('.favorite-count');
    expect(count?.textContent).toContain('3');

    const star = Array.from(view.container.querySelectorAll('button')).find((button) =>
      button.getAttribute('aria-label')?.includes('post'),
    );
    expect(star).toBeDefined();
    await click(star!);
    await flush();

    expect(view.container.querySelector('.favorite-count')?.textContent).toContain('4');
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
    // Like a story in the home listing, each post is a node the thread passes through.
    expect(
      view.container.querySelectorAll('.post-card .entry-title[data-thread-knot]'),
    ).toHaveLength(1);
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

  it('stars only the post itself on the card for a signed-in viewer, absolutely', async () => {
    mocks.viewer = adultViewer;
    const view = await renderAt('/timeline');
    await flush();

    // Each thing is favourited from its own page - the author from theirs, the marked story
    // from its page - so a card carries only the post it shows.
    const stars = Array.from(view.container.querySelectorAll('button.favorite-star'));
    expect(stars).toHaveLength(1);
    const postStar = stars[0]!;
    expect(postStar.getAttribute('aria-label')).toContain('Favorite post');
    expect(postStar.getAttribute('aria-pressed')).toBe('false');
    expect(mocks.setTimelineFavoriteAuthor).not.toHaveBeenCalled();
    expect(mocks.setTimelineFavoriteStory).not.toHaveBeenCalled();

    // The star sits right after the date, in one unbreakable unit, like the app.
    const dateStar = postStar.closest('.post-date-star');
    expect(dateStar).not.toBeNull();
    const dateEl = dateStar!.querySelector('.muted');
    expect(dateEl?.textContent?.trim()).toBeTruthy();
    expect(
      dateEl!.compareDocumentPosition(postStar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await click(postStar);
    await flush();
    expect(mocks.setTimelineFavoritePost).toHaveBeenCalledWith('post-1', true);
    expect(postStar.getAttribute('aria-pressed')).toBe('true');

    await click(postStar);
    await flush();
    expect(mocks.setTimelineFavoritePost).toHaveBeenLastCalledWith('post-1', false);
    await view.unmount();
  });

  it('puts a failed post favorite write back the way it was', async () => {
    mocks.viewer = adultViewer;
    mocks.setTimelineFavoritePost.mockRejectedValue(new Error('down'));
    const view = await renderAt('/timeline');
    await flush();

    const star = Array.from(view.container.querySelectorAll('button.favorite-star')).find((node) =>
      node.getAttribute('aria-label')?.startsWith('Favorite post'),
    );
    await click(star!);
    await flush();
    expect(star!.getAttribute('aria-pressed')).toBe('false');
    await view.unmount();
  });

  it('does not move the opened post favourites total when the write fails', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchPostDetail.mockResolvedValue({
      ...userPost,
      favoritesCount: 3,
      body: 'Teaser body.',
      attachments: [],
    });
    mocks.setTimelineFavoritePost.mockRejectedValue(new Error('expired session'));
    const view = await renderAt('/timeline/post-1');
    await flush();
    expect(view.container.querySelector('.favorite-count')?.textContent).toContain('3');

    const star = Array.from(view.container.querySelectorAll('button.favorite-star')).find((node) =>
      node.getAttribute('aria-label')?.startsWith('Favorite post'),
    );
    await click(star!);
    await flush();

    // The star rolls back and the total never moved: the server counted nothing.
    expect(star!.getAttribute('aria-pressed')).toBe('false');
    expect(view.container.querySelector('.favorite-count')?.textContent).toContain('3');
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
    await view.unmount();
  });

  it('unfavourites the post when its star is pressed again', async () => {
    mocks.viewer = adultViewer;
    const view = await renderAt('/timeline');
    await flush();

    const postStar = Array.from(view.container.querySelectorAll('button.favorite-star')).find(
      (star) => star.getAttribute('aria-label')?.startsWith('Favorite post'),
    );

    await click(postStar!);
    await flush();
    expect(postStar!.getAttribute('aria-pressed')).toBe('true');
    await click(postStar!);
    await flush();
    expect(mocks.setTimelineFavoritePost).toHaveBeenLastCalledWith('post-1', false);
    expect(postStar!.getAttribute('aria-pressed')).toBe('false');
    await view.unmount();
  });

  it('picks a favourite story, removes picked chips and clears every filter', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchTimelineFavorites.mockResolvedValue({
      authors: [{ username: 'ana', tag: '0042' }],
      stories: [{ storyId: 'story 1', title: 'My story' }],
      posts: [{ postId: 'post-1', title: 'Teaser of my story' }],
    });
    const view = await renderAt('/timeline');
    await flush();

    const quickPick = (text: string) =>
      Array.from(view.container.querySelectorAll('button.filter-chip')).find((button) =>
        button.textContent?.includes(text),
      );
    const removeChip = (label: string) =>
      Array.from(view.container.querySelectorAll('button.filter-chip-remove')).find(
        (button) => button.getAttribute('aria-label') === label,
      );
    const lastFilter = () =>
      mocks.fetchTimeline.mock.calls.at(-1)?.[2] as Record<string, unknown> | undefined;

    await click(quickPick('My story')!);
    await flush();
    expect(lastFilter()).toMatchObject({ stories: ['story 1'] });

    await click(quickPick('@ana')!);
    await flush();
    expect(lastFilter()).toMatchObject({ authors: ['ana'], stories: ['story 1'] });

    await click(removeChip('@ana#0042')!);
    await flush();
    expect(lastFilter()).toMatchObject({ authors: [] });

    await click(removeChip('My story')!);
    await flush();
    expect(lastFilter()).toMatchObject({ stories: [] });

    const toggle = view.container.querySelector<HTMLInputElement>(
      '[data-testid="timeline-favorites-only"]',
    )!;
    await click(toggle);
    await flush();
    expect(lastFilter()).toMatchObject({ favoritesOnly: true });

    await click(quickPick('@ana')!);
    await flush();
    await click(view.container.querySelector('[data-testid="timeline-clear-filters"]')!);
    await flush();
    expect(toggle.checked).toBe(false);
    expect(lastFilter()).toMatchObject({
      favoritesOnly: false,
      authors: [],
      stories: [],
    });
    expect(view.container.querySelectorAll('.filter-chips .filter-chip')).toHaveLength(0);
    await view.unmount();
  });

  it('suggests authors while searching and picks one into the filter', async () => {
    const view = await renderAt('/timeline');
    await flush();

    const input = view.container.querySelector<HTMLInputElement>('#timeline-author-search')!;
    await changeInput(input, 'an');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await flush();
    expect(mocks.fetchAuthors).toHaveBeenCalledWith('an', 8);

    const suggestion = Array.from(
      view.container.querySelectorAll('button.timeline-suggestion'),
    ).find((button) => button.textContent?.includes('@ana'));
    expect(suggestion).toBeDefined();
    await click(suggestion!);
    await flush();
    expect(mocks.fetchTimeline).toHaveBeenCalledWith(
      0,
      20,
      expect.objectContaining({ authors: ['ana'] }),
    );
    await view.unmount();
  });

  it('clears author suggestions when the search fails', async () => {
    mocks.fetchAuthors.mockRejectedValue(new Error('down'));
    const view = await renderAt('/timeline');
    await flush();

    const input = view.container.querySelector<HTMLInputElement>('#timeline-author-search')!;
    await changeInput(input, 'an');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await flush();

    expect(view.container.querySelectorAll('button.timeline-suggestion')).toHaveLength(0);
    await view.unmount();
  });

  it('suggests stories while searching and picks one into the filter', async () => {
    mocks.fetchStories.mockResolvedValue({
      stories: [{ storyId: 'story 1', snapshot: { title: 'My story' } }],
      etag: null,
    });
    const view = await renderAt('/timeline');
    await flush();

    const input = view.container.querySelector<HTMLInputElement>('#timeline-story-search')!;
    await changeInput(input, 'My');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await flush();
    expect(mocks.fetchStories).toHaveBeenCalledWith(null, expect.objectContaining({ q: 'My' }), 8);

    const suggestion = Array.from(
      view.container.querySelectorAll('button.timeline-suggestion'),
    ).find((button) => button.textContent?.includes('My story'));
    expect(suggestion).toBeDefined();
    await click(suggestion!);
    await flush();
    expect(mocks.fetchTimeline).toHaveBeenCalledWith(
      0,
      20,
      expect.objectContaining({ stories: ['story 1'] }),
    );
    await view.unmount();
  });

  it('clears story suggestions when the search fails', async () => {
    mocks.fetchStories.mockRejectedValue(new Error('down'));
    const view = await renderAt('/timeline');
    await flush();

    const input = view.container.querySelector<HTMLInputElement>('#timeline-story-search')!;
    await changeInput(input, 'My');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await flush();

    expect(view.container.querySelectorAll('button.timeline-suggestion')).toHaveLength(0);
    await view.unmount();
  });

  it('does not pick the same favourite twice', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchTimelineFavorites.mockResolvedValue({
      authors: [{ username: 'ana', tag: '0042' }],
      stories: [{ storyId: 'story 1', title: 'My story' }],
      posts: [{ postId: 'post-1', title: 'Teaser of my story' }],
    });
    const view = await renderAt('/timeline');
    await flush();

    const quickPick = (text: string) =>
      Array.from(view.container.querySelectorAll('button.filter-chip')).find((button) =>
        button.textContent?.includes(text),
      );
    const lastFilter = () =>
      mocks.fetchTimeline.mock.calls.at(-1)?.[2] as Record<string, unknown> | undefined;

    await click(quickPick('@ana')!);
    await flush();
    await click(quickPick('@ana')!);
    await flush();
    expect(lastFilter()).toMatchObject({ authors: ['ana'] });

    await click(quickPick('My story')!);
    await flush();
    await click(quickPick('My story')!);
    await flush();
    expect(lastFilter()).toMatchObject({ stories: ['story 1'] });
    await view.unmount();
  });

  it('names title-less favourite stories by id in the quick picks', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchTimelineFavorites.mockResolvedValue({
      authors: [],
      stories: [{ storyId: 'story-x', title: null }],
      posts: [{ postId: 'post-x', title: null }],
    });
    const view = await renderAt('/timeline');
    await flush();

    const quickPick = (text: string) =>
      Array.from(view.container.querySelectorAll('button.filter-chip')).find((button) =>
        button.textContent?.includes(text),
      );
    const lastFilter = () =>
      mocks.fetchTimeline.mock.calls.at(-1)?.[2] as Record<string, unknown> | undefined;

    await click(quickPick('story-x')!);
    await flush();
    expect(lastFilter()).toMatchObject({ stories: ['story-x'] });
    expect(
      Array.from(view.container.querySelectorAll('button.filter-chip-remove')).some(
        (button) => button.getAttribute('aria-label') === 'story-x',
      ),
    ).toBe(true);
    await view.unmount();
  });

  it('says nothing matches when the active filter comes up empty', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchTimelineFavorites.mockResolvedValue({
      authors: [{ username: 'ana', tag: '0042' }],
      stories: [],
      posts: [],
    });
    const view = await renderAt('/timeline');
    await flush();

    mocks.fetchTimeline.mockResolvedValue({ items: [], total: 0 });
    const quickPick = Array.from(view.container.querySelectorAll('button.filter-chip')).find(
      (button) => button.textContent?.includes('@ana'),
    );
    await click(quickPick!);
    await flush();

    expect(view.container.textContent).toContain('No posts match these filters yet.');
    await view.unmount();
  });

  it('drops an author answer that arrives after the search was cleared', async () => {
    let resolveAuthors!: (value: unknown) => void;
    mocks.fetchAuthors.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAuthors = resolve;
        }),
    );
    const view = await renderAt('/timeline');
    await flush();

    const input = view.container.querySelector<HTMLInputElement>('#timeline-author-search')!;
    await changeInput(input, 'an');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await changeInput(input, '');
    await act(async () => {
      resolveAuthors({ authors: [{ owner: { username: 'ana', tag: '0042' } }], total: 1 });
    });
    await flush();

    expect(view.container.querySelectorAll('button.timeline-suggestion')).toHaveLength(0);
    await view.unmount();
  });

  it('drops a failed author answer that arrives after the search was cleared', async () => {
    let rejectAuthors!: (error: Error) => void;
    mocks.fetchAuthors.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectAuthors = reject;
        }),
    );
    const view = await renderAt('/timeline');
    await flush();

    const input = view.container.querySelector<HTMLInputElement>('#timeline-author-search')!;
    await changeInput(input, 'an');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await changeInput(input, '');
    await act(async () => {
      rejectAuthors(new Error('down'));
    });
    await flush();

    expect(view.container.querySelectorAll('button.timeline-suggestion')).toHaveLength(0);
    await view.unmount();
  });

  it('drops a story answer that arrives after the search was cleared', async () => {
    let resolveStories!: (value: unknown) => void;
    mocks.fetchStories.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveStories = resolve;
        }),
    );
    const view = await renderAt('/timeline');
    await flush();

    const input = view.container.querySelector<HTMLInputElement>('#timeline-story-search')!;
    await changeInput(input, 'My');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await changeInput(input, '');
    await act(async () => {
      resolveStories({ stories: [{ storyId: 'story 1', snapshot: { title: 'My story' } }] });
    });
    await flush();

    expect(view.container.querySelectorAll('button.timeline-suggestion')).toHaveLength(0);
    await view.unmount();
  });

  it('offers no story suggestions when the answer carries none', async () => {
    mocks.fetchStories.mockResolvedValue({ etag: null });
    const view = await renderAt('/timeline');
    await flush();

    const input = view.container.querySelector<HTMLInputElement>('#timeline-story-search')!;
    await changeInput(input, 'My');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await flush();

    expect(view.container.querySelectorAll('button.timeline-suggestion')).toHaveLength(0);
    await view.unmount();
  });

  it('offers no stars when the favourites cannot be read', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchTimelineFavorites.mockRejectedValue(new Error('old server'));
    const view = await renderAt('/timeline');
    await flush();

    expect(view.container.querySelectorAll('.favorite-star')).toHaveLength(0);
    expect(view.container.querySelector('[data-testid="timeline-favorites-only"]')).toBeNull();
    expect(view.container.textContent).toContain('Teaser of my story');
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

  it('stars only the post from the open post', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchPostDetail.mockResolvedValue({ ...userPost, body: 'Teaser body.', attachments: [] });
    const view = await renderAt('/timeline/post-1');
    await flush();
    expect(view.container.textContent).toContain('Teaser body.');

    // Each thing is favourited from its own page: the open post offers only its own star.
    const stars = Array.from(view.container.querySelectorAll('button.favorite-star'));
    expect(stars).toHaveLength(1);
    const postStar = stars[0]!;
    expect(postStar.getAttribute('aria-label')).toContain('Favorite post');
    expect(mocks.setTimelineFavoriteAuthor).not.toHaveBeenCalled();
    expect(mocks.setTimelineFavoriteStory).not.toHaveBeenCalled();

    // Beside the date, not beside the writer - the same unit as the listing card.
    const dateStar = postStar.closest('.post-date-star');
    expect(dateStar).not.toBeNull();
    const dateEl = dateStar!.querySelector('.muted');
    expect(dateEl?.textContent?.trim()).toBeTruthy();
    expect(
      dateEl!.compareDocumentPosition(postStar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await click(postStar);
    await flush();
    expect(mocks.setTimelineFavoritePost).toHaveBeenCalledWith('post-1', true);
    expect(postStar.getAttribute('aria-pressed')).toBe('true');
    await view.unmount();
  });

  it('stars the story from its own page for a signed-in viewer', async () => {
    mocks.viewer = { ...adultViewer, username: 'me' };
    mocks.fetchStory.mockResolvedValue({
      storyId: 'story 1',
      snapshot: {
        title: 'My story',
        description: 'A story.',
        genre: 'Fantasy',
        language: 'en',
        author: 'Ana',
        type: 'linear',
        theme: 'twilight',
      },
      owner: { username: 'ana', tag: '0042', avatarColor: null, avatarIcon: null },
      versions: [],
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    const view = await renderAt('/story/story%201');
    await flush();
    expect(view.container.textContent).toContain('My story');

    const star = Array.from(view.container.querySelectorAll('button.favorite-star')).find((node) =>
      node.getAttribute('aria-label')?.includes('My story'),
    );
    expect(star).toBeDefined();
    expect(star!.getAttribute('aria-pressed')).toBe('false');

    await click(star!);
    await flush();
    expect(mocks.setTimelineFavoriteStory).toHaveBeenCalledWith('story 1', true);
    expect(star!.getAttribute('aria-pressed')).toBe('true');
    await view.unmount();
  });

  it('offers no star on the author’s own story page', async () => {
    mocks.viewer = adultViewer;
    mocks.fetchStory.mockResolvedValue({
      storyId: 'story 1',
      snapshot: {
        title: 'My story',
        description: 'A story.',
        genre: 'Fantasy',
        language: 'en',
        author: 'Ana',
        type: 'linear',
        theme: 'twilight',
      },
      owner: { username: 'ana', tag: '0042', avatarColor: null, avatarIcon: null },
      versions: [],
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    const view = await renderAt('/story/story%201');
    await flush();
    expect(view.container.textContent).toContain('My story');
    expect(view.container.querySelectorAll('button.favorite-star')).toHaveLength(0);
    await view.unmount();
  });

  it('patches reaction counts live from the stream, keeping the viewer’s own reaction', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    mocks.viewer = adultViewer;
    mocks.fetchPostDetail.mockResolvedValue({ ...userPost, body: 'Teaser body.', attachments: [] });
    const view = await renderAt('/timeline/post-1');
    await flush();
    expect(view.container.textContent).toContain('Teaser body.');

    const reactionButton = (label: string) =>
      Array.from(view.container.querySelectorAll('button')).find(
        (button) => button.getAttribute('aria-label') === label,
      );
    const counts = { like: 5, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 };
    const frame = (postId: string) =>
      JSON.stringify({ type: 'news.reaction-changed', postId, counts, total: 5 });

    // Another post's counts change nothing here.
    await act(async () => {
      MockEventSource.latest?.onmessage?.({ data: frame('post-other') });
    });
    await flush();
    expect(reactionButton('Like')?.textContent).toContain('0');

    await act(async () => {
      MockEventSource.latest?.onmessage?.({ data: frame('post-1') });
    });
    await flush();
    expect(reactionButton('Like')?.textContent).toContain('5');
    // The viewer's own 'fire' from the loaded summary survives somebody else's change.
    expect(reactionButton('Fire')?.getAttribute('aria-pressed')).toBe('true');
    await view.unmount();
    expect(MockEventSource.latest?.close).toHaveBeenCalled();
  });

  it('ignores a live frame that arrives before the post has loaded', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    let resolveDetail!: (value: unknown) => void;
    mocks.fetchPostDetail.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDetail = resolve;
        }),
    );
    mocks.viewer = adultViewer;
    const view = await renderAt('/timeline/post-1');
    await flush();

    const counts = { like: 9, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 };
    await act(async () => {
      MockEventSource.latest?.onmessage?.({
        data: JSON.stringify({
          type: 'news.reaction-changed',
          postId: 'post-1',
          counts,
          total: 9,
        }),
      });
    });
    await act(async () => {
      resolveDetail({ ...userPost, body: 'Teaser body.', attachments: [] });
    });
    await flush();

    const like = Array.from(view.container.querySelectorAll('button')).find(
      (button) => button.getAttribute('aria-label') === 'Like',
    );
    expect(like?.textContent).not.toContain('9');
    await view.unmount();
  });
});
