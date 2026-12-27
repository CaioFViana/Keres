import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { createVideoPlayer, type VideoPlayer } from 'expo-video';
import * as webMediaStore from '@/src/services/platform-web/webMediaStore';
import {
  captureImageThumbnail,
  wantsImageThumbnail,
} from '@/src/services/platform-web/webImageThumbnail';
import { captureVideoThumbnail } from '@/src/services/platform-web/webVideoThumbnail';
import {
  ensureDirectory,
  isWeb,
  storyMediaDirectory,
  webThumbnailRelativePath,
} from '@/src/services/media/mediaStoragePaths';
import { decodeFileUriOnce } from '@/src/utils/platform/fileUri';
import { logger } from '@/src/utils/logging/logger';

/** The second of the video the grid thumbnail is taken from. */
const VIDEO_THUMBNAIL_TIME_SECONDS = 1;
/** Grid cells are small; anything bigger wastes disk and decode time. */
const VIDEO_THUMBNAIL_MAX_WIDTH = 480;
/** JPEG quality of the persisted thumbnail. */
const VIDEO_THUMBNAIL_JPEG_QUALITY = 0.6;

/**
 * The web counterpart of the native extraction below: the stored bytes are resolved to a
 * `blob:` URL, a frame is captured from it, and the frame is written back to the store under
 * the thumbnail address. `writeBytes` overwrites, so regenerating needs no prior delete.
 */
export async function generateWebVideoThumbnail(
  storyId: string,
  hash: string,
  videoUri: string,
): Promise<string | undefined> {
  try {
    const blobUrl = await webMediaStore.resolveBlobUri(videoUri);
    const frame = await captureVideoThumbnail(blobUrl);
    if (!frame) {
      return undefined;
    }
    const thumbnailRelativePath = webThumbnailRelativePath(storyId, hash);
    await webMediaStore.writeBytes(thumbnailRelativePath, frame);
    return webMediaStore.DESKTOP_MEDIA_URI_PREFIX + thumbnailRelativePath;
  } catch (error) {
    logger.warn('Could not generate video thumbnail:', error);
    return undefined;
  }
}

/**
 * The thumbnail of a picture on web, written beside it. `undefined` when the picture needs none (it is small, or of a
 * format a canvas cannot redraw) or the browser cannot make one: the list then shows the picture itself.
 */
export async function generateWebImageThumbnail(
  storyId: string,
  hash: string,
  source: Blob,
): Promise<string | undefined> {
  try {
    const bytes = await captureImageThumbnail(source);
    if (!bytes) {
      return undefined;
    }
    const thumbnailRelativePath = webThumbnailRelativePath(storyId, hash);
    await webMediaStore.writeBytes(thumbnailRelativePath, bytes);
    return webMediaStore.DESKTOP_MEDIA_URI_PREFIX + thumbnailRelativePath;
  } catch (error) {
    logger.warn('Could not generate picture thumbnail:', error);
    return undefined;
  }
}

/** Pictures with no thumbnail to make (small ones, or ones that failed), so a list does not ask again this session. */
const pictureWithoutThumbnail = new Set<string>();
/**
 * Backfilled thumbnails are made one at a time: each one decodes a picture at full size, and a grid of forty photos
 * asking at once would put forty full decodes in memory together.
 */
let thumbnailQueue: Promise<unknown> = Promise.resolve();

/**
 * The thumbnail of a picture already stored on web, made now when it is missing (pictures imported before thumbnails
 * existed, or downloaded from a server). `undefined` when there is none to make - the caller shows the picture. Native
 * builds never need it: the image component there decodes to the size it is shown at.
 */
export async function ensureWebImageThumbnail(
  storyId: string,
  hash: string,
  localPath: string,
  mimeType: string,
): Promise<string | undefined> {
  if (!isWeb || !localPath.startsWith(webMediaStore.DESKTOP_MEDIA_URI_PREFIX)) {
    return undefined;
  }
  const thumbnailRelativePath = webThumbnailRelativePath(storyId, hash);
  if (webMediaStore.existsSync(thumbnailRelativePath)) {
    return webMediaStore.DESKTOP_MEDIA_URI_PREFIX + thumbnailRelativePath;
  }
  const key = `${storyId}/${hash}`;
  if (pictureWithoutThumbnail.has(key)) {
    return undefined;
  }
  const made = thumbnailQueue.then(async () => {
    // Another request for the same picture may have finished while this one waited.
    if (webMediaStore.existsSync(thumbnailRelativePath)) {
      return webMediaStore.DESKTOP_MEDIA_URI_PREFIX + thumbnailRelativePath;
    }
    try {
      const source = await webMediaStore.readBlob(
        localPath.slice(webMediaStore.DESKTOP_MEDIA_URI_PREFIX.length),
      );
      const thumbnail = wantsImageThumbnail(mimeType, source.size)
        ? await generateWebImageThumbnail(storyId, hash, source)
        : undefined;
      if (!thumbnail) {
        pictureWithoutThumbnail.add(key);
      }
      return thumbnail;
    } catch {
      pictureWithoutThumbnail.add(key);
      return undefined;
    }
  });
  thumbnailQueue = made.catch(() => undefined);
  return made;
}

/**
 * Extracts a frame from the video and writes it beside the medium, with the same hash address.
 *
 * Generated once and persisted (instead of recomputed on every display) because extracting a
 * frame is expensive enough to stall the scrolling if it happened per grid cell on every
 * render. `expo-video` only hands back a reference to a native image, not a file, so the frame
 * is rendered to the cache through `expo-image-manipulator` before it is persisted.
 *
 * The player is created and released inside this function because extraction happens in services
 * (import, sync), outside any component that could own a `useVideoPlayer` hook.
 *
 * A failure here does not stop the medium existing - a video with no thumbnail still plays, it just
 * shows the generic icon in the list.
 */
export async function generateVideoThumbnail(
  storyId: string,
  hash: string,
  videoUri: string,
): Promise<string | undefined> {
  // `expo-video` throws `not supported on Web yet`, so frame extraction on desktop goes through
  // a `<video>` element instead (see `generateWebVideoThumbnail`).
  if (isWeb) {
    return generateWebVideoThumbnail(storyId, hash, videoUri);
  }
  let player: VideoPlayer | undefined;
  try {
    player = createVideoPlayer(decodeFileUriOnce(videoUri));
    const [first] = await player.generateThumbnailsAsync(VIDEO_THUMBNAIL_TIME_SECONDS, {
      maxWidth: VIDEO_THUMBNAIL_MAX_WIDTH,
    });
    // iOS answers with an empty list when the player has nothing loaded yet instead of throwing.
    if (!first) {
      return undefined;
    }
    const rendered = await ImageManipulator.manipulate(first).renderAsync();
    const saved = await rendered.saveAsync({
      format: SaveFormat.JPEG,
      compress: VIDEO_THUMBNAIL_JPEG_QUALITY,
    });
    const directory = ensureDirectory(storyMediaDirectory(storyId));
    const destination = new File(directory, `${hash}_thumb.jpg`);
    if (destination.exists) {
      destination.delete();
    }
    await new File(saved.uri).copy(destination);
    return destination.uri;
  } catch (error) {
    logger.warn('Could not generate video thumbnail:', error);
    return undefined;
  } finally {
    player?.release();
  }
}
