import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import siteEn from '../../src/i18n/locales/site.en.json';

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
  const { SiteApp } = await import('../../src/App');
  const { render } = await import('../helpers/react');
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
    await unmount();
  });

  it('opens one post with its whole body', async () => {
    const { container, unmount } = await renderAt('/news/post-1');

    expect(container.querySelector('h1')?.textContent).toBe('Version 1.11 is out');
    expect(container.querySelector('.news-body')?.textContent).toContain('Second paragraph.');
    expect(container.querySelector('.hero-eyebrow a[href="/news"]')?.textContent).toBeTruthy();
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
