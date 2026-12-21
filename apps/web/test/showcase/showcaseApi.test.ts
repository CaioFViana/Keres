import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearUnlockToken,
  fetchAuthor,
  fetchAuthorPosts,
  fetchAuthors,
  fetchConfig,
  fetchCoverUrl,
  fetchDownloadUrl,
  fetchFacets,
  fetchManuscriptDownloadUrl,
  fetchNews,
  fetchPack,
  fetchPostMediaObjectUrl,
  fetchTimeline,
  fetchTimelineFavorites,
  setTimelineFavoriteAuthor,
  setTimelineFavoritePost,
  setTimelineFavoriteStory,
  fetchPacks,
  fetchPostDetail,
  fetchReaderUrl,
  fetchStories,
  fetchStory,
  postMediaUrl,
  reactToPost,
  readUnlockToken,
  storeUnlockToken,
  unlockStory,
} from '@/showcase/api/showcaseApi';

/**
 * The public site's HTTP client, exercised against a stubbed `fetch` with the real
 * `sessionStorage` underneath: the unlock-token round trip (stored on unlock, sent on read,
 * cleared when useless) is the behaviour that matters, and it only shows with real storage.
 */

interface StubResponse {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  headers: { get: (name: string) => string | null };
}

function respond({
  body,
  status = 200,
  etag = null,
  jsonThrows = false,
  total = null,
}: {
  body?: unknown;
  status?: number;
  etag?: string | null;
  jsonThrows?: boolean;
  total?: number | null;
}): StubResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jsonThrows ? () => Promise.reject(new Error('not json')) : () => Promise.resolve(body),
    headers: {
      get: (name: string) =>
        name === 'etag' ? etag : name === 'x-total-count' && total !== null ? String(total) : null,
    },
  };
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  sessionStorage.clear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear();
});

describe('news and timeline posts', () => {
  it('reads a feed page with its total from the header', async () => {
    fetchMock.mockResolvedValueOnce(respond({ body: [{ id: 'p1' }], total: 21 }));

    await expect(fetchNews(0, 20)).resolves.toEqual({ items: [{ id: 'p1' }], total: 21 });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/news?limit=20&offset=0');
  });

  it('asks for one author’s posts under their name', async () => {
    fetchMock.mockResolvedValueOnce(respond({ body: [], total: 0 }));

    await expect(fetchAuthorPosts('ana maria', 20, 20)).resolves.toEqual({ items: [], total: 0 });
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/public/authors/ana%20maria/posts?limit=20&offset=20',
    );
  });

  it('opens a post from the collection it belongs to', async () => {
    fetchMock.mockResolvedValueOnce(respond({ body: { id: 'p1' } }));

    await fetchPostDetail('user', 'p1');

    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/timeline/p1');
  });

  it('reacts with the session and answers the new aggregate', async () => {
    sessionStorage.setItem('keres_showcase_session', 'jwt-1');
    const summary = { counts: { like: 1 }, total: 1, mine: 'like' };
    fetchMock.mockResolvedValueOnce(respond({ body: summary }));

    await expect(reactToPost('p1', 'like')).resolves.toEqual(summary);

    const [, options] = fetchMock.mock.calls[0];
    expect(options.method).toBe('PUT');
    expect(options.headers.Authorization).toBe('Bearer jwt-1');
    expect(JSON.parse(options.body)).toEqual({ reaction: 'like' });
  });

  it('builds the plain address of a post image', () => {
    expect(postMediaUrl('p1', 'ab cd')).toBe('/api/public/news-posts/p1/media/ab%20cd');
  });

  it('opens an official post from the news collection', async () => {
    fetchMock.mockResolvedValueOnce(respond({ body: { id: 'n1' } }));

    await fetchPostDetail('official', 'n1');

    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/news/n1');
  });

  it('fails a feed page with the server message', async () => {
    fetchMock.mockResolvedValueOnce(respond({ status: 503, body: { message: 'Feed down.' } }));

    await expect(fetchNews(0, 20)).rejects.toThrow('Feed down.');
  });

  it('fails a post detail with the server message', async () => {
    fetchMock.mockResolvedValueOnce(respond({ status: 404, body: { message: 'Not here.' } }));

    await expect(fetchPostDetail('official', 'n1')).rejects.toThrow('Not here.');
  });

  it('fails a reaction with the server message', async () => {
    fetchMock.mockResolvedValueOnce(respond({ status: 403, body: { message: 'Sign in first.' } }));

    await expect(reactToPost('p1', 'like')).rejects.toThrow('Sign in first.');
  });

  it('fails the authors list with the server message', async () => {
    fetchMock.mockResolvedValueOnce(respond({ status: 500, body: { message: 'Authors down.' } }));

    await expect(fetchAuthors('', 20)).rejects.toThrow('Authors down.');
  });
});

