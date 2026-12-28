import { useEffect, useState } from 'react';
import { showcaseApiService, type ShowcaseSource } from '@/src/services/api/ShowcaseApiService';

/**
 * Whether this source's server has its showcase turned on, as its public config says.
 * False while unknown, when the config cannot be read, and when the server says off:
 * the server's own disabled showcase answers a browser navigation with a bare 404, so
 * callers gate any "open in the browser" action on this instead of offering a link
 * that can only fail. The config route answers while disabled by design.
 */
export function useShowcaseEnabled(source: ShowcaseSource | null | undefined): boolean {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    if (!source) return undefined;
    let alive = true;
    void Promise.resolve()
      .then(() => showcaseApiService.getConfig(source))
      .then((config) => {
        if (alive) setEnabled(config?.showcaseEnabled === true);
      })
      .catch(() => {
        if (alive) setEnabled(false);
      });
    return () => {
      alive = false;
    };
  }, [source]);

  return source ? enabled : false;
}
