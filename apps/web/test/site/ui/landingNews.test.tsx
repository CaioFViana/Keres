import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { newsRouteOfPath } from '@/site/content/newsPages';
import siteEn from '@/site/i18n/locales/site.en.json';
import { click } from '@test/site/helpers/react';

const fetchMock = vi.fn();

function jsonResponse(payload: unknown, total?: number): Response {
  return {
    ok: true,
    status: 200,
    json: async () => payload,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'x-total-count' && total !== undefined ? String(total) : null,
    },
  } as Response;
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

const summary = {
  id: 'post-1',
  kind: 'official',
  title: 'Version 1.11 is out',
  excerpt: 'A short announcement.',
  isNsfw: false,
  publishedAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z',
  isEdited: true,
  author: { username: 'root', tag: 'root#1', isAdmin: true },
  cover: null,
  favoritesCount: 7,
  referencedStory: null,
  reactions: { counts: { like: 3, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 }, total: 3 },
};

const detail = { ...summary, body: 'First paragraph.\n\nSecond paragraph.', attachments: [] };

function serveNews(): void {
  fetchMock.mockImplementation((url: string) => {
    if (url === '/api/public/config')
      return Promise.resolve(jsonResponse({ showcaseEnabled: false }));
    if (url.startsWith('/api/public/news?')) return Promise.resolve(jsonResponse([summary], 1));
    if (url === '/api/public/news/post-1') return Promise.resolve(jsonResponse(detail));
    return Promise.reject(new Error(`unexpected ${url}`));
  });
}

/** The landing build opened at an address, the way the legal test does it. */
async function renderAt(path: string, variant = 'landing') {
  window.history.replaceState(null, '', path);
  vi.resetModules();
  if (variant) {
    vi.stubEnv('VITE_SITE_VARIANT', variant);
  }
  const { SiteApp } = await import('@/site/App');
  const { render } = await import('@test/site/helpers/react');
  const view = await render(<SiteApp />);
  await flush();
  await flush();
  return view;
}

beforeEach(() => {
  fetchMock.mockReset();
  serveNews();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.history.replaceState(null, '', '/');
});

