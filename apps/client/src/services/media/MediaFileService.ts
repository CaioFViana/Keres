import type { MediaType } from '@keres/shared';
import {
  DOCUMENT_PICKER_MIME_FILTERS,
  extensionForMimeType,
  MEDIA_PICKER_MIME_FILTERS,
  mediaTypeForMimeType,
} from '@keres/shared';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import SparkMD5 from 'spark-md5';
import * as webMediaStore from '@/src/services/platform-web/webMediaStore';
import { wantsImageThumbnail } from '@/src/services/platform-web/webImageThumbnail';
import {
  legacyMd5,
  resolveMimeType,
  sniffAssetMimeType,
} from '@/src/services/media/mediaMimeSniffing';
import {
  ensureDirectory,
  isWeb,
  storyMediaDirectory,
  webMediaRelativePath,
  webThumbnailRelativePath,
} from '@/src/services/media/mediaStoragePaths';
import {
  ensureWebImageThumbnail,
  generateVideoThumbnail as generateStoredVideoThumbnail,
  generateWebImageThumbnail,
} from '@/src/services/media/mediaThumbnails';
import { logger } from '@/src/utils/logging/logger';

/**
 * Media files on the device.
 *
 * The files live in `<documents>/media/<storyId>/<hash>.<ext>`. The name comes from the content
 * and not from the original name for two reasons: two identical files take up a single space, and
 * the same address holds here and on the server, which does away with keeping any mapping
 * between the local path and the remote one.
 *
 * `documents` and not `cache`: the system may empty the cache at any moment, and media
 * not yet synchronized would have no way of being recovered.
 *
 * The path conventions live in `mediaStoragePaths.ts`, mime detection in `mediaMimeSniffing.ts`
 * and thumbnail generation in `mediaThumbnails.ts`; this module is the service the app calls.
 */

/** A medium chosen by the person, already copied into the application's storage. */
export interface ImportedMedia {
  mediaType: MediaType;
  mimeType: string;
  fileName: string;
  hash: string;
  sizeBytes: number;
  localPath: string;
  /** Video only; see `mediaFileService.thumbnailPathFor`. */
  thumbnailPath?: string;
}

export class UnsupportedMediaError extends Error {
  constructor(
    public readonly mimeType: string | undefined,
    public readonly fileName: string,
  ) {
    super(`Unsupported media type "${mimeType ?? 'unknown'}" for file "${fileName}".`);
    this.name = 'UnsupportedMediaError';
  }
}

