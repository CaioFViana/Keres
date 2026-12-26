import type { PublicationLabelMode, StoryPublication } from '@keres/shared';
import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { ServerSelect, StorySelect } from '@/src/db/schema';
import { isAbortError } from '@/src/services/api/apiClient';
import {
  publicationApiService,
  type PublishDocumentOptions,
  type PublishManuscriptOptions,
  type PublishReaderOptions,
} from '@/src/services/api/PublicationApiService';
import { useNotificationStore } from '@/src/state/ui/notificationStore';
import type { CompiledPublishAttempt, PublishError, PublishPhase } from './publishTypes';

type FinishPublish = (
  server: ServerSelect,
  story: StorySelect,
  published: StoryPublication,
  manuscriptOptions: PublishManuscriptOptions | undefined,
  readerOptions: PublishReaderOptions | undefined,
  passwordProtected: boolean,
  documentOptions?: PublishDocumentOptions,
) => Promise<void>;

type PublishRetryDeps = {
  busy: boolean;
  publishError: PublishError | null;
  compiledAttempt: RefObject<CompiledPublishAttempt | null>;
  publishController: RefObject<AbortController | null>;
  story: StorySelect | null;
  server: ServerSelect | null;
  reason: string | null;
  labelMode: PublicationLabelMode;
  usePassword: boolean;
  password: string;
  includePackage: boolean;
  runPublish: () => Promise<void>;
  finishPublish: FinishPublish;
  reportUploadError: (error: unknown, fromRetry: boolean) => void;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setPublishError: Dispatch<SetStateAction<PublishError | null>>;
  setUploadProgress: Dispatch<SetStateAction<number | null>>;
  setPhase: Dispatch<SetStateAction<PublishPhase>>;
};

/**
 * Tries a failed publish again. A failed upload re-enters at the upload
 * with the kept bytes, compiling nothing again; anything else (a failed
 * compile kept no bytes, a legacy call never compiled) starts over.
 */
export function usePublishRetry(deps: PublishRetryDeps) {
  const showNotification = useNotificationStore((state) => state.showNotification);
  const {
    busy,
    publishError,
    compiledAttempt,
    publishController,
    story,
    server,
    reason,
    labelMode,
    usePassword,
    password,
    includePackage,
    runPublish,
    finishPublish,
    reportUploadError,
    setBusy,
    setPublishError,
    setUploadProgress,
    setPhase,
  } = deps;

  // eslint-disable-next-line react-hooks/immutability -- the kept-attempt ref is passed in to be cleared on success.
  return useCallback(async () => {
    // Only a failed publish offers a retry, and only one attempt runs at a time.
    if (busy || !publishError?.retryable) return;
    const attempt = compiledAttempt.current;
    if (!attempt || !story || !server || attempt.storyId !== story.id) {
      await runPublish();
      return;
    }
    if (reason) {
      showNotification(reason, 'error');
      return;
    }
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/immutability -- the controller ref is passed in to be driven from both publish paths.
    publishController.current = controller;
    setBusy(true);
    setPublishError(null);
    setUploadProgress(null);
    setPhase('uploading');
    try {
      // The bytes (and the choices they were compiled from) are the attempt's;
      // the label, the padlock and the package are the person's latest.
      const visibility = usePassword ? 'password' : 'public';
      const publishPassword = usePassword ? password.trim() : undefined;
      const published = await publicationApiService.publishCompiled(
        server,
        attempt.storyId,
        attempt.operationVersion,
        labelMode,
        visibility,
        publishPassword,
        attempt.manuscriptOptions,
        attempt.readerOptions,
        includePackage,
        attempt.arcId,
        attempt.files,
        {
          signal: controller.signal,
          onUploadProgress: (fraction) => setUploadProgress(fraction),
        },
        attempt.documentOptions,
      );
      await finishPublish(
        server,
        story,
        published,
        attempt.manuscriptOptions,
        attempt.readerOptions,
        usePassword,
        attempt.documentOptions,
      );
      // eslint-disable-next-line react-hooks/immutability -- the kept-attempt ref is passed in to be cleared on success.
      compiledAttempt.current = null;
    } catch (uploadError) {
      // Cancelled mid-upload: stopping is the answer, not a notice.
      if (isAbortError(uploadError)) {
        return;
      }
      reportUploadError(uploadError, true);
    } finally {
      if (publishController.current === controller) {
        publishController.current = null;
      }
      setPhase('idle');
      setUploadProgress(null);
      setBusy(false);
    }
  }, [
    busy,
    compiledAttempt,
    finishPublish,
    includePackage,
    labelMode,
    password,
    publishController,
    publishError,
    reason,
    reportUploadError,
    runPublish,
    server,
    setBusy,
    setPhase,
    setPublishError,
    setUploadProgress,
    showNotification,
    story,
    usePassword,
  ]);
}
