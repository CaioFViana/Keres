import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchLandingNews,
  fetchLandingNewsDetail,
  fetchLandingTiers,
  fetchLegalDocument,
  fetchNewsTimelineLoginRequired,
  LandingApiError,
  sendContactMessage,
} from '@/site/api/landing';

const fetchMock = vi.fn();

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function respond(response: Partial<Response> & { ok: boolean; status: number }) {
  fetchMock.mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
}

describe('fetchLandingTiers', () => {
  it('returns what the server answers', async () => {
    respond({ ok: true, status: 200, json: async () => ({ currency: 'BRL', tiers: [] }) });

    await expect(fetchLandingTiers()).resolves.toEqual({
      currency: 'BRL',
      display: 'sale',
      tiers: [],
    });
  });

  it('refuses with the server message when it gives one', async () => {
    respond({ ok: false, status: 503, json: async () => ({ message: 'Warming up.' }) });

    const failure = await fetchLandingTiers().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(LandingApiError);
    expect(failure).toMatchObject({ status: 503, message: 'Warming up.' });
  });

  it('says what the status was when the answer is not JSON, or carries no message', async () => {
    respond({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    });
    await expect(fetchLandingTiers()).rejects.toMatchObject({
      status: 502,
      message: 'Request failed with status 502',
    });

    respond({ ok: false, status: 500, json: async () => ({ message: '' }) });
    await expect(fetchLandingTiers()).rejects.toMatchObject({
      message: 'Request failed with status 500',
    });
  });

  it('refuses an answer that is not the tiers contract, instead of casting it', async () => {
    respond({
      ok: true,
      status: 200,
      json: async () => ({ currency: 'BRL', tiers: [{ id: 'pro', name: 'Pro' }] }),
    });

    await expect(fetchLandingTiers()).rejects.toMatchObject({
      name: 'LandingApiError',
      status: 200,
      message: 'The server answer was not understood.',
    });

    respond({ ok: true, status: 200, json: async () => ['not', 'an', 'object'] });
    await expect(fetchLandingTiers()).rejects.toBeInstanceOf(LandingApiError);
  });
});

describe('fetchLegalDocument', () => {
  const payload = {
    version: 2,
    updatedAt: '2026-10-12',
    en: [{ heading: 'Terms', paragraphs: ['Be kind.'] }],
    pt: [{ heading: 'Termos', paragraphs: ['Seja gentil.'] }],
  };

  it('returns the visitor language sections', async () => {
    respond({ ok: true, status: 200, json: async () => payload });

    await expect(fetchLegalDocument('/api/keres-tos', 'en')).resolves.toEqual({
      version: 2,
      updatedAt: '2026-10-12',
      sections: [{ heading: 'Terms', paragraphs: ['Be kind.'] }],
    });
    await expect(fetchLegalDocument('/api/keres-privacy', 'pt-BR')).resolves.toEqual({
      version: 2,
      updatedAt: '2026-10-12',
      sections: [{ heading: 'Termos', paragraphs: ['Seja gentil.'] }],
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/keres-tos',
      expect.objectContaining({ headers: { accept: 'application/json' } }),
    );
  });

  it('answers null on a predated server or an unusable payload', async () => {
    respond({ ok: false, status: 404, json: async () => ({}) });
    await expect(fetchLegalDocument('/api/keres-tos', 'en')).resolves.toBeNull();

    respond({ ok: true, status: 200, json: async () => ({ version: 'two' }) });
    await expect(fetchLegalDocument('/api/keres-tos', 'en')).resolves.toBeNull();

    respond({ ok: true, status: 200, json: async () => ({ version: 2, en: [] }) });
    await expect(fetchLegalDocument('/api/keres-tos', 'en')).resolves.toEqual(null);

    respond({
      ok: true,
      status: 200,
      json: async () => ({ version: 2, en: [{ heading: 3, paragraphs: ['x'] }] }),
    });
    await expect(fetchLegalDocument('/api/keres-tos', 'en')).resolves.toBeNull();
  });

  it('refuses with the server message on a rejection', async () => {
    respond({ ok: false, status: 500, json: async () => ({ message: 'Down.' }) });

    await expect(fetchLegalDocument('/api/keres-privacy', 'en')).rejects.toMatchObject({
      name: 'LandingApiError',
      status: 500,
      message: 'Down.',
    });
  });
});

describe('sendContactMessage', () => {
  const message = { subject: 'Hi', body: 'Hello', contactEmail: 'a@b.co' };

  it('posts the message as JSON and returns the id', async () => {
    respond({ ok: true, status: 201, json: async () => ({ id: 'msg-1' }) });

    await expect(sendContactMessage(message)).resolves.toEqual({ id: 'msg-1' });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/public/contact',
      expect.objectContaining({ method: 'POST', body: JSON.stringify(message) }),
    );
  });

  it('refuses with the server message on a rejection', async () => {
    respond({ ok: false, status: 429, json: async () => ({ message: 'Slow down.' }) });

    await expect(sendContactMessage(message)).rejects.toMatchObject({
      name: 'LandingApiError',
      status: 429,
      message: 'Slow down.',
    });
  });

  it('refuses an answer without a string id', async () => {
    respond({ ok: true, status: 201, json: async () => ({ id: 42 }) });

    await expect(sendContactMessage(message)).rejects.toMatchObject({
      name: 'LandingApiError',
      message: 'The server answer was not understood.',
    });
  });
});