describe('unlock tokens', () => {
  it('stores, reads and clears a token scoped to one story', () => {
    expect(readUnlockToken('story-1')).toBeNull();

    storeUnlockToken('story-1', 'token-1');
    expect(readUnlockToken('story-1')).toBe('token-1');
    expect(readUnlockToken('story-2')).toBeNull();

    clearUnlockToken('story-1');
    expect(readUnlockToken('story-1')).toBeNull();
  });
});

describe('fetchConfig', () => {
  it('returns the public config', async () => {
    fetchMock.mockResolvedValue(
      respond({ body: { showcaseEnabled: true, serverVersion: '1.8.0' } }),
    );

    await expect(fetchConfig()).resolves.toEqual({
      showcaseEnabled: true,
      serverVersion: '1.8.0',
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/public/config');
  });

  it('throws the message the API chose', async () => {
    fetchMock.mockResolvedValue(respond({ body: { message: 'Showcase is off.' }, status: 503 }));

    await expect(fetchConfig()).rejects.toThrow('Showcase is off.');
  });

  it('falls back to the status when the error body carries no message', async () => {
    fetchMock.mockResolvedValue(respond({ body: { code: 'NOPE' }, status: 500 }));

    await expect(fetchConfig()).rejects.toThrow('Request failed (500).');
  });

  it('falls back to the status when the error body is not JSON', async () => {
    fetchMock.mockResolvedValue(respond({ status: 500, jsonThrows: true }));

    await expect(fetchConfig()).rejects.toThrow('Request failed (500).');
  });
});

describe('fetchStories', () => {
  it('returns the listing with its ETag and no precondition on the first call', async () => {
    fetchMock.mockResolvedValue(
      respond({ body: [{ storyId: 'story-1' }], etag: 'W/"showcase-1"' }),
    );

    const result = await fetchStories(null);

    expect(result).toEqual({
      stories: [{ storyId: 'story-1' }],
      etag: 'W/"showcase-1"',
      total: null,
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/public/stories', { headers: {} });
  });

  it('sends the previous ETag so an unchanged listing costs a 304', async () => {
    fetchMock.mockResolvedValue(respond({ status: 304 }));

    const result = await fetchStories('W/"showcase-1"');

    expect(result).toEqual({ stories: null, etag: 'W/"showcase-1"', total: null });
    expect(fetchMock).toHaveBeenCalledWith('/api/public/stories', {
      headers: { 'If-None-Match': 'W/"showcase-1"' },
    });
  });

  it('throws the API message when the listing fails', async () => {
    fetchMock.mockResolvedValue(respond({ body: { message: 'Boom.' }, status: 500 }));

    await expect(fetchStories(null)).rejects.toThrow('Boom.');
  });
});

describe('fetchStory', () => {
  it('fetches a story without credentials when no token is stored', async () => {
    fetchMock.mockResolvedValue(respond({ body: { storyId: 'story-1' } }));

    await fetchStory('story-1');

    expect(fetchMock).toHaveBeenCalledWith('/api/public/stories/story-1', { headers: {} });
  });

  it('sends the stored unlock token for a protected story', async () => {
    storeUnlockToken('story-1', 'unlock-1');
    fetchMock.mockResolvedValue(respond({ body: { storyId: 'story-1' } }));

    await fetchStory('story-1');

    expect(fetchMock).toHaveBeenCalledWith('/api/public/stories/story-1', {
      headers: { Authorization: 'Showcase unlock-1' },
    });
  });

  it('sends the tab session as a Bearer when signed in', async () => {
    sessionStorage.setItem('keres_showcase_session', 'session-1');
    fetchMock.mockResolvedValue(respond({ body: { storyId: 'story-1' } }));

    await fetchStory('story-1');

    expect(fetchMock).toHaveBeenCalledWith('/api/public/stories/story-1', {
      headers: { Authorization: 'Bearer session-1' },
    });
  });

  it('combines session and unlock so one fetch proves both', async () => {
    sessionStorage.setItem('keres_showcase_session', 'session-1');
    storeUnlockToken('story-1', 'unlock-1');
    fetchMock.mockResolvedValue(respond({ body: { storyId: 'story-1' } }));

    await fetchStory('story-1');

    expect(fetchMock).toHaveBeenCalledWith('/api/public/stories/story-1', {
      headers: { Authorization: 'Bearer session-1, Showcase unlock-1' },
    });
  });

  it('encodes the story id', async () => {
    fetchMock.mockResolvedValue(respond({ body: {} }));

    await fetchStory('story 1/2');

    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/stories/story%201%2F2');
  });

  it('throws the API message when the story cannot be read', async () => {
    fetchMock.mockResolvedValue(respond({ body: { message: 'Not found.' }, status: 404 }));

    await expect(fetchStory('missing')).rejects.toThrow('Not found.');
  });
});

describe('unlockStory', () => {
  const detail = { storyId: 'story-1', snapshot: {}, owner: {}, versions: [] };

  it('posts the password, stores the issued token and returns the unlocked story', async () => {
    fetchMock
      .mockResolvedValueOnce(respond({ body: { token: 'unlock-1' } }))
      .mockResolvedValueOnce(respond({ body: detail }));

    const result = await unlockStory('story-1', 'sésamo');

    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/public/stories/story-1/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'sésamo' }),
    });
    expect(readUnlockToken('story-1')).toBe('unlock-1');
    expect(result).toEqual(detail);
    // The follow-up read carries the token that was just stored.
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/public/stories/story-1', {
      headers: { Authorization: 'Showcase unlock-1' },
    });
  });

  it('stores nothing when the password is wrong', async () => {
    fetchMock.mockResolvedValue(respond({ body: { message: 'Wrong password.' }, status: 403 }));

    await expect(unlockStory('story-1', 'wrong')).rejects.toThrow('Wrong password.');
    expect(readUnlockToken('story-1')).toBeNull();
  });

  it('drops a token the server itself will not honour', async () => {
    fetchMock
      .mockResolvedValueOnce(respond({ body: { token: 'useless' } }))
      .mockResolvedValueOnce(respond({ body: { protected: true } }));

    await expect(unlockStory('story-1', 'sésamo')).rejects.toThrow('Could not open this story.');
    expect(readUnlockToken('story-1')).toBeNull();
  });
});

