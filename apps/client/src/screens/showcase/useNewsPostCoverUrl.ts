import type { NewsPostSummary } from '@keres/shared';
import { useEffect, useState } from 'react';
import { isWebPlatform } from '@/src/utils/platform/clientFlavor';
import {
  showcaseApiService,
  showcasePostMediaUrl,
  type ShowcaseSource,
} from '@/src/services/api/ShowcaseApiService';
import { usePostsLoginRequired } from './usePostsLoginRequired';

/**
 * The address a post's cover is drawn from, resolved where fetching belongs - the screen layer,
 * not the row that only draws it. A safe post's image loads straight from its address. An
 * adults-only post's needs the viewer's credentials, which an image component cannot send on the
 * web, so it is fetched and drawn from a local object URL instead, revoked when the row goes
 * away; on native it stays undrawn and the row shows its placeholder, as it did in the row.
 * A server whose posts require a sign-in needs those credentials for every cover too, so its
 * covers take the fetched path as well (a signed-out reader never gets this far: the feed
 * itself is gated).
 */
export function useNewsPostCoverUrl(source: ShowcaseSource, post: NewsPostSummary): string | null {
  const cover = post.cover;
  const loginRequired = usePostsLoginRequired(source);
  const needsSession = post.isNsfw || loginRequired;
  const [nsfwCoverUrl, setNsfwCoverUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!cover || !needsSession || !isWebPlatform()) return undefined;
    let alive = true;
    let created: string | null = null;
    void showcaseApiService.fetchPostImageObjectUrl(source, post.id, cover.hash).then((url) => {
      if (!alive) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      created = url;
      setNsfwCoverUrl(url);
    });
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [source, post.id, needsSession, cover]);

  if (!cover) return null;
  if (needsSession) return isWebPlatform() ? nsfwCoverUrl : null;
  return showcasePostMediaUrl(source, post.id, cover.hash);
}
