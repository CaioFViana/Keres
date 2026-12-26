import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  base64ToBytes,
  bytesToBase64,
  TEXT_SPEEDS,
  type StoryDocument,
  type TextSpeed,
} from '@keres/shared';
import { extractStoryDocument } from '@keres/shared/manuscript/export';
import { showcaseApiService, type ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import { logger } from '@/src/utils/logging/logger';

/**
 * Loading and remembering compiled story documents on this device: the zip
 * bytes (memory, then AsyncStorage), the reading progress, manual saves and
 * the reader's text-speed choice. Storage failures degrade to re-download /
 * fresh progress; reading itself never depends on them.
 */

export interface LoadedStoryDocument {
  document: StoryDocument;
  /** Media id → data URI, ready for an `Image` source. */
  mediaUriById: Record<string, string>;
}

export interface DocumentStep {
  s: string;
  c: string | null;
}

export interface DocumentManualSave {
  id: string;
  name: string;
  at: string;
  steps: DocumentStep[];
}

const DOCUMENT_KEY_PREFIX = 'keres:story-document:';
const SPEED_KEY = 'keres:story-document-speed';

const documentKey = (storyId: string, publicationId: string) =>
  `${DOCUMENT_KEY_PREFIX}${storyId}:${publicationId}`;
const progressKey = (storyId: string, publicationId: string) =>
  `${DOCUMENT_KEY_PREFIX}progress:${storyId}:${publicationId}`;
const placeKey = (storyId: string, publicationId: string) =>
  `${DOCUMENT_KEY_PREFIX}place:${storyId}:${publicationId}`;
const savesKey = (storyId: string, publicationId: string) =>
  `${DOCUMENT_KEY_PREFIX}saves:${storyId}:${publicationId}`;

const loadedCache = new Map<string, LoadedStoryDocument>();

async function loadedFromBytes(
  bytes: Uint8Array,
  sourceName: string,
): Promise<LoadedStoryDocument> {
  const { document, media } = await extractStoryDocument(bytes, sourceName);
  const mediaUriById: Record<string, string> = {};
  for (const entry of media) {
    mediaUriById[entry.id] = `data:${entry.mimeType};base64,${bytesToBase64(entry.bytes)}`;
  }
  return { document, mediaUriById };
}

/** The document of one version: memory first, the device copy second, the server last. */
export async function loadStoryDocument(
  source: ShowcaseSource,
  storyId: string,
  publicationId: string,
  unlockToken: string | null | undefined,
  onProgress?: (fraction: number) => void,
): Promise<LoadedStoryDocument> {
  const key = documentKey(storyId, publicationId);
  const cached = loadedCache.get(key);
  if (cached) return cached;

  try {
    const stored = await AsyncStorage.getItem(key);
    if (stored) {
      const loaded = await loadedFromBytes(base64ToBytes(stored), 'The downloaded story document');
      loadedCache.set(key, loaded);
      return loaded;
    }
  } catch (error) {
    logger.debug('Story document reader: stored copy unreadable, downloading fresh.', error);
  }

  const bytes = await showcaseApiService.downloadDocument(
    source,
    storyId,
    publicationId,
    unlockToken,
    { onProgress },
  );
  const loaded = await loadedFromBytes(bytes, 'The downloaded story document');
  loadedCache.set(key, loaded);
  try {
    await AsyncStorage.setItem(key, bytesToBase64(bytes));
  } catch (error) {
    logger.debug('Story document reader: could not store the document copy.', error);
  }
  return loaded;
}

/** The reading path saved on this device (the autosave), or `null` when none. */
export async function loadDocumentProgress(
  storyId: string,
  publicationId: string,
): Promise<DocumentStep[] | null> {
  try {
    const raw = await AsyncStorage.getItem(progressKey(storyId, publicationId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { steps?: unknown };
    if (!Array.isArray(parsed.steps)) return null;
    const steps: DocumentStep[] = [];
    for (const step of parsed.steps) {
      if (
        step !== null &&
        typeof step === 'object' &&
        typeof (step as DocumentStep).s === 'string'
      ) {
        steps.push({
          s: (step as DocumentStep).s,
          c: typeof (step as DocumentStep).c === 'string' ? (step as DocumentStep).c : null,
        });
      }
    }
    return steps.length > 0 ? steps : null;
  } catch (error) {
    logger.debug('Story document reader: could not read saved progress.', error);
    return null;
  }
}

export async function saveDocumentProgress(
  storyId: string,
  publicationId: string,
  steps: readonly DocumentStep[],
): Promise<void> {
  try {
    await AsyncStorage.setItem(progressKey(storyId, publicationId), JSON.stringify({ steps }));
  } catch (error) {
    logger.debug('Story document reader: could not save progress.', error);
  }
}

/**
 * Where a linear reading left off on this device: the scroll fraction and the
 * scene last passed. The fraction alone drifts when the layout changes between
 * sessions (text size, window width); the scene anchors the return.
 */
export interface DocumentPlace {
  fraction: number;
  sceneId: string | null;
  chapterId: string | null;
}

/** The linear reading place saved on this device, or `null` when none was kept. */
export async function loadDocumentPlace(
  storyId: string,
  publicationId: string,
): Promise<DocumentPlace | null> {
  try {
    const raw = await AsyncStorage.getItem(placeKey(storyId, publicationId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      fraction?: unknown;
      sceneId?: unknown;
      chapterId?: unknown;
    };
    if (typeof parsed.fraction !== 'number' || !Number.isFinite(parsed.fraction)) return null;
    return {
      fraction: Math.min(1, Math.max(0, parsed.fraction)),
      sceneId: typeof parsed.sceneId === 'string' ? parsed.sceneId : null,
      chapterId: typeof parsed.chapterId === 'string' ? parsed.chapterId : null,
    };
  } catch (error) {
    logger.debug('Story document reader: could not read the saved place.', error);
    return null;
  }
}

export async function saveDocumentPlace(
  storyId: string,
  publicationId: string,
  place: DocumentPlace,
): Promise<void> {
  try {
    const clamped: DocumentPlace = {
      fraction: Math.min(1, Math.max(0, place.fraction)),
      sceneId: place.sceneId,
      chapterId: place.chapterId,
    };
    await AsyncStorage.setItem(placeKey(storyId, publicationId), JSON.stringify(clamped));
  } catch (error) {
    logger.debug('Story document reader: could not save the reading place.', error);
  }
}

/** The manual saves of one version, as named on this device. */
export async function loadDocumentSaves(
  storyId: string,
  publicationId: string,
): Promise<DocumentManualSave[]> {
  try {
    const raw = await AsyncStorage.getItem(savesKey(storyId, publicationId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { saves?: unknown };
    return Array.isArray(parsed.saves) ? (parsed.saves as DocumentManualSave[]) : [];
  } catch (error) {
    logger.debug('Story document reader: could not read saves.', error);
    return [];
  }
}

export async function saveDocumentSaves(
  storyId: string,
  publicationId: string,
  saves: readonly DocumentManualSave[],
): Promise<void> {
  try {
    await AsyncStorage.setItem(savesKey(storyId, publicationId), JSON.stringify({ saves }));
  } catch (error) {
    logger.debug('Story document reader: could not save the saves list.', error);
  }
}

/** The reader's chosen text speed on this device (`instant` when none was chosen). */
export async function loadDocumentSpeed(): Promise<TextSpeed> {
  try {
    const raw = await AsyncStorage.getItem(SPEED_KEY);
    return raw !== null && (TEXT_SPEEDS as readonly string[]).includes(raw)
      ? (raw as TextSpeed)
      : 'instant';
  } catch {
    return 'instant';
  }
}

export async function saveDocumentSpeed(speed: TextSpeed): Promise<void> {
  try {
    await AsyncStorage.setItem(SPEED_KEY, speed);
  } catch (error) {
    logger.debug('Story document reader: could not save the text speed.', error);
  }
}

export const DOCUMENT_FONT_SCALE_MIN = 0.8;
export const DOCUMENT_FONT_SCALE_MAX = 1.6;
export const DOCUMENT_FONT_SCALE_STEP = 0.1;
const FONT_SCALE_KEY = 'keres:story-document-font-scale';

/** The reader font scale snapped into its steps and range (`1` when not finite). */
export function clampDocumentFontScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const clamped = Math.min(DOCUMENT_FONT_SCALE_MAX, Math.max(DOCUMENT_FONT_SCALE_MIN, value));
  return Math.round(clamped / DOCUMENT_FONT_SCALE_STEP) * DOCUMENT_FONT_SCALE_STEP;
}

/** The reader's chosen font scale on this device (`1` when none was chosen). */
export async function loadDocumentFontScale(): Promise<number> {
  try {
    const raw = await AsyncStorage.getItem(FONT_SCALE_KEY);
    return raw === null ? 1 : clampDocumentFontScale(Number(raw));
  } catch {
    return 1;
  }
}

export async function saveDocumentFontScale(scale: number): Promise<void> {
  try {
    await AsyncStorage.setItem(FONT_SCALE_KEY, String(clampDocumentFontScale(scale)));
  } catch (error) {
    logger.debug('Story document reader: could not save the font scale.', error);
  }
}
