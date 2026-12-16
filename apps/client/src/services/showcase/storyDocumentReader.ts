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
