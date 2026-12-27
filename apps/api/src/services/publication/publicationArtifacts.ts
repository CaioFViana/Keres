import {
  FORMAT_META,
  type FullStoryExportType,
  type ManuscriptFormat,
  type ManuscriptOptionsInput,
  type ReaderOptionsInput,
} from '@keres/shared';
import { createExclusiveGate } from '@/utils/exclusive';
import { publicationStorageService } from './PublicationStorageService';
import {
  compileDocument,
  compileManuscript,
  compileReader,
  parseManuscriptOptions,
  parseReaderOptions,
  validateUploadedDocument,
  validateUploadedManuscript,
  validateUploadedReader,
} from './publicationCompile';
import type { PublishUploadedArtifacts } from './StoryPublicationService';

/** One manuscript, reader or document is compiled at a time: the memory a book costs is not worth multiplying. */
const compileGate = createExclusiveGate();

export interface ResolvedPublicationArtifacts {
  manuscript: { bytes: Uint8Array; format: ManuscriptFormat } | null;
  reader: { bytes: Uint8Array } | null;
  document: { bytes: Uint8Array } | null;
}

/** The row scalars of a published version, read from the staged blobs before they are released. */
export interface PublicationArtifactScalars {
  packageIncluded: boolean;
  manuscriptFormat: ManuscriptFormat | null;
  readerByteSize: number | null;
  documentByteSize: number | null;
}

/**
 * Resolves each requested artifact: a file part selects the pre-compiled path (validated, never
 * compiled - the device already did), an absent one compiles here from the options. The options are
 * parsed against the export first, so a refused artifact costs no compiling.
 */
export async function resolvePublicationArtifacts(input: {
  storyExport: FullStoryExportType;
  manuscript?: ManuscriptOptionsInput;
  reader?: ReaderOptionsInput;
  document?: ReaderOptionsInput;
  arcId?: string;
  uploaded?: PublishUploadedArtifacts;
  ownerHandle: string | null;
}): Promise<ResolvedPublicationArtifacts> {
  const { storyExport, arcId, uploaded, ownerHandle } = input;
  const manuscriptOptions =
    input.manuscript === undefined
      ? null
      : parseManuscriptOptions(storyExport, { ...input.manuscript, ...(arcId ? { arcId } : {}) });
  const readerOptions =
    input.reader === undefined
      ? null
      : parseReaderOptions(storyExport, { ...input.reader, ...(arcId ? { arcId } : {}) });
  const documentOptions =
    input.document === undefined
      ? null
      : parseReaderOptions(storyExport, { ...input.document, ...(arcId ? { arcId } : {}) });

  const manuscript = manuscriptOptions
    ? uploaded?.manuscript
      ? validateUploadedManuscript(
          uploaded.manuscript.bytes,
          manuscriptOptions.format,
          uploaded.manuscript.filename,
          uploaded.manuscript.mimeType,
        )
      : await compileGate(() => compileManuscript(storyExport, manuscriptOptions, ownerHandle))
    : null;
  const reader = readerOptions
    ? uploaded?.reader
      ? validateUploadedReader(
          uploaded.reader.bytes,
          uploaded.reader.filename,
          uploaded.reader.mimeType,
        )
      : await compileGate(() => compileReader(storyExport, readerOptions, ownerHandle))
    : null;
  const document = documentOptions
    ? uploaded?.document
      ? await validateUploadedDocument(
          uploaded.document.bytes,
          uploaded.document.filename,
          uploaded.document.mimeType,
        )
      : await compileGate(() => compileDocument(storyExport, documentOptions, ownerHandle))
    : null;

  return { manuscript, reader, document };
}

/** Writes the staged blobs beside the version row about to exist: package first, then siblings. */
export async function storePublicationArtifacts(
  storyId: string,
  publicationId: string,
  packageBytes: Uint8Array | null,
  artifacts: ResolvedPublicationArtifacts,
): Promise<void> {
  if (packageBytes) await publicationStorageService.store(storyId, publicationId, packageBytes);
  if (artifacts.manuscript) {
    await publicationStorageService.storeManuscript(
      storyId,
      publicationId,
      artifacts.manuscript.bytes,
      artifacts.manuscript.format,
    );
  }
  if (artifacts.reader) {
    await publicationStorageService.storeReader(storyId, publicationId, artifacts.reader.bytes);
  }
  if (artifacts.document) {
    await publicationStorageService.storeDocument(storyId, publicationId, artifacts.document.bytes);
  }
}

/** The scalars the version row carries, taken while the staged bytes are still at hand. */
export function publicationArtifactScalars(
  zip: { bytes: Uint8Array; includedCount: number; totalCount: number } | null,
  artifacts: ResolvedPublicationArtifacts,
): PublicationArtifactScalars & {
  packageByteSize: number;
  packageMediaIncluded: number;
  packageMediaTotal: number;
  manuscriptByteSize: number | null;
} {
  return {
    packageByteSize: zip ? zip.bytes.byteLength : 0,
    packageMediaIncluded: zip ? zip.includedCount : 0,
    packageMediaTotal: zip ? zip.totalCount : 0,
    packageIncluded: zip !== null,
    manuscriptFormat: artifacts.manuscript?.format ?? null,
    manuscriptByteSize: artifacts.manuscript ? artifacts.manuscript.bytes.byteLength : null,
    readerByteSize: artifacts.reader ? artifacts.reader.bytes.byteLength : null,
    documentByteSize: artifacts.document ? artifacts.document.bytes.byteLength : null,
  };
}

/**
 * Removes a version's blobs by its row scalars, without swallowing failures: the publish rollback
 * reads these after the staged bytes were released, and its caller already absorbs the error.
 */
export async function deletePublicationArtifacts(
  storyId: string,
  publicationId: string,
  scalars: PublicationArtifactScalars,
): Promise<void> {
  if (scalars.packageIncluded) {
    await publicationStorageService.delete(storyId, publicationId);
  }
  if (scalars.manuscriptFormat) {
    const extension = FORMAT_META[scalars.manuscriptFormat].extension;
    await publicationStorageService.deleteManuscript(storyId, publicationId, extension);
  }
  if (scalars.readerByteSize !== null) {
    await publicationStorageService.deleteReader(storyId, publicationId);
  }
  if (scalars.documentByteSize !== null) {
    await publicationStorageService.deleteDocument(storyId, publicationId);
  }
}