describe('fetchDownloadUrl', () => {
  it('requests the short-lived link with the unlock token', async () => {
    storeUnlockToken('story-1', 'unlock-1');
    fetchMock.mockResolvedValue(respond({ body: { url: '/api/public/dl/abc' } }));

    const url = await fetchDownloadUrl('story-1', 'pub-1');

    expect(url).toBe('/api/public/dl/abc');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/public/stories/story-1/publications/pub-1/download-url',
      { method: 'POST', headers: { Authorization: 'Showcase unlock-1' } },
    );
  });

  it('throws the API message when the link cannot be issued', async () => {
    fetchMock.mockResolvedValue(respond({ body: { message: 'Gone.' }, status: 410 }));

    await expect(fetchDownloadUrl('story-1', 'pub-1')).rejects.toThrow('Gone.');
  });
});

describe('fetchManuscriptDownloadUrl', () => {
  it('requests the manuscript link with the unlock token', async () => {
    storeUnlockToken('story-1', 'unlock-1');
    fetchMock.mockResolvedValue(respond({ body: { url: '/api/public/dl/ms' } }));

    const url = await fetchManuscriptDownloadUrl('story-1', 'pub-1');

    expect(url).toBe('/api/public/dl/ms');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/public/stories/story-1/publications/pub-1/manuscript/download-url',
      { method: 'POST', headers: { Authorization: 'Showcase unlock-1' } },
    );
  });

  it('throws the API message when the manuscript link cannot be issued', async () => {
    fetchMock.mockResolvedValue(respond({ body: { message: 'Gone.' }, status: 410 }));

    await expect(fetchManuscriptDownloadUrl('story-1', 'pub-1')).rejects.toThrow('Gone.');
  });
});

