import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('@/api/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/apiClient')>();
  return { ...actual, apiClient: mocks };
});

import { NewsPostsApiService } from '@/api/NewsPostsApiService';

/**
 * The panel's map between screen and route for News and Timeline posts: the verb and URL of each
 * action, the unwrapping of `data`, and the multipart shape of an image upload.
 */
beforeEach(() => {
  vi.clearAllMocks();
  for (const method of [mocks.get, mocks.post, mocks.put, mocks.patch, mocks.delete]) {
    method.mockResolvedValue({ data: { ok: true } });
  }
});

describe('NewsPostsApiService', () => {
  it('lists the panel posts passing the filters as query parameters', async () => {
    mocks.get.mockResolvedValue({ data: { items: [], total: 0 } });
    const filters = { kind: 'official' as const, status: 'draft' as const, q: 'ana' };

    const result = await NewsPostsApiService.list(filters);

    expect(mocks.get).toHaveBeenCalledWith('/admin/news-posts', { params: filters });
    expect(result).toEqual({ items: [], total: 0 });
  });

  it('reads one post by id', async () => {
    await NewsPostsApiService.get('post-1');

    expect(mocks.get).toHaveBeenCalledWith('/admin/news-posts/post-1');
  });

  it('creates an official post with the form payload as the body', async () => {
    const input = {
      title: 'News',
      body: 'Text',
      referencedStoryId: null,
      isNsfw: false,
      attachments: [],
    };

    await NewsPostsApiService.create(input);

    expect(mocks.post).toHaveBeenCalledWith('/admin/news-posts', input);
  });

  it('updates a post with PUT, not POST', async () => {
    const input = { title: 'News 2' } as never;

    await NewsPostsApiService.update('post-1', input);

    expect(mocks.put).toHaveBeenCalledWith('/admin/news-posts/post-1', input);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('publishes through the publish sub-resource', async () => {
    await NewsPostsApiService.publish('post-1');

    expect(mocks.post).toHaveBeenCalledWith('/admin/news-posts/post-1/publish');
  });

  it('hides and restores through PATCH on the moderation sub-resource', async () => {
    await NewsPostsApiService.setHidden('post-1', true);
    await NewsPostsApiService.setHidden('post-1', false);

    expect(mocks.patch).toHaveBeenCalledWith('/admin/news-posts/post-1/moderation', {
      hidden: true,
    });
    expect(mocks.patch).toHaveBeenCalledWith('/admin/news-posts/post-1/moderation', {
      hidden: false,
    });
  });

  it('deletes a post through DELETE on the resource', async () => {
    await NewsPostsApiService.remove('post-1');

    expect(mocks.delete).toHaveBeenCalledWith('/admin/news-posts/post-1');
  });

  it('asks which declared images the server already holds', async () => {
    mocks.post.mockResolvedValue({ data: { present: ['h1'], missing: ['h2'] } });

    const result = await NewsPostsApiService.status('post-1', ['h1', 'h2']);

    expect(mocks.post).toHaveBeenCalledWith('/admin/news-posts/post-1/blobs/status', {
      hashes: ['h1', 'h2'],
    });
    expect(result).toEqual({ present: ['h1'], missing: ['h2'] });
  });

  it('uploads one image as multipart with its declared mime type', async () => {
    const file = new File(['bytes'], 'cover.png', { type: 'image/png' });

    await NewsPostsApiService.upload('post-1', 'hash-1', file);

    const [url, form] = mocks.post.mock.calls[0] as [string, FormData];
    expect(url).toBe('/admin/news-posts/post-1/blobs/hash-1');
    expect(form.get('file')).toBe(file);
    expect(form.get('mimeType')).toBe('image/png');
  });
});
