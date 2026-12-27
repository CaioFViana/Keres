import type {
  AdminNewsPost,
  AdminNewsPostListQuery,
  NewsPostWriteInput,
  OwnNewsPost,
} from '@keres/shared';
import { apiClient, assertSafePathSegment } from './apiClient';

/** The panel's filters over both collections; the server fills in whatever is left out. */
export type NewsPostListFilters = Partial<AdminNewsPostListQuery>;

export interface AdminNewsPostPage {
  items: AdminNewsPost[];
  total: number;
}

export const NewsPostsApiService = {
  async list(filters: NewsPostListFilters): Promise<AdminNewsPostPage> {
    const { data } = await apiClient.get('/admin/news-posts', { params: filters });
    return data;
  },
  async get(id: string): Promise<AdminNewsPost> {
    const safeId = assertSafePathSegment(id);
    const { data } = await apiClient.get(`/admin/news-posts/${safeId}`);
    return data;
  },
  /** Official posts only: a user post is moderated here, never edited. */
  async create(input: NewsPostWriteInput): Promise<OwnNewsPost> {
    const { data } = await apiClient.post('/admin/news-posts', input);
    return data;
  },
  async update(id: string, input: NewsPostWriteInput): Promise<OwnNewsPost> {
    const safeId = assertSafePathSegment(id);
    const { data } = await apiClient.put(`/admin/news-posts/${safeId}`, input);
    return data;
  },
  async publish(id: string): Promise<AdminNewsPost> {
    const safeId = assertSafePathSegment(id);
    const { data } = await apiClient.post(`/admin/news-posts/${safeId}/publish`);
    return data;
  },
  async setHidden(id: string, hidden: boolean): Promise<AdminNewsPost> {
    const safeId = assertSafePathSegment(id);
    const { data } = await apiClient.patch(`/admin/news-posts/${safeId}/moderation`, { hidden });
    return data;
  },
  async remove(id: string): Promise<void> {
    const safeId = assertSafePathSegment(id);
    await apiClient.delete(`/admin/news-posts/${safeId}`);
  },
  /** Whether the server already holds bytes for the declared images. */
  async status(id: string, hashes: string[]): Promise<{ present: string[]; missing: string[] }> {
    const safeId = assertSafePathSegment(id);
    const { data } = await apiClient.post(`/admin/news-posts/${safeId}/blobs/status`, { hashes });
    return data;
  },
  async upload(id: string, hash: string, file: File): Promise<void> {
    const safeId = assertSafePathSegment(id);
    const form = new FormData();
    form.append('file', file);
    form.append('mimeType', file.type);
    await apiClient.post(`/admin/news-posts/${safeId}/blobs/${assertSafePathSegment(hash)}`, form);
  },
};