describe('the landing blog', () => {
  it('lists the official posts on a page of their own, with the Admin badge and the edited mark', async () => {
    const { container, unmount } = await renderAt('/news');

    expect(container.querySelector('h1')?.textContent).toBe(siteEn.news.title);
    expect(container.querySelector('.news-card h3 a')?.getAttribute('href')).toBe('/news/post-1');
    expect(container.querySelector('.news-card')?.textContent).toContain('Version 1.11 is out');
    expect(container.querySelector('.badge-admin')?.textContent).toBe(siteEn.news.adminBadge);
    expect(container.querySelector('.news-reaction-chip')?.textContent).toContain('3');
    expect(container.querySelector('[data-testid="nav-news"]')?.getAttribute('href')).toBe('/news');
    // Each post is a node the thread passes through, like a section heading elsewhere.
    expect(container.querySelectorAll('.news-card h3[data-thread-knot]')).toHaveLength(1);
    expect(container.querySelector('.news-favorites-count')?.textContent).toContain('7');
    await unmount();
  });

  it('says sign-in is required instead of fetching when the server gates its posts', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/public/config')
        return Promise.resolve(
          jsonResponse({ showcaseEnabled: false, newsTimelineLoginRequired: true }),
        );
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { container, unmount } = await renderAt('/news');
    await flush();

    expect(container.textContent).toContain(siteEn.news.loginRequired);
    expect(container.querySelector('.news-card')).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/public/news?'))).toBe(
      false,
    );
    await unmount();
  });

  it('opens one post with its whole body', async () => {
    const { container, unmount } = await renderAt('/news/post-1');

    expect(container.querySelector('h1')?.textContent).toBe('Version 1.11 is out');
    expect(container.querySelector('.news-body')?.textContent).toContain('Second paragraph.');
    expect(container.querySelector('.hero-eyebrow a[href="/news"]')?.textContent).toBeTruthy();
    await unmount();
  });

  it('draws a card cover and hides the reactions row when nobody reacted', async () => {
    const covered = {
      ...summary,
      cover: { hash: 'h 1', caption: null },
      reactions: {
        counts: { like: 0, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 },
        total: 0,
      },
    };
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/public/config')
        return Promise.resolve(jsonResponse({ showcaseEnabled: false }));
      if (url.startsWith('/api/public/news?')) return Promise.resolve(jsonResponse([covered], 1));
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { container, unmount } = await renderAt('/news');

    expect(container.querySelector('.news-card-cover img')?.getAttribute('src')).toBe(
      '/api/public/news-posts/post-1/media/h%201',
    );
    expect(container.querySelector('.news-reactions')).toBeNull();
    await unmount();
  });

  it('says so plainly when the newsroom is empty', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/public/config')
        return Promise.resolve(jsonResponse({ showcaseEnabled: false }));
      if (url.startsWith('/api/public/news?')) return Promise.resolve(jsonResponse([], 0));
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { container, unmount } = await renderAt('/news');

    expect(container.textContent).toContain(siteEn.news.empty);
    expect(container.querySelector('.news-card')).toBeNull();
    await unmount();
  });

  it('shows the failure and reads the list again when asked', async () => {
    let newsCalls = 0;
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/public/config')
        return Promise.resolve(jsonResponse({ showcaseEnabled: false }));
      if (url.startsWith('/api/public/news?')) {
        newsCalls += 1;
        return newsCalls === 1
          ? Promise.reject(new Error('offline'))
          : Promise.resolve(jsonResponse([summary], 1));
      }
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { container, unmount } = await renderAt('/news');

    expect(container.textContent).toContain(siteEn.news.loadFailed);
    const retry = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === siteEn.news.retry,
    );
    expect(retry).toBeDefined();
    await click(retry!);
    await flush();
    await flush();

    expect(container.querySelector('.news-card')?.textContent).toContain('Version 1.11 is out');
    await unmount();
  });

  it('loads the next page without repeating a post the first page showed', async () => {
    const older = { ...summary, id: 'post-0', title: 'Older announcement' };
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/public/config')
        return Promise.resolve(jsonResponse({ showcaseEnabled: false }));
      if (url.startsWith('/api/public/news?') && url.includes('offset=0'))
        return Promise.resolve(jsonResponse([summary], 2));
      if (url.startsWith('/api/public/news?'))
        return Promise.resolve(jsonResponse([summary, older], 2));
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { container, unmount } = await renderAt('/news');

    const more = container.querySelector<HTMLButtonElement>('.news-more button');
    expect(more?.textContent).toBe(siteEn.news.showMore);
    await click(more!);
    await flush();
    await flush();

    expect(container.querySelectorAll('.news-card')).toHaveLength(2);
    expect(container.textContent).toContain('Older announcement');
    expect(container.querySelector('.news-more button')).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('offset=1'))).toBe(true);
    await unmount();
  });

  it('reports a failed next page instead of swallowing it', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/public/config')
        return Promise.resolve(jsonResponse({ showcaseEnabled: false }));
      if (url.startsWith('/api/public/news?') && url.includes('offset=0'))
        return Promise.resolve(jsonResponse([summary], 2));
      if (url.startsWith('/api/public/news?')) return Promise.reject(new Error('offline'));
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { container, unmount } = await renderAt('/news');

    await click(container.querySelector('.news-more button')!);
    await flush();
    await flush();

    expect(container.textContent).toContain(siteEn.news.loadFailed);
    await unmount();
  });

  it('leaves the date blank for a post with an unreadable date', async () => {
    const undated = { ...summary, publishedAt: 'not-a-date' };
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/public/config')
        return Promise.resolve(jsonResponse({ showcaseEnabled: false }));
      if (url.startsWith('/api/public/news?')) return Promise.resolve(jsonResponse([undated], 1));
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { container, unmount } = await renderAt('/news');

    expect(container.querySelector('.card-number')?.textContent).toBe('');
    await unmount();
  });

  it('opens a post with its gallery, its story link and its edited date', async () => {
    const rich = {
      ...detail,
      referencedStory: { storyId: 'story 9', title: 'The Vale', linkable: true },
      attachments: [
        { hash: 'a1', caption: 'Artwork' },
        { hash: 'a2', caption: null },
      ],
    };
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/public/config')
        return Promise.resolve(jsonResponse({ showcaseEnabled: false }));
      if (url === '/api/public/news/post-1') return Promise.resolve(jsonResponse(rich));
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { container, unmount } = await renderAt('/news/post-1');

    expect(document.title).toBe('Version 1.11 is out · Keres');
    expect(container.textContent).toContain('edited');
    const figures = container.querySelectorAll('.news-gallery figure');
    expect(figures).toHaveLength(2);
    expect(figures[0].querySelector('img')?.getAttribute('src')).toBe(
      '/api/public/news-posts/post-1/media/a1',
    );
    expect(figures[0].querySelector('img')?.getAttribute('alt')).toBe('Artwork');
    expect(figures[0].querySelector('figcaption')?.textContent).toBe('Artwork');
    expect(figures[1].querySelector('figcaption')).toBeNull();
    expect(figures[1].querySelector('img')?.getAttribute('alt')).toBe('Version 1.11 is out');
    const story = container.querySelector('.news-reference a');
    expect(story?.getAttribute('href')).toBe('/showcase/story/story%209');
    expect(story?.textContent).toBe('The Vale');
    await unmount();
  });

  it('names a story it cannot link to without making it a link', async () => {
    const unlinked = {
      ...detail,
      referencedStory: { storyId: 'story-9', title: 'Hidden story', linkable: false },
    };
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/public/config')
        return Promise.resolve(jsonResponse({ showcaseEnabled: false }));
      if (url === '/api/public/news/post-1') return Promise.resolve(jsonResponse(unlinked));
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { container, unmount } = await renderAt('/news/post-1');

    expect(container.querySelector('.news-reference span')?.textContent).toBe('Hidden story');
    expect(container.querySelector('.news-reference a')).toBeNull();
    await unmount();
  });

  it('says a missing post is not here and reads it again when asked', async () => {
    let detailCalls = 0;
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/public/config')
        return Promise.resolve(jsonResponse({ showcaseEnabled: false }));
      if (url === '/api/public/news/post-1') {
        detailCalls += 1;
        return detailCalls === 1
          ? Promise.reject(new Error('Not found.'))
          : Promise.resolve(jsonResponse(detail));
      }
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { container, unmount } = await renderAt('/news/post-1');

    expect(container.textContent).toContain(siteEn.news.notFound);
    const retry = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === siteEn.news.retry,
    );
    await click(retry!);
    await flush();
    await flush();

    expect(container.querySelector('.news-body')?.textContent).toContain('Second paragraph.');
    await unmount();
  });

  it('has no blog on the project site build', async () => {
    const { container, unmount } = await renderAt('/news', '');
    await flush();

    expect(container.querySelector('[data-testid="nav-news"]')).toBeNull();
    expect(container.querySelector('.news-card')).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/public/news'))).toBe(
      false,
    );
    await unmount();
  });
});

