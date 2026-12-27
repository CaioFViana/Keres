import {
  base64ToBytes,
  isSupportedMediaMimeType,
  MEDIA_SNIFF_HEADER_BYTES,
  sniffMediaMimeType,
} from '@keres/shared';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import { isWeb } from '@/src/services/media/mediaStoragePaths';

/**
 * Not every picker returns the mime type (some only give the file name), so the extension
 * serves as a second attempt before giving up on the file.
 */
export function resolveMimeType(asset: DocumentPickerAsset): string | undefined {
  if (asset.mimeType && isSupportedMediaMimeType(asset.mimeType)) {
    return asset.mimeType.toLowerCase();
  }

  const extension = asset.name?.split('.').pop()?.toLowerCase();
  if (!extension) {
    return undefined;
  }

  const byExtension: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    heic: 'image/heic',
    heif: 'image/heif',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    m4v: 'video/x-m4v',
    mkv: 'video/x-matroska',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
    '3gp': 'video/3gpp',
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    odt: 'application/vnd.oasis.opendocument.text',
    rtf: 'application/rtf',
    txt: 'text/plain',
    md: 'text/markdown',
    csv: 'text/csv',
    html: 'text/html',
    htm: 'text/html',
    epub: 'application/epub+zip',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    json: 'application/json',
  };

  return byExtension[extension];
}

/**
 * Identifies the file from its first bytes when the picker and the file name say nothing
 * usable.
 *
 * Only the header is read - the whole file is never loaded for this. An unreadable file yields
 * nothing and the caller reports it as unsupported, exactly as if no sniffing existed.
 */
export async function sniffAssetMimeType(asset: DocumentPickerAsset): Promise<string | undefined> {
  try {
    const header = isWeb
      ? asset.file
        ? await asset.file.slice(0, MEDIA_SNIFF_HEADER_BYTES).arrayBuffer()
        : undefined
      : await nativeHeaderBytes(asset.uri);
    if (!header) {
      return undefined;
    }
    const sniffed = sniffMediaMimeType(new Uint8Array(header));
    return sniffed && isSupportedMediaMimeType(sniffed) ? sniffed : undefined;
  } catch {
    return undefined;
  }
}

/** Reads a file's first bytes natively, retrying through the legacy module on failure. */
async function nativeHeaderBytes(uri: string): Promise<ArrayBuffer | undefined> {
  try {
    return await new File(uri).slice(0, MEDIA_SNIFF_HEADER_BYTES).arrayBuffer();
  } catch {
    // Same retry as the hash fallback in `importAsset`: the provider URI can defeat either
    // module, so the header comes from the legacy one when the new API cannot read it.
  }
  try {
    const base64 = await LegacyFileSystem.readAsStringAsync(uri, {
      encoding: 'base64',
      position: 0,
      length: MEDIA_SNIFF_HEADER_BYTES,
    });
    return base64ToBytes(base64).buffer as ArrayBuffer;
  } catch {
    return undefined;
  }
}

/** Hashes through the legacy module when the new API cannot read the picked URI. */
export async function legacyMd5(uri: string): Promise<string | undefined> {
  try {
    const info = await LegacyFileSystem.getInfoAsync(uri, { md5: true });
    return info.exists && info.md5 ? info.md5 : undefined;
  } catch {
    return undefined;
  }
}
