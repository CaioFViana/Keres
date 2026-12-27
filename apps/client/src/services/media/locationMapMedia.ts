import { Image } from 'react-native';
import { isWebPlatform } from '@/src/utils/platform/clientFlavor';
import {
  DESKTOP_MEDIA_URI_PREFIX,
  resolveBlobUri,
} from '@/src/services/platform-web/webMediaStore';

/** Resolves a media path into something `Image.getSize` can read (blob URI on web). */
export async function resolveImagePath(localPath: string): Promise<string> {
  if (isWebPlatform() && localPath.startsWith(DESKTOP_MEDIA_URI_PREFIX)) {
    return resolveBlobUri(localPath);
  }
  return localPath;
}

/** Natural pixel size of a media file, so an image base keeps its real aspect ratio. */
export function imageSizeOf(localPath: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    resolveImagePath(localPath)
      .then((uri) => {
        Image.getSize(uri, (width, height) => resolve({ width, height }), reject);
      })
      .catch(reject);
  });
}
