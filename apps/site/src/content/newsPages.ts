/**
 * The landing blog's addresses, on the server's own root: the list at `/news` and one official
 * post at `/news/:id`. The API answers both with the landing's single page, which reads its path
 * here - the same arrangement as the legal documents. Only the landing build has these pages;
 * the blog needs no router, so the match is a plain path check.
 */
export type NewsRoute = { kind: 'list' } | { kind: 'detail'; postId: string };

export const NEWS_PATH = '/news';

export const newsPath = (postId: string): string => `/news/${encodeURIComponent(postId)}`;

/** The blog page a path names, or null for any other page. A trailing slash names the same page. */
export function newsRouteOfPath(pathname: string): NewsRoute | null {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === NEWS_PATH) {
    return { kind: 'list' };
  }
  const detail = /^\/news\/([^/]+)$/.exec(clean);
  if (detail?.[1]) {
    try {
      return { kind: 'detail', postId: decodeURIComponent(detail[1]) };
    } catch {
      return { kind: 'detail', postId: detail[1] };
    }
  }
  return null;
}
