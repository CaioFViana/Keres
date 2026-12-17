import { useEffect, useState } from 'react';
import { isWebPlatform } from '@/src/utils/platform/clientFlavor';
import {
  DESKTOP_MEDIA_URI_PREFIX,
  resolveBlobUri,
} from '@/src/services/platform-web/webMediaStore';
import { logger } from '@/src/utils/logging/logger';

/**
 * Resolves a media `localPath`/`thumbnailPath` into something `<Image>`/`<video>`/`<audio>` can load.
 *
 * Native: the stored value is already a direct `file://`, returned unchanged. Web: the stored value is
 * a stable path on disk (`desktop-media:media/...` - see MediaFileService.ts), which is not directly
 * loadable; it has to become a `blob:` URL first, which can only happen asynchronously (reading the
 * file through the main process's IPC). That is why the hook starts at `null` (still resolving) until
 * the effect completes.
 */
function passThroughMediaPath(path: string): string | null {
  if (!isWebPlatform() || !path.startsWith(DESKTOP_MEDIA_URI_PREFIX)) {
    return path;
  }
  return null;
}

export function useResolvedMediaUri(path: string | null | undefined): string | null {
  const [resolved, setResolved] = useState<string | null>(() =>
    path ? passThroughMediaPath(path) : null,
  );

  const [prevPath, setPrevPath] = useState(path);
  if (path !== prevPath) {
    setPrevPath(path);
    setResolved(path ? passThroughMediaPath(path) : null);
  }

  useEffect(() => {
    if (!path || passThroughMediaPath(path) !== null) {
      return;
    }

    let cancelled = false;
    resolveBlobUri(path)
      .then((blobUri) => {
        if (!cancelled) {
          setResolved(blobUri);
        }
      })
      .catch((error) => {
        logger.warn('useResolvedMediaUri: failed to resolve', path, error);
        if (!cancelled) {
          setResolved(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [path]);

  return resolved;
}