describe('fetchReaderUrl', () => {
  it('requests the reader address with the unlock token', async () => {
    storeUnlockToken('story-1', 'unlock-1');
    fetchMock.mockResolvedValue(respond({ body: { url: '/api/public/rd?access=abc' } }));

    const url = await fetchReaderUrl('story-1', 'pub-1');

    expect(url).toBe('/api/public/rd?access=abc');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/public/stories/story-1/publications/pub-1/reader/url',
      { method: 'POST', headers: { Authorization: 'Showcase unlock-1' } },
    );
  });

  it('throws the API message when the address cannot be issued', async () => {
    fetchMock.mockResolvedValue(respond({ body: { message: 'Not found.' }, status: 404 }));

    await expect(fetchReaderUrl('story-1', 'pub-1')).rejects.toThrow('Not found.');
  });
});

describe('packs', () => {
  it('lists the public packs', async () => {
    fetchMock.mockResolvedValue(respond({ body: [{ id: 'pack-1' }] }));

    await expect(fetchPacks()).resolves.toEqual([{ id: 'pack-1' }]);
    expect(fetchMock).toHaveBeenCalledWith('/api/public/packs');
  });

  it('throws the API message when the pack listing fails', async () => {
    fetchMock.mockResolvedValue(respond({ body: { message: 'Boom.' }, status: 500 }));

    await expect(fetchPacks()).rejects.toThrow('Boom.');
  });

  it('reads a pack by id', async () => {
    fetchMock.mockResolvedValue(respond({ body: { id: 'pack-1' } }));

    await expect(fetchPack('pack-1')).resolves.toEqual({ id: 'pack-1' });
    expect(fetchMock).toHaveBeenCalledWith('/api/public/packs/pack-1');
  });

  it('throws the API message when the pack cannot be read', async () => {
    fetchMock.mockResolvedValue(respond({ body: { message: 'Not found.' }, status: 404 }));

    await expect(fetchPack('missing')).rejects.toThrow('Not found.');
  });
});

describe('fetchCoverUrl', () => {
  it('fetches the cover with the unlock token of the story and gives back an address for the picture', async () => {
    storeUnlockToken('story-1', 'tok');
    const created = vi.fn().mockReturnValue('blob:made');
    URL.createObjectURL = created;
    fetchMock.mockResolvedValue({
      ...respond({}),
      blob: () => Promise.resolve(new Blob(['png'], { type: 'image/png' })),
    });

    const address = await fetchCoverUrl('story-1');

    expect(address).toBe('blob:made');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/public/stories/story-1/cover');
    expect(init.headers).toEqual({ Authorization: 'Showcase tok' });
    clearUnlockToken('story-1');
  });

  it('is nothing when the server has no cover to give, or cannot be reached', async () => {
    fetchMock.mockResolvedValueOnce(respond({ status: 404 }));
    expect(await fetchCoverUrl('story-1')).toBeNull();

    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await fetchCoverUrl('story-1')).toBeNull();
  });
});

describe('fetchStories with filters', () => {
  const filters = {
    q: 'vale',
    genre: 'Fantasia',
    language: '',
    type: '',
    medium: '',
    sort: 'title' as const,
  };

  it('puts only what narrows or reorders the list in the address, with the page size, and reads the total', async () => {
    fetchMock.mockResolvedValue(respond({ body: [], etag: 'W/"1"', total: 57 }));

    const result = await fetchStories(null, filters, 24);

    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/public/stories?q=vale&genre=Fantasia&sort=title&limit=24',
    );
    expect(result.total).toBe(57);
  });

  it('asks for the plain address when nothing is filtered and no page is cut', async () => {
    fetchMock.mockResolvedValue(respond({ body: [] }));

    await fetchStories(null, { ...filters, q: '', genre: '', sort: 'recent' });

    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/stories');
  });
});