describe('newsRouteOfPath', () => {
  it('names the list at /news and under a trailing slash', () => {
    expect(newsRouteOfPath('/news')).toEqual({ kind: 'list' });
    expect(newsRouteOfPath('/news/')).toEqual({ kind: 'list' });
    expect(newsRouteOfPath('/news//')).toEqual({ kind: 'list' });
  });

  it('names one post, decoding its id', () => {
    expect(newsRouteOfPath('/news/post-1')).toEqual({ kind: 'detail', postId: 'post-1' });
    expect(newsRouteOfPath('/news/a%20b')).toEqual({ kind: 'detail', postId: 'a b' });
    expect(newsRouteOfPath('/news/post-1/')).toEqual({ kind: 'detail', postId: 'post-1' });
  });

  it('keeps an undecodable id as written instead of failing', () => {
    expect(newsRouteOfPath('/news/%E0%A4%A')).toEqual({ kind: 'detail', postId: '%E0%A4%A' });
  });

  it('names no blog for any other page', () => {
    expect(newsRouteOfPath('/')).toBeNull();
    expect(newsRouteOfPath('/features')).toBeNull();
    expect(newsRouteOfPath('/news/post-1/extra')).toBeNull();
    expect(newsRouteOfPath('/newsletter')).toBeNull();
  });
});
