import type { NewsPostPageQuery, NewsPostWriteInput, OwnNewsPost } from '@keres/shared';
import { isWebPlatform } from '@/src/utils/platform/clientFlavor';
import type { ServerSelect } from '@/src/db/schemas/servers';
import { createKeresAxiosInstance } from './apiClient';
import { authTokenManager } from '@/src/services/auth/AuthTokenManager';
import { mediaFileService } from '@/src/services/media/MediaFileService';

/** Where the picked images of a post being composed wait: the staging folder, until the upload. */
export interface StagedNewsImage {
  hash: string;
  mimeType: string;
  sizeBytes: number;
  fileName: string;
  /** The on-device copy the upload reads its bytes from. */
  localPath: string;
  /** What the picker handed over, for the preview while composing. */
  previewUri: string;
}

export interface OwnNewsPostPage {
  items: OwnNewsPost[];
  total: number;
}

/**
 * The account's own News/Timeline posts on one server, spoken to that server directly.
 *
 * Online-only by design, like the public profile: no local table, no sync engine. The client saves
 * a draft first, declares its images by hash, then uploads only the bytes the server does not have
 * yet - the same metadata-first flow the gallery uses for its blobs, without a story anywhere.
 */
export class NewsPostApiService {
  // Same reasoning as UserApiService: never reuse the shared client, which points at one server at
  // a time while these screens are opened per registered server.
  private clientFor(server: ServerSelect) {
    const client = createKeresAxiosInstance({ baseURL: server.url });
    client.setTokenProvider(authTokenManager);
    client.setActiveServer(server);
    return client;
  }

  async listMine(server: ServerSelect, query: NewsPostPageQuery): Promise<OwnNewsPostPage> {
    const { data } = await this.clientFor(server).get<OwnNewsPostPage>('/user/news-posts', {
      params: { limit: query.limit, offset: query.offset },
    });
    return data;
  }

  async getMine(server: ServerSelect, postId: string): Promise<OwnNewsPost> {
    const { data } = await this.clientFor(server).get<OwnNewsPost>(
      `/user/news-posts/${encodeURIComponent(postId)}`,
    );
    return data;
  }

  async create(server: ServerSelect, input: NewsPostWriteInput): Promise<OwnNewsPost> {
    const { data } = await this.clientFor(server).post<OwnNewsPost>('/user/news-posts', input);
    return data;
  }

  async update(
    server: ServerSelect,
    postId: string,
    input: NewsPostWriteInput,
  ): Promise<OwnNewsPost> {
    const { data } = await this.clientFor(server).put<OwnNewsPost>(
      `/user/news-posts/${encodeURIComponent(postId)}`,
      input,
    );
    return data;
  }

  async publish(server: ServerSelect, postId: string): Promise<OwnNewsPost> {
    const { data } = await this.clientFor(server).post<OwnNewsPost>(
      `/user/news-posts/${encodeURIComponent(postId)}/publish`,
    );
    return data;
  }

  async remove(server: ServerSelect, postId: string): Promise<void> {
    await this.clientFor(server).delete(`/user/news-posts/${encodeURIComponent(postId)}`);
  }

  /** Which of the declared hashes the server already holds, so the composer uploads only the rest. */
  async blobStatus(
    server: ServerSelect,
    postId: string,
    hashes: string[],
  ): Promise<{ present: string[]; missing: string[] }> {
    const { data } = await this.clientFor(server).post<{ present: string[]; missing: string[] }>(
      `/user/news-posts/${encodeURIComponent(postId)}/blobs/status`,
      { hashes },
    );
    return data;
  }

  /**
   * Uploads one staged image's bytes under its hash. On the web the form needs a real Blob read
   * from the staging store; on native it takes the device file's `{uri, name, type}` as-is.
   */
  async uploadImage(server: ServerSelect, postId: string, image: StagedNewsImage): Promise<void> {
    const form = new FormData();
    if (isWebPlatform()) {
      const bytes = await mediaFileService.readBytes(image.localPath);
      form.append('file', new Blob([bytes as BlobPart], { type: image.mimeType }), image.fileName);
    } else {
      form.append('file', {
        uri: image.localPath,
        name: image.fileName,
        type: image.mimeType,
      } as unknown as Blob);
    }
    form.append('mimeType', image.mimeType);
    await this.clientFor(server).post(
      `/user/news-posts/${encodeURIComponent(postId)}/blobs/${encodeURIComponent(image.hash)}`,
      form,
      { headers: { 'Content-Type': 'multipart/form-data' } },
    );
  }
}

export const newsPostApiService = new NewsPostApiService();