describe('fetchFacets', () => {
  it('reads what the list can be filtered by, as the viewer', async () => {
    const facets = {
      genres: [{ value: 'Fantasia', count: 2 }],
      languages: [],
      mediums: [],
      types: [],
    };
    fetchMock.mockResolvedValue(respond({ body: facets }));

    expect(await fetchFacets()).toEqual(facets);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/stories/facets');
  });

  it('fails with the server message', async () => {
    fetchMock.mockResolvedValue(respond({ status: 404, body: { message: 'Not found.' } }));
    await expect(fetchFacets()).rejects.toThrow('Not found.');
  });
});

describe('authors', () => {
  it('lists them with the match total and the name searched', async () => {
    fetchMock.mockResolvedValue(respond({ body: [{ owner: { username: 'ana' } }], total: 9 }));

    const result = await fetchAuthors(' an ', 48);

    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/authors?limit=48&q=an');
    expect(result).toEqual({ authors: [{ owner: { username: 'ana' } }], total: 9 });
  });

  it('counts the page when the server sends no total', async () => {
    fetchMock.mockResolvedValue(respond({ body: [{}, {}] }));
    expect((await fetchAuthors('', 48)).total).toBe(2);
  });

  it('reads one author by name, encoded', async () => {
    fetchMock.mockResolvedValue(respond({ body: { biography: 'x' } }));

    await fetchAuthor('ana maria');

    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/authors/ana%20maria');
  });

  it('fails with the server message when the author has nothing on show', async () => {
    fetchMock.mockResolvedValue(respond({ status: 404, body: { message: 'Not found.' } }));
    await expect(fetchAuthor('nobody')).rejects.toThrow('Not found.');
  });
});

describe('fetchCoverUrl of a work', () => {
  it('asks for the cover of the work, not of the story', async () => {
    URL.createObjectURL = vi.fn().mockReturnValue('blob:work');
    fetchMock.mockResolvedValue({
      ...respond({}),
      blob: () => Promise.resolve(new Blob(['png'], { type: 'image/png' })),
    });

    expect(await fetchCoverUrl('story-1', 'arc 1')).toBe('blob:work');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/stories/story-1/works/arc%201/cover');
  });
});

describe('post feeds and media', () => {
  it('reads the global timeline page with its total', async () => {
    fetchMock.mockResolvedValue(respond({ body: [{ id: 'post-1' }], total: 7 }));

    const page = await fetchTimeline(20, 20);

    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/timeline?limit=20&offset=20');
    expect(page).toEqual({ items: [{ id: 'post-1' }], total: 7 });
  });

  it('falls back to the page length when the total header is missing', async () => {
    fetchMock.mockResolvedValue(respond({ body: [{ id: 'a' }, { id: 'b' }] }));

    expect((await fetchNews(0, 20)).total).toBe(2);
  });

  it('draws an adults-only image from an object URL fetched with the session', async () => {
    const create = vi.fn().mockReturnValue('blob:post');
    URL.createObjectURL = create;
    fetchMock.mockResolvedValue({
      ...respond({}),
      blob: () => Promise.resolve(new Blob(['img'], { type: 'image/png' })),
    });
    sessionStorage.setItem('keres_showcase_session', 'token-1');

    expect(await fetchPostMediaObjectUrl('post 1', 'hash/1')).toBe('blob:post');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/news-posts/post%201/media/hash%2F1');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer token-1');
  });

  it('answers null when the server refuses the image', async () => {
    fetchMock.mockResolvedValue(respond({ status: 403, body: { message: 'Adults only.' } }));

    expect(await fetchPostMediaObjectUrl('post-1', 'hash-1')).toBeNull();
  });

  it('answers null when the request itself fails', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));

    expect(await fetchPostMediaObjectUrl('post-1', 'hash-1')).toBeNull();
  });
});