export const mediaFileService = {
  /** The path where this medium's file lives (or would live) on this device. */
  localPathFor(storyId: string, hash: string, mimeType: string): string {
    if (isWeb) {
      return webMediaStore.DESKTOP_MEDIA_URI_PREFIX + webMediaRelativePath(storyId, hash, mimeType);
    }
    return new File(storyMediaDirectory(storyId), `${hash}.${extensionForMimeType(mimeType)}`).uri;
  },

  /** The path where this video's thumbnail would live on this device. */
  thumbnailPathFor(storyId: string, hash: string): string {
    if (isWeb) {
      return webMediaStore.DESKTOP_MEDIA_URI_PREFIX + webThumbnailRelativePath(storyId, hash);
    }
    return new File(storyMediaDirectory(storyId), `${hash}_thumb.jpg`).uri;
  },

  /**
   * Generates (or regenerates) the thumbnail of a video already present on the device.
   *
   * Used both when importing and after a download from the server - in both
   * cases the video file is already local, only the extracted frame is missing.
   */
  async generateVideoThumbnail(
    storyId: string,
    hash: string,
    videoUri: string,
  ): Promise<string | undefined> {
    return generateStoredVideoThumbnail(storyId, hash, videoUri);
  },

  /**
   * The thumbnail of a picture already stored on web, made now when it is missing (pictures imported before thumbnails
   * existed, or downloaded from a server). `undefined` when there is none to make - the caller shows the picture. Native
   * builds never need it: the image component there decodes to the size it is shown at.
   */
  async ensureImageThumbnail(
    storyId: string,
    hash: string,
    localPath: string,
    mimeType: string,
  ): Promise<string | undefined> {
    return ensureWebImageThumbnail(storyId, hash, localPath, mimeType);
  },

  exists(localPath: string | null | undefined): boolean {
    if (!localPath) {
      return false;
    }
    if (isWeb) {
      return (
        localPath.startsWith(webMediaStore.DESKTOP_MEDIA_URI_PREFIX) &&
        webMediaStore.existsSync(localPath.slice(webMediaStore.DESKTOP_MEDIA_URI_PREFIX.length))
      );
    }
    try {
      return new File(localPath).exists;
    } catch {
      // A path written by an earlier installation may not even be valid today; treating it
      // as absent makes the download happen, which is the correct recovery.
      return false;
    }
  },

  /**
   * Abre o seletor do sistema restrito aos formatos suportados.
   *
   * `copyToCacheDirectory` stays false on purpose: the staged copy lands in the host app's
   * global cache directory, outside the experience sandbox, and inside Expo Go both
   * file-system modules refuse to read it back ("isn't readable") - every mobile import
   * failed on the hash, then on the copy. With the flag off the picker hands over the
   * provider's `content://` URI instead, which both modules let through by design, and the
   * import copies the bytes into the story folder immediately, so the transient provider
   * grant is enough. (On iOS the picker still hands over an app-container file URL either way.)
   *
   * Devolve `null` se a pessoa cancelar.
   */
  async pick(): Promise<DocumentPicker.DocumentPickerAsset[] | null> {
    const result = await DocumentPicker.getDocumentAsync({
      type: [...MEDIA_PICKER_MIME_FILTERS],
      copyToCacheDirectory: false,
      multiple: true,
    });

    if (result.canceled || !result.assets || result.assets.length === 0) {
      return null;
    }
    return result.assets;
  },

  /** The system picker for pictures only, one or several - what a page of a comic is made of. */
  async pickImages(): Promise<DocumentPicker.DocumentPickerAsset[] | null> {
    const result = await DocumentPicker.getDocumentAsync({
      type: 'image/*',
      // Off for the same sandbox reason as `pick()`.
      copyToCacheDirectory: false,
      multiple: true,
    });

    if (result.canceled || !result.assets || result.assets.length === 0) {
      return null;
    }
    return result.assets;
  },

  async pickDocuments(): Promise<DocumentPicker.DocumentPickerAsset[] | null> {
    const result = await DocumentPicker.getDocumentAsync({
      type: [...DOCUMENT_PICKER_MIME_FILTERS],
      // Off for the same sandbox reason as `pick()` (see above): the staged copy is unreadable.
      copyToCacheDirectory: false,
      multiple: true,
    });

    if (result.canceled || !result.assets || result.assets.length === 0) {
      return null;
    }
    return result.assets;
  },

  /**
   * Copies the chosen file into the application's storage and computes the hash.
   *
   * The hash is `expo-file-system`'s native MD5 - it is the only digest it computes, and
   * doing SHA-256 in JS over a video would freeze the interface. It serves as an address and for
   * change detection; the server recomputes the hash of the bytes it receives, so this is not
   * a security guarantee that depends on the client.
   */
  async importAsset(
    storyId: string,
    asset: DocumentPicker.DocumentPickerAsset,
  ): Promise<ImportedMedia> {
    let mimeType = resolveMimeType(asset);
    if (!mimeType) {
      // The picker does not always report a mime type (Android answers null for providers it
      // does not recognize) and names can arrive without an extension - the content itself is
      // the last resort before giving up on the file.
      mimeType = await sniffAssetMimeType(asset);
    }
    const mediaType = mediaTypeForMimeType(mimeType);

    if (!mimeType || !mediaType) {
      throw new UnsupportedMediaError(asset.mimeType, asset.name || 'unknown');
    }

    if (isWeb) {
      // The web picker (expo-document-picker) hands over the chosen Blob itself in
      // `asset.file` - there is no native file system path to copy from.
      if (!asset.file) {
        throw new Error(`No file data available for "${asset.name}".`);
      }
      // The chosen file is hashed and stored as a Blob, a few megabytes at a time: a long video is never copied into
      // memory whole.
      const chosen = asset.file;
      const hash = await webMediaStore.md5OfBlob(chosen);
      const relativePath = webMediaRelativePath(storyId, hash, mimeType);

      // If it already exists, the bytes are the same by definition of the addressing: rewriting would only
      // waste time and I/O.
      if (!webMediaStore.existsSync(relativePath)) {
        await webMediaStore.writeBlob(relativePath, chosen);
      }

      const localPath = webMediaStore.DESKTOP_MEDIA_URI_PREFIX + relativePath;
      let thumbnailPath: string | undefined;
      if (mediaType === 'video') {
        thumbnailPath = await generateStoredVideoThumbnail(storyId, hash, localPath);
      } else if (mediaType === 'image' && wantsImageThumbnail(mimeType, chosen.size)) {
        thumbnailPath = await generateWebImageThumbnail(storyId, hash, chosen);
      }

      return {
        mediaType,
        mimeType,
        fileName: asset.name || `${hash}.${extensionForMimeType(mimeType)}`,
        hash,
        sizeBytes: asset.size ?? chosen.size,
        localPath,
        thumbnailPath,
      };
    }

    const source = new File(asset.uri);
    // The picked URI belongs to the provider (`content://` on Android, an app-container file
    // on iOS), not to the story folder - either file-system module can fail reading it
    // (a lost grant, a dead provider, a cloud timeout), so the hash and the copy each retry
    // through the other module before the import gives up. Files the app owns (the story
    // folder) never need the retry.
    let hash: string | null | undefined = source.md5;
    let copyWithLegacy = false;
    if (!hash) {
      copyWithLegacy = true;
      hash = await legacyMd5(asset.uri);
    }
    if (!hash) {
      throw new Error(`Could not compute a content hash for "${asset.name}".`);
    }

    const directory = ensureDirectory(storyMediaDirectory(storyId));
    const destination = new File(directory, `${hash}.${extensionForMimeType(mimeType)}`);

    // If it already exists, the bytes are the same by definition of the addressing: re-copying would only
    // waste time and I/O.
    if (!destination.exists) {
      if (copyWithLegacy) {
        await LegacyFileSystem.copyAsync({ from: asset.uri, to: destination.uri });
      } else {
        try {
          await source.copy(destination);
        } catch {
          await LegacyFileSystem.copyAsync({ from: asset.uri, to: destination.uri });
        }
      }
    }

    const thumbnailPath =
      mediaType === 'video'
        ? await generateStoredVideoThumbnail(storyId, hash, destination.uri)
        : undefined;

    return {
      mediaType,
      mimeType,
      fileName: asset.name || destination.name,
      hash,
      sizeBytes: asset.size ?? destination.size ?? 0,
      localPath: destination.uri,
      thumbnailPath,
    };
  },

  /**
   * Stores bytes the app itself produced (a sketch snapshot) at the content address, so
   * identical drawings share one file exactly like identical imports do. Returns the
   * local path, hash and size for the gallery row. The hash is SparkMD5 over a copy:
   * uniform on every platform, independent of the file provider.
   */
  async saveSnapshot(
    storyId: string,
    mimeType: string,
    bytes: Uint8Array,
  ): Promise<{ localPath: string; hash: string; sizeBytes: number }> {
    const copy = bytes.slice();
    const hash = SparkMD5.ArrayBuffer.hash(
      copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength),
    );
    if (isWeb) {
      const relativePath = webMediaRelativePath(storyId, hash, mimeType);
      if (!webMediaStore.existsSync(relativePath)) {
        await webMediaStore.writeBytes(relativePath, bytes);
      }
      return {
        localPath: webMediaStore.DESKTOP_MEDIA_URI_PREFIX + relativePath,
        hash,
        sizeBytes: bytes.length,
      };
    }
    const directory = ensureDirectory(storyMediaDirectory(storyId));
    const destination = new File(directory, `${hash}.${extensionForMimeType(mimeType)}`);
    if (!destination.exists) {
      destination.create();
      await destination.write(bytes);
    }
    return { localPath: destination.uri, hash, sizeBytes: bytes.length };
  },

  /** Writes bytes coming from the server to the local address corresponding to the hash. */
  async writeDownloaded(
    storyId: string,
    hash: string,
    mimeType: string,
    bytes: Uint8Array,
  ): Promise<string> {
    if (isWeb) {
      const relativePath = webMediaRelativePath(storyId, hash, mimeType);
      await webMediaStore.writeBytes(relativePath, bytes);
      return webMediaStore.DESKTOP_MEDIA_URI_PREFIX + relativePath;
    }

    const directory = ensureDirectory(storyMediaDirectory(storyId));
    const destination = new File(directory, `${hash}.${extensionForMimeType(mimeType)}`);

    if (destination.exists) {
      destination.delete();
    }
    destination.create();
    await destination.write(bytes);

    return destination.uri;
  },

  /**
   * The MD5 of a file already on the device, or null when it cannot be read. Used to verify a
   * download before trusting it: on Android a failed download leaves a truncated file behind, and
   * without this check the next cycle would adopt it as complete.
   */
  async md5OfLocalFile(localPath: string): Promise<string | null> {
    if (isWeb) {
      try {
        if (!localPath.startsWith(webMediaStore.DESKTOP_MEDIA_URI_PREFIX)) {
          return null;
        }
        return await webMediaStore.md5OfBlob(
          await webMediaStore.readBlob(
            localPath.slice(webMediaStore.DESKTOP_MEDIA_URI_PREFIX.length),
          ),
        );
      } catch {
        return null;
      }
    }
    try {
      return new File(localPath).md5 ?? null;
    } catch {
      return null;
    }
  },

  /** Reads back the bytes of an already local file (used when uploading to the server). */
  async readBytes(localPath: string): Promise<Uint8Array> {
    if (isWeb) {
      if (!localPath.startsWith(webMediaStore.DESKTOP_MEDIA_URI_PREFIX)) {
        throw new Error(`Not a web media path: "${localPath}".`);
      }
      return webMediaStore.readBytes(
        localPath.slice(webMediaStore.DESKTOP_MEDIA_URI_PREFIX.length),
      );
    }
    return new File(localPath).bytes();
  },

  /** The destination to pass to a direct download (`File.downloadFileAsync`) - native only, see MediaSyncService. */
  destinationFor(storyId: string, hash: string, mimeType: string): File {
    const directory = ensureDirectory(storyMediaDirectory(storyId));
    return new File(directory, `${hash}.${extensionForMimeType(mimeType)}`);
  },

  deleteLocal(localPath: string | null | undefined): void {
    if (!localPath) {
      return;
    }
    if (isWeb) {
      if (localPath.startsWith(webMediaStore.DESKTOP_MEDIA_URI_PREFIX)) {
        const relativePath = localPath.slice(webMediaStore.DESKTOP_MEDIA_URI_PREFIX.length);
        webMediaStore
          .deleteFile(relativePath)
          .catch((error) => logger.warn('Could not delete local media file:', localPath, error));
        // `media/<story>/<hash>.<ext>` has its thumbnail at `media/<story>/<hash>_thumb.jpg`; there is none
        // for most files, so a missing one is the normal case.
        const thumbnailRelativePath = relativePath.replace(/\.[^./]+$/, '_thumb.jpg');
        if (
          thumbnailRelativePath !== relativePath &&
          webMediaStore.existsSync(thumbnailRelativePath)
        ) {
          webMediaStore.deleteFile(thumbnailRelativePath).catch(() => undefined);
        }
      }
      return;
    }
    try {
      const file = new File(localPath);
      if (file.exists) {
        file.delete();
      }
    } catch (error) {
      // Failing to delete a local file must not bring down the deletion of the medium itself: the
      // record is the source of truth, the orphaned file is wasted space, not a bug.
      logger.warn('Could not delete local media file:', localPath, error);
    }
  },

  /** Removes all of a story's media files (used when deleting the story). */
  deleteStoryMedia(storyId: string): void {
    if (isWeb) {
      webMediaStore
        .deleteDirectory(`media/${storyId}`)
        .catch((error) =>
          logger.warn('Could not delete media directory for story:', storyId, error),
        );
      return;
    }
    try {
      const directory = storyMediaDirectory(storyId);
      if (directory.exists) {
        directory.delete();
      }
    } catch (error) {
      logger.warn('Could not delete media directory for story:', storyId, error);
    }
  },

  /** Removes the complete application-owned media tree during a full app reset. */
  async deleteAllMedia(): Promise<void> {
    try {
      if (isWeb) {
        // Plain browser builds do not have the Electron filesystem bridge and therefore
        // cannot have files in this store to remove.
        if (typeof window !== 'undefined' && window.keresMedia) {
          await webMediaStore.deleteDirectory('media');
        }
        return;
      }

      // Expo Go can reject Directory.delete() for a non-empty application directory.
      // The legacy implementation explicitly removes directory contents recursively and
      // is idempotent when the directory has never been created.
      const directory = new Directory(Paths.document, 'media');
      await LegacyFileSystem.deleteAsync(directory.uri, { idempotent: true });
    } catch (error) {
      // Orphaned media must not leave the reset half-complete. Its database references
      // are removed below, so a cleanup failure only means reclaiming disk space failed.
      logger.warn('Could not remove every local media file during app reset:', error);
    }
  },
};