describe('fetchLandingNews', () => {
  const post = {
    id: '01ARZ3NDEKTSV4RRFFQ69G5F31',
    title: 'Hello',
    excerpt: 'Excerpt',
    isNsfw: false,
    publishedAt: '2026-10-12T00:00:00.000Z',
    updatedAt: '2026-10-12T00:00:00.000Z',
    isEdited: false,
    author: { username: 'ana', tag: 'admin', isAdmin: true },
    cover: null,
    referencedStory: null,
    reactions: { counts: { like: 2 }, total: 2 },
  };

  it('fills the reaction counts the server left out with zero', async () => {
    respond({
      ok: true,
      status: 200,
      json: async () => [post],
      headers: new Headers({ 'x-total-count': '9' }),
    } as Partial<Response> & { ok: boolean; status: number });

    const page = await fetchLandingNews(0, 10);

    expect(page.total).toBe(9);
    expect(page.items[0]?.reactions.counts).toEqual({
      like: 2,
      love: 0,
      fire: 0,
      applause: 0,
      wow: 0,
      joy: 0,
    });
  });

  it('refuses a post that is not the news contract', async () => {
    respond({
      ok: true,
      status: 200,
      json: async () => [{ ...post, isNsfw: 'no' }],
      headers: new Headers(),
    } as Partial<Response> & { ok: boolean; status: number });

    await expect(fetchLandingNews(0, 10)).rejects.toBeInstanceOf(LandingApiError);
  });
});

describe('fetchLandingNewsDetail', () => {
  it('refuses a detail without its body', async () => {
    const detail = {
      id: '01ARZ3NDEKTSV4RRFFQ69G5F31',
      title: 'Hello',
      excerpt: 'Excerpt',
      isNsfw: false,
      publishedAt: '2026-10-12T00:00:00.000Z',
      updatedAt: '2026-10-12T00:00:00.000Z',
      isEdited: false,
      author: { username: 'ana', tag: 'admin', isAdmin: true },
      cover: null,
      referencedStory: null,
      reactions: { counts: {}, total: 0 },
      attachments: [],
    };
    respond({ ok: true, status: 200, json: async () => detail });

    await expect(fetchLandingNewsDetail('post-1')).rejects.toMatchObject({
      name: 'LandingApiError',
      message: 'The server answer was not understood.',
    });
  });

  it('refuses the list and the detail with the server message on a rejection', async () => {
    respond({ ok: false, status: 500, json: async () => ({ message: 'Down.' }) });

    await expect(fetchLandingNews(0, 10)).rejects.toMatchObject({
      name: 'LandingApiError',
      status: 500,
      message: 'Down.',
    });
    await expect(fetchLandingNewsDetail('post-1')).rejects.toMatchObject({
      name: 'LandingApiError',
      status: 500,
      message: 'Down.',
    });
  });

  it('reads the login gate as open when the config cannot be read at all', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));

    await expect(fetchNewsTimelineLoginRequired()).resolves.toBe(false);
  });
});
