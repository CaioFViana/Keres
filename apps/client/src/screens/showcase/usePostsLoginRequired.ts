import { useEffect, useState } from 'react';
import { showcaseApiService, type ShowcaseSource } from '@/src/services/api/ShowcaseApiService';

/**
 * Whether this source's server requires a sign-in to read News and Timeline posts, as its
 * public config says. False while unknown, on older servers without the flag, and when the
 * config cannot be read: the server's own 401 stays the enforcement, this only steers the
 * surface away from a page that can only fail. Callers combine it with their own signed-in
 * check (see `timelineSourceSignedIn`).
 */
export function usePostsLoginRequired(source: ShowcaseSource | null | undefined): boolean {
  const [required, setRequired] = useState(false);

  useEffect(() => {
    if (!source) return undefined;
    let alive = true;
    void Promise.resolve()
      .then(() => showcaseApiService.getConfig(source))
      .then((config) => {
        if (alive) setRequired(config?.newsTimelineLoginRequired === true);
      })
      .catch(() => {
        if (alive) setRequired(false);
      });
    return () => {
      alive = false;
    };
  }, [source]);

  return source ? required : false;
}
