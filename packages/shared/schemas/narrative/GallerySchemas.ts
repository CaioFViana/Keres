import { z } from 'zod';
import { ROW_ENVELOPE_OMIT } from '../rowEnvelope';
import { UlidSchema } from '../sync/SyncSchemas';

/**
 * Entities that can have media attached.
 *
 * It works as a runtime value (the server's polymorphic validation walks this list) and as a type,
 * so that adding an entity here breaks compilation everywhere a new `case` is needed.
 */
export const GALLERY_OWNER_ENTITIES = [
  'Character',
  'Location',
  'Note',
  'Scene',
  'Item',
  'WorldRule',
  'Song',
] as const;
export type GalleryOwnerEntity = (typeof GALLERY_OWNER_ENTITIES)[number];

/** Image/video/audio play inside Keres. Documents and links are catalogued and opened outside. */
export const PLAYABLE_MEDIA_TYPES = ['image', 'video', 'audio'] as const;
export type PlayableMediaType = (typeof PLAYABLE_MEDIA_TYPES)[number];

export const MEDIA_TYPES = [...PLAYABLE_MEDIA_TYPES, 'document', 'link'] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

export function isPlayableMediaType(type: string | null | undefined): type is PlayableMediaType {
  return type === 'image' || type === 'video' || type === 'audio';
}

export function galleryHasFile(type: string | null | undefined): boolean {
  return type !== 'link';
}

/**
 * Accepted formats. Playable types are restricted to containers at least one OS player decodes
 * without transcoding - not every entry plays everywhere:
 *
 * - video/mp4, video/quicktime, video/x-m4v, video/3gpp: iOS (AVPlayer), Android (Media3) and web.
 * - video/webm: Android and web (Chrome/Firefox); iOS cannot decode it.
 * - video/x-matroska: Android and web (Chrome); iOS cannot decode it.
 *
 * A file that imports fine but does not play on the device is a normal outcome, not a corrupt
 * record: the preview players surface a "preview unavailable" state instead of failing the
 * import (see `VideoPreviewPlayer`). Deliberately absent: avi/wmv/flv/mpeg (no OS player
 * decodes them) and HLS (a stream, not an importable file).
 *
 * Documents are stored as files and handed to the OS; links have no bytes.
 */
export const SUPPORTED_MEDIA_MIME_TYPES: Record<MediaType, readonly string[]> = {
  image: [
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'image/bmp',
    'image/heic',
    'image/heif',
  ],
  video: [
    'video/mp4',
    'video/quicktime',
    'video/webm',
    'video/x-m4v',
    'video/3gpp',
    'video/x-matroska',
  ],
  audio: [
    'audio/mpeg',
    'audio/mp4',
    'audio/aac',
    'audio/wav',
    'audio/x-wav',
    'audio/ogg',
    'audio/flac',
    'audio/3gpp',
  ],
  document: [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.oasis.opendocument.text',
    'application/rtf',
    'text/rtf',
    'text/plain',
    'text/markdown',
    'text/csv',
    'text/html',
    'application/epub+zip',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/json',
  ],
  link: ['text/uri-list'],
} as const;

export const ALL_SUPPORTED_MEDIA_MIME_TYPES: readonly string[] = MEDIA_TYPES.flatMap(
  (type) => SUPPORTED_MEDIA_MIME_TYPES[type],
);

/** Filter for the playable-file picker: `['image/*', 'video/*', 'audio/*']`. */
export const MEDIA_PICKER_MIME_FILTERS: readonly string[] = PLAYABLE_MEDIA_TYPES.map(
  (type) => `${type}/*`,
);

export const DOCUMENT_PICKER_MIME_FILTERS: readonly string[] = [
  ...SUPPORTED_MEDIA_MIME_TYPES.document,
];

/** Extensions used to name the local file when the mime type does not bring one. */
export const MEDIA_MIME_TYPE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-m4v': 'm4v',
  'video/3gpp': '3gp',
  'video/x-matroska': 'mkv',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.oasis.opendocument.text': 'odt',
  'application/rtf': 'rtf',
  'text/rtf': 'rtf',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/csv': 'csv',
  'text/html': 'html',
  'application/epub+zip': 'epub',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'pptx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/json': 'json',
  'text/uri-list': 'url',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/3gpp': '3gp',
};

export function isSupportedMediaMimeType(mimeType: string | null | undefined): boolean {
  return !!mimeType && ALL_SUPPORTED_MEDIA_MIME_TYPES.includes(mimeType.toLowerCase());
}