describe('timeline favourites', () => {
  it('reads the signed-in viewer’s favourites with the session', async () => {
    const token = 'jwt-1';
    sessionStorage.setItem('keres_showcase_session', token);
    const favorites = {
      authors: [{ username: 'ana', tag: '0042' }],
      stories: [{ storyId: 'story-1', title: 'My story' }],
      posts: [{ postId: 'post-1', title: 'Teaser' }],
    };
    fetchMock.mockResolvedValueOnce(respond({ body: favorites }));

    await expect(fetchTimelineFavorites()).resolves.toEqual(favorites);

    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/timeline-favorites');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${token}`);
  });

  it('refuses the favourites read with the server’s own words', async () => {
    fetchMock.mockResolvedValueOnce(respond({ status: 401, body: { message: 'Sign in first.' } }));

    await expect(fetchTimelineFavorites()).rejects.toThrow('Sign in first.');
  });

  it('sets an author favourite absolutely, as JSON under the session', async () => {
    const token = 'jwt-1';
    sessionStorage.setItem('keres_showcase_session', token);
    fetchMock.mockResolvedValueOnce(respond({ body: { favorited: true } }));

    await expect(setTimelineFavoriteAuthor('ana', true)).resolves.toEqual({ favorited: true });

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/public/timeline-favorites/author');
    expect(options.method).toBe('PUT');
    expect(options.headers['Content-Type']).toBe('application/json');
    expect(options.headers.Authorization).toBe(`Bearer ${token}`);
    expect(JSON.parse(options.body)).toEqual({ username: 'ana', favorite: true });
  });

  it('refuses a failed author write with the fallback words', async () => {
    fetchMock.mockResolvedValueOnce(respond({ status: 500, body: {} }));

    await expect(setTimelineFavoriteAuthor('ana', false)).rejects.toThrow('Request failed (500).');
  });

  it('sets a post favourite by its id', async () => {
    fetchMock.mockResolvedValueOnce(respond({ body: { favorited: false } }));

    await expect(setTimelineFavoritePost('post-1', false)).resolves.toEqual({ favorited: false });

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/public/timeline-favorites/post');
    expect(options.method).toBe('PUT');
    expect(JSON.parse(options.body)).toEqual({ postId: 'post-1', favorite: false });
  });

  it('refuses a failed post write', async () => {
    fetchMock.mockResolvedValueOnce(respond({ status: 403, body: { message: 'Not yours.' } }));

    await expect(setTimelineFavoritePost('post-1', true)).rejects.toThrow('Not yours.');
  });

  it('sets a story favourite by its id', async () => {
    fetchMock.mockResolvedValueOnce(respond({ body: { favorited: true } }));

    await expect(setTimelineFavoriteStory('story-1', true)).resolves.toEqual({ favorited: true });

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/public/timeline-favorites/story');
    expect(options.method).toBe('PUT');
    expect(JSON.parse(options.body)).toEqual({ storyId: 'story-1', favorite: true });
  });

  it('refuses a failed story write', async () => {
    fetchMock.mockResolvedValueOnce(respond({ status: 503, body: { message: 'Down.' } }));

    await expect(setTimelineFavoriteStory('story-1', true)).rejects.toThrow('Down.');
  });

  it('filters the feed by stories', async () => {
    fetchMock.mockResolvedValueOnce(respond({ body: { items: [], total: 0 } }));

    await fetchTimeline(0, 20, { stories: ['story-1'] });

    expect(fetchMock.mock.calls[0][0]).toContain('stories=story-1');
  });

  it('leaves empty filters out of the feed url', async () => {
    fetchMock.mockResolvedValueOnce(respond({ body: { items: [], total: 0 } }));

    await fetchTimeline(0, 20, { authors: [], stories: [], posts: [], favoritesOnly: false });

    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).not.toContain('authors=');
    expect(url).not.toContain('stories=');
    expect(url).not.toContain('posts=');
    expect(url).not.toContain('favoritesOnly=');
  });
});
