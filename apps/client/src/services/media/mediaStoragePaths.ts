import { extensionForMimeType } from '@keres/shared';
import { Directory, Paths } from 'expo-file-system';
import { isWebPlatform } from '@/src/utils/platform/clientFlavor';

/** Whether this build stores media through the web store instead of the file system. */
export const isWeb = isWebPlatform();

/** The on-disk path (without the `desktop-media:` prefix) where this medium lives, in webMediaStore's convention. */
export function webMediaRelativePath(storyId: string, hash: string, mimeType: string): string {
  return `media/${storyId}/${hash}.${extensionForMimeType(mimeType)}`;
}

export function webThumbnailRelativePath(storyId: string, hash: string): string {
  return `media/${storyId}/${hash}_thumb.jpg`;
}

export function storyMediaDirectory(storyId: string): Directory {
  // Keep the spelling `Paths.document` arrives with: inside Expo Go it is percent-encoded
  // and the permission scope only accepts that form, so decoding here breaks creation with
  // a missing-WRITE-permission rejection. See `decodeFileUriOnce`.
  return new Directory(Paths.document, 'media', storyId);
}

export function ensureDirectory(directory: Directory): Directory {
  if (!directory.exists) {
    directory.create({ intermediates: true, idempotent: true });
  }
  return directory;
}
