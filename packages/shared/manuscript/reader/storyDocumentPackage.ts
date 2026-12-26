import JSZip from 'jszip';
import type { CompiledBlock, CompiledSpan } from '../compile/export/manuscriptCompiler';
import {
  DEFAULT_MANUSCRIPT_LABELS,
  MAX_MANUSCRIPT_BYTES,
  ManuscriptOptionsSchema,
} from '../compile/manuscriptContracts';
import { presentedManuscriptOf } from '../compile/presentedManuscript';
import {
  attachRules,
  DEFAULT_READER_LABELS,
  ReaderOptionsSchema,
  type CompileStoryReaderInput,
  type ReaderOptionsInput,
  type RulesTargetScene,
} from './storyReader';
import {
  MAX_STORY_DOCUMENT_BYTES,
  MAX_STORY_DOCUMENT_IMAGE_PIXELS,
  MAX_STORY_DOCUMENT_JSON_BYTES,
  MAX_STORY_DOCUMENT_MEDIA_BYTES,
  STORY_DOCUMENT_ENTRY,
  STORY_DOCUMENT_MEDIA_PREFIX,
  StoryDocumentReadError,
  StoryDocumentSchema,
  type CompiledStoryDocumentMedia,
  type StoryDocument,
  type StoryDocumentMedia,
  type StoryDocumentScene,
  type StoryDocumentSpan,
} from './storyDocument';

function toDocumentSpans(spans: CompiledSpan[]): StoryDocumentSpan[] {
  return spans.map((span) => {
    const out: StoryDocumentSpan = { text: span.text };
    if (span.bold) out.bold = true;
    if (span.italic) out.italic = true;
    if (span.underline) out.underline = true;
    if (span.strikethrough) out.strikethrough = true;
    return out;
  });
}

function plainTextOf(spans: CompiledSpan[]): string {
  return spans.map((span) => span.text).join('');
}

function mediaFileOf(id: string, mimeType: 'image/png' | 'image/jpeg'): string {
  const safeId = id.replace(/[^A-Za-z0-9_-]/g, '-');
  return `${STORY_DOCUMENT_MEDIA_PREFIX}${safeId}.${mimeType === 'image/png' ? 'png' : 'jpg'}`;
}

