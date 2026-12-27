import type {
  CompiledPublishUpload,
  PublishDocumentOptions,
  PublishManuscriptOptions,
  PublishReaderOptions,
} from '@/src/services/api/PublicationApiService';

/**
 * Why the story cannot be published at all, as opposed to not right now (`reason`): it never left this
 * device, or it is somebody else's. Publishing exposes the story to the world, and that decision belongs
 * to its owner.
 */
export type PublishBlocker = 'no-server' | 'not-owner';

/**
 * Where a publish stands, so the screen can tell compiling the bytes apart
 * from uploading them: one `busy` cannot say which is happening.
 */
export type PublishPhase = 'idle' | 'compiling' | 'uploading';

/**
 * A publish that did not finish: the message already toasted (the card
 * repeats it so it outlives the toast) and whether trying again can help. A
 * refused upload (409/429/403/400/413/415) fails the same bytes again, so it
 * offers no retry; a lost connection or an unknown failure does.
 */
export interface PublishError {
  message: string;
  kind: 'compile' | 'upload';
  retryable: boolean;
}

/** The bytes a failed upload keeps: a retry re-enters at the upload with these. */
export interface CompiledPublishAttempt {
  storyId: string;
  operationVersion: number;
  manuscriptOptions: PublishManuscriptOptions | undefined;
  readerOptions: PublishReaderOptions | undefined;
  documentOptions: PublishDocumentOptions | undefined;
  arcId: string | undefined;
  files: {
    manuscript?: CompiledPublishUpload;
    reader?: CompiledPublishUpload;
    document?: CompiledPublishUpload;
  };
}