/** `'image/png' -> 'image'`. Returns `null` for anything unsupported. */
export function mediaTypeForMimeType(mimeType: string | null | undefined): MediaType | null {
  if (!mimeType) {
    return null;
  }
  const normalized = mimeType.toLowerCase();
  for (const type of MEDIA_TYPES) {
    if (SUPPORTED_MEDIA_MIME_TYPES[type].includes(normalized)) {
      return type;
    }
  }
  return null;
}

export function extensionForMimeType(mimeType: string | null | undefined): string {
  if (!mimeType) {
    return 'bin';
  }
  return MEDIA_MIME_TYPE_EXTENSIONS[mimeType.toLowerCase()] ?? 'bin';
}

/** How many leading bytes `sniffMediaMimeType` needs to identify every supported container. */
export const MEDIA_SNIFF_HEADER_BYTES = 128;

function headerStartsWith(header: Uint8Array, signature: readonly number[]): boolean {
  if (header.length < signature.length) {
    return false;
  }
  return signature.every((byte, index) => header[index] === byte);
}

/** Reads ASCII out of the header; `undefined` when the window runs past the available bytes. */
function headerAscii(header: Uint8Array, offset: number, length: number): string | undefined {
  if (header.length < offset + length) {
    return undefined;
  }
  let text = '';
  for (let index = offset; index < offset + length; index++) {
    text += String.fromCharCode(header[index]);
  }
  return text;
}

/**
 * Tells webm apart from matroska: both are EBML (`1A 45 DF A3`), so the answer sits in the
 * header's DocType element (`42 82`, a short VINT length, then the ASCII name).
 */
function sniffEbmlDocType(header: Uint8Array): string | undefined {
  for (let index = 4; index + 3 < header.length; index++) {
    if (header[index] === 0x42 && header[index + 1] === 0x82) {
      const sizeByte = header[index + 2];
      const length = sizeByte & 0x7f;
      const nameStart = index + 3;
      if (sizeByte & 0x80 && nameStart + length <= header.length) {
        const name = headerAscii(header, nameStart, length);
        if (name === 'webm') {
          return 'video/webm';
        }
        if (name === 'matroska') {
          return 'video/x-matroska';
        }
      }
      return undefined;
    }
  }
  // The DocType element is required, so reaching here means a malformed header - but scanning
  // the raw window still rescues files whose elements arrive in an unusual order.
  const windowText = headerAscii(header, 0, header.length) ?? '';
  if (windowText.includes('matroska')) {
    return 'video/x-matroska';
  }
  if (windowText.includes('webm')) {
    return 'video/webm';
  }
  return undefined;
}

/**
 * Identifies a media file from its first bytes.
 *
 * The last resort when the picker reports no (usable) mime type and the file name carries no
 * extension - Android returns a null mime type for providers it does not recognize, and iOS
 * falls back to `application/octet-stream` for unknown extensions. Every answer is a member of
 * `SUPPORTED_MEDIA_MIME_TYPES`; anything else (plain text, zip-based documents, unknown data)
 * yields `undefined` so the caller reports the file as unsupported.
 */
export function sniffMediaMimeType(header: Uint8Array): string | undefined {
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return 'image/jpeg';
  }
  if (headerStartsWith(header, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }
  if (headerAscii(header, 0, 4) === 'GIF8') {
    return 'image/gif';
  }
  if (header.length >= 2 && header[0] === 0x42 && header[1] === 0x4d) {
    return 'image/bmp';
  }
  if (headerAscii(header, 0, 4) === '%PDF') {
    return 'application/pdf';
  }
  if (headerAscii(header, 0, 4) === 'OggS') {
    return 'audio/ogg';
  }
  if (headerAscii(header, 0, 4) === 'fLaC') {
    return 'audio/flac';
  }
  if (headerAscii(header, 0, 3) === 'ID3') {
    return 'audio/mpeg';
  }
  if (header.length >= 2 && header[0] === 0xff && (header[1] & 0xe0) === 0xe0) {
    // A raw MPEG frame and an ADTS AAC frame share the 11-bit sync word; the layer bits tell
    // them apart (`00` is reserved in MPEG, so it can only be AAC).
    return ((header[1] >> 1) & 0x03) === 0 ? 'audio/aac' : 'audio/mpeg';
  }
  if (headerAscii(header, 0, 4) === 'RIFF') {
    const form = headerAscii(header, 8, 4);
    if (form === 'WAVE') {
      return 'audio/wav';
    }
    if (form === 'WEBP') {
      return 'image/webp';
    }
    return undefined;
  }
  if (headerAscii(header, 4, 4) === 'ftyp') {
    const brand = headerAscii(header, 8, 4);
    if (brand === 'qt  ') {
      return 'video/quicktime';
    }
    if (brand === 'M4V ') {
      return 'video/x-m4v';
    }
    if (brand === 'M4A ' || brand === 'M4B ' || brand === 'M4P ') {
      return 'audio/mp4';
    }
    if (brand !== undefined && brand.startsWith('3g')) {
      return 'video/3gpp';
    }
    if (brand !== undefined && (brand.startsWith('he') || brand === 'mif1' || brand === 'msf1')) {
      return brand === 'mif1' || brand === 'msf1' ? 'image/heif' : 'image/heic';
    }
    return 'video/mp4';
  }
  if (headerStartsWith(header, [0x1a, 0x45, 0xdf, 0xa3])) {
    return sniffEbmlDocType(header);
  }
  return undefined;
}