function sniffImageMime(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

/**
 * Compiles a story's reading document from the same presented blocks as the
 * online reader. Page layout is forced to flow (picture, then the page's
 * text), as in the branching reader. Throws past `MAX_MANUSCRIPT_BYTES`.
 */
export async function compileStoryDocument(
  input: CompileStoryReaderInput,
  options: ReaderOptionsInput,
): Promise<{ bytes: Uint8Array; document: StoryDocument; media: CompiledStoryDocumentMedia[] }> {
  const parsed = ReaderOptionsSchema.parse(options);
  // The publisher's choice is recorded on the document; the compile still needs the
  // headings as the grouping signal for the document's scenes.
  const showSceneNames = parsed.includeSceneNames;
  const manuscriptOptions = ManuscriptOptionsSchema.parse({
    ...parsed,
    format: 'html',
    pageLayout: 'flow',
    includeSceneNames: true,
  });
  const labels = { ...DEFAULT_MANUSCRIPT_LABELS, ...manuscriptOptions.labels };
  const readerLabels = { ...DEFAULT_READER_LABELS, ...parsed.readerLabels };
  const presented = presentedManuscriptOf(input, manuscriptOptions, labels);

  const chapters: StoryDocument['chapters'] = [];
  const scenes: StoryDocumentScene[] = [];
  const promptParts: string[] = [];
  const opening: { to: string }[] = [];
  let currentChapterId: string | null = null;
  let current: StoryDocumentScene | null = null;

  const pushTextBlock = (block: CompiledBlock) => {
    if (block.kind !== 'paragraph' && block.kind !== 'bullet' && block.kind !== 'ordered') {
      return;
    }
    if (current) {
      if (block.kind === 'ordered') {
        current.blocks.push({
          kind: 'ordered',
          index: block.index,
          spans: toDocumentSpans(block.spans),
        });
      } else {
        current.blocks.push({ kind: block.kind, spans: toDocumentSpans(block.spans) });
      }
    } else if (block.kind === 'paragraph') {
      promptParts.push(plainTextOf(block.spans));
    } else if (block.kind === 'bullet') {
      promptParts.push(`- ${plainTextOf(block.spans)}`);
    } else {
      promptParts.push(`${block.index}. ${plainTextOf(block.spans)}`);
    }
  };

  for (const block of presented.blocks) {
    switch (block.kind) {
      case 'chapter':
        chapters.push({ id: block.id, name: block.name, number: block.number });
        currentChapterId = block.id;
        break;
      case 'scene-heading':
        current = {
          id: block.id,
          number: block.number,
          name: block.name,
          chapterId: currentChapterId,
          blocks: [],
          choices: [],
          effects: [],
        };
        scenes.push(current);
        break;
      case 'paragraph':
      case 'bullet':
      case 'ordered':
        pushTextBlock(block);
        break;
      case 'page':
        if (current) {
          current.blocks.push({
            kind: 'page',
            id: block.id,
            label: block.label,
            number: block.number,
            spread: block.spread,
            text: block.text,
            mediaId: block.image?.mediaId ?? null,
            placeholder: block.placeholder,
          });
        }
        break;
      case 'choice':
        if (current) {
          current.choices.push({
            i: block.id,
            text: block.text,
            to: block.targetBookmarkId ? block.targetSceneId : null,
          });
        } else if (block.targetBookmarkId) {
          opening.push({ to: block.targetSceneId });
        }
        break;
      default:
        break;
    }
  }

  const sceneById = new Map(scenes.map((scene) => [scene.id, scene]));
  const startOptions =
    opening.length > 0
      ? opening.map((entry, index) => ({
          to: entry.to,
          text:
            (showSceneNames ? sceneById.get(entry.to)?.name : undefined) ||
            `${labels.beginAt} ${index + 1}`,
        }))
      : scenes.length > 0
        ? [{ to: scenes[0].id, text: labels.beginAt }]
        : [];
  const promptText = promptParts.join(' ').trim();

  const usedMediaIds = new Set<string>();
  for (const scene of scenes) {
    for (const block of scene.blocks) {
      if (block.kind === 'page' && block.mediaId) usedMediaIds.add(block.mediaId);
    }
  }
  if (presented.cover) usedMediaIds.add(presented.cover);

  const media: CompiledStoryDocumentMedia[] = [];
  const mediaManifest: StoryDocumentMedia[] = [];
  for (const mediaId of usedMediaIds) {
    const image = presented.images?.[mediaId];
    if (!image) continue;
    media.push({
      id: mediaId,
      mimeType: image.mimeType,
      width: image.width,
      height: image.height,
      bytes: image.bytes,
    });
    mediaManifest.push({
      id: mediaId,
      file: mediaFileOf(mediaId, image.mimeType),
      mimeType: image.mimeType,
      width: image.width,
      height: image.height,
    });
  }

  const document: StoryDocument = {
    version: 1,
    kind: input.storyType,
    title: presented.title,
    author: manuscriptOptions.author ?? null,
    language: manuscriptOptions.language ?? 'en',
    showSceneNames,
    labels: readerLabels,
    start: { prompt: opening.length > 0 ? promptText : null, options: startOptions },
    chapters,
    scenes,
    choiceRules: {},
    choiceEffects: {},
    items: {},
    cover:
      presented.cover && media.some((entry) => entry.id === presented.cover)
        ? presented.cover
        : null,
    media: mediaManifest,
  };

  if (input.storyType === 'branching') {
    const targetScenes: Record<string, RulesTargetScene> = Object.fromEntries(
      scenes.map((scene) => [scene.id, scene]),
    );
    attachRules(
      {
        scenes: targetScenes,
        choiceRules: document.choiceRules,
        choiceEffects: document.choiceEffects,
        items: document.items,
      },
      input.rules,
    );
  }

  const bytes = await buildStoryDocumentZipBytes(document, media);
  if (bytes.length > MAX_MANUSCRIPT_BYTES) {
    throw new Error(
      `Story document exceeds the ${MAX_MANUSCRIPT_BYTES}-byte limit (${bytes.length} bytes).`,
    );
  }
  return { bytes, document, media };
}

/** Assembles the zip bytes from a document and its media bytes (compiler and server rebuild share this). */
export async function buildStoryDocumentZipBytes(
  document: StoryDocument,
  media: readonly { id: string; bytes: Uint8Array }[],
): Promise<Uint8Array> {
  const zip = new JSZip();
  const date = new Date(1980, 0, 1);
  zip.file(STORY_DOCUMENT_ENTRY, JSON.stringify(document), { compression: 'STORE', date });
  const bytesById = new Map(media.map((entry) => [entry.id, entry.bytes]));
  for (const entry of document.media) {
    const bytes = bytesById.get(entry.id);
    if (bytes) zip.file(entry.file, bytes, { compression: 'STORE', date });
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

/**
 * Reads and validates a compiled story document zip. The manifest is the
 * only trusted map of entries; every media file's bytes are sniffed against
 * its declared mime type, and every referenced media id must be declared.
 */
export async function extractStoryDocument(
  bytes: Uint8Array,
  sourceName: string,
): Promise<{ document: StoryDocument; media: CompiledStoryDocumentMedia[] }> {
  if (bytes.length > MAX_STORY_DOCUMENT_BYTES) {
    throw new StoryDocumentReadError(
      'too_large',
      `${sourceName} exceeds the ${MAX_STORY_DOCUMENT_BYTES}-byte limit (${bytes.length} bytes).`,
    );
  }
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch (error) {
    throw new StoryDocumentReadError(
      'unreadable',
      `Could not open ${sourceName} as a zip file: ${(error as Error)?.message}`,
    );
  }
  const documentEntry = zip.file(STORY_DOCUMENT_ENTRY);
  if (!documentEntry) {
    throw new StoryDocumentReadError(
      'invalid_format',
      `${sourceName} does not contain a ${STORY_DOCUMENT_ENTRY} entry.`,
    );
  }
  const documentBytes = await documentEntry.async('uint8array');
  if (documentBytes.length > MAX_STORY_DOCUMENT_JSON_BYTES) {
    throw new StoryDocumentReadError(
      'too_large',
      `${sourceName}'s ${STORY_DOCUMENT_ENTRY} exceeds the ${MAX_STORY_DOCUMENT_JSON_BYTES}-byte limit.`,
    );
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(new TextDecoder().decode(documentBytes));
  } catch {
    throw new StoryDocumentReadError(
      'invalid_format',
      `${sourceName}'s ${STORY_DOCUMENT_ENTRY} is not valid JSON.`,
    );
  }
  if (
    parsedJson !== null &&
    typeof parsedJson === 'object' &&
    'version' in parsedJson &&
    parsedJson.version !== 1
  ) {
    throw new StoryDocumentReadError(
      'unsupported_version',
      `${sourceName} is a story document version ${String(parsedJson.version)}; this build reads version 1.`,
    );
  }
  const validation = StoryDocumentSchema.safeParse(parsedJson);
  if (!validation.success) {
    throw new StoryDocumentReadError(
      'invalid_format',
      `${sourceName} is not a valid story document: ${validation.error.message}`,
    );
  }
  const document = validation.data;

  const manifestIds = new Set<string>();
  for (const entry of document.media) {
    if (manifestIds.has(entry.id)) {
      throw new StoryDocumentReadError(
        'invalid_format',
        `${sourceName} declares media id "${entry.id}" twice.`,
      );
    }
    manifestIds.add(entry.id);
    if (entry.width * entry.height > MAX_STORY_DOCUMENT_IMAGE_PIXELS) {
      throw new StoryDocumentReadError(
        'invalid_format',
        `${sourceName}'s media "${entry.id}" exceeds the image pixel limit.`,
      );
    }
  }
  for (const scene of document.scenes) {
    for (const block of scene.blocks) {
      if (block.kind === 'page' && block.mediaId && !manifestIds.has(block.mediaId)) {
        throw new StoryDocumentReadError(
          'invalid_format',
          `${sourceName} references undeclared media "${block.mediaId}".`,
        );
      }
    }
  }
  if (document.cover && !manifestIds.has(document.cover)) {
    throw new StoryDocumentReadError(
      'invalid_format',
      `${sourceName} names an undeclared cover media "${document.cover}".`,
    );
  }

  const media: CompiledStoryDocumentMedia[] = [];
  for (const entry of document.media) {
    const zipEntry = zip.file(entry.file);
    if (!zipEntry) {
      throw new StoryDocumentReadError(
        'invalid_format',
        `${sourceName} is missing its media entry "${entry.file}".`,
      );
    }
    const mediaBytes = await zipEntry.async('uint8array');
    if (mediaBytes.length > MAX_STORY_DOCUMENT_MEDIA_BYTES) {
      throw new StoryDocumentReadError(
        'too_large',
        `${sourceName}'s media "${entry.id}" exceeds the ${MAX_STORY_DOCUMENT_MEDIA_BYTES}-byte limit.`,
      );
    }
    if (sniffImageMime(mediaBytes) !== entry.mimeType) {
      throw new StoryDocumentReadError(
        'invalid_format',
        `${sourceName}'s media "${entry.id}" is not ${entry.mimeType} as declared.`,
      );
    }
    media.push({
      id: entry.id,
      mimeType: entry.mimeType,
      width: entry.width,
      height: entry.height,
      bytes: mediaBytes,
    });
  }
  return { document, media };
}