/**
 * An http(s) URL Keres will store and open outside the app. Anything else is rejected so a
 * `javascript:` bookmark cannot hide in the gallery.
 */
export function normalizeGalleryLink(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Hash of the file's content, in hexadecimal.
 *
 * It is MD5 because that is the only digest `expo-file-system` computes natively - doing SHA-256 in
 * JS over a video of tens of MB would freeze the interface. It serves as a *content checksum*
 * (addressing and change detection), never as a security primitive: the server recomputes the hash
 * of the bytes it receives before accepting them, so a client cannot register a hash that does not
 * match what it uploaded.
 */
export const MediaHashSchema = z
  .string()
  .regex(/^[a-f0-9]{32}$/, 'Media hash must be a 32-character lowercase hex digest');

/**
 * A media file belonging to the story.
 *
 * It has no owner: the link to characters, locations, notes, scenes and items lives in
 * `GalleryRelation`, so the same image can be used by several entities without being duplicated.
 * The file itself does not travel through here - these fields describe the bytes (`hash`,
 * `sizeBytes`, `mimeType`) and the binary goes up and down through the `/media` routes.
 */
export const GallerySchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  mediaType: z.enum(MEDIA_TYPES),
  mimeType: z.string().min(1),
  /** The file's original name, preserved for display only. */
  fileName: z.string().min(1),
  hash: MediaHashSchema,
  sizeBytes: z.number().int().min(0),
  /**
   * An external URL, only for `mediaType: 'link'`. Keres stores it and opens it outside the app;
   * it never fetches or embeds the page.
   */
  sourceUrl: z.string().url().nullable().optional(),
  title: z.string().nullable(),
  isFavorite: z.boolean(),
  extraNotes: z.string().nullable(),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateGalleryDataSchema = GallerySchema.omit(ROW_ENVELOPE_OMIT).extend({
  isFavorite: z.boolean().default(false),
  title: z.string().nullable().default(null),
  extraNotes: z.string().nullable().default(null),
  sourceUrl: z.string().url().nullable().default(null),
});

export const PartialGallerySchema = CreateGalleryDataSchema.partial();

export type CreateGalleryDataType = z.infer<typeof CreateGalleryDataSchema>;
export type GalleryType = z.infer<typeof GallerySchema>;
export type PartialGalleryType = z.infer<typeof PartialGallerySchema>;

/**
 * A link between a media file and an entity of the story.
 *
 * The same shape as `TagRelation`: one row per pair, with a tombstone, so adding and removing links
 * synchronizes through the same path as any other entity.
 */
export const GalleryRelationSchema = z.object({
  id: UlidSchema,
  storyId: UlidSchema,
  galleryId: UlidSchema.min(1, 'Gallery ID cannot be empty'),
  ownerId: UlidSchema.min(1, 'Owner ID cannot be empty'),
  ownerType: z.enum(GALLERY_OWNER_ENTITIES),
  createdAt: z.coerce.date().default(() => new Date()),
  updatedAt: z.coerce.date().default(() => new Date()),
  version: z.number().int().min(1).default(1),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

export const CreateGalleryRelationDataSchema = GalleryRelationSchema.omit(ROW_ENVELOPE_OMIT);

export const PartialGalleryRelationSchema = CreateGalleryRelationDataSchema.partial();

export type CreateGalleryRelationDataType = z.infer<typeof CreateGalleryRelationDataSchema>;
export type GalleryRelationType = z.infer<typeof GalleryRelationSchema>;
export type PartialGalleryRelationType = z.infer<typeof PartialGalleryRelationSchema>;

/** Body of `POST /media/:storyId/blobs/status`. */
export const MediaBlobStatusRequestSchema = z.object({
  hashes: z.array(MediaHashSchema).max(500),
});

export const MediaBlobStatusResponseSchema = z.object({
  present: z.array(z.string()),
  missing: z.array(z.string()),
});

export type MediaBlobStatusRequestType = z.infer<typeof MediaBlobStatusRequestSchema>;
export type MediaBlobStatusResponseType = z.infer<typeof MediaBlobStatusResponseSchema>;
