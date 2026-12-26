import {
  applyDocumentEffects,
  documentChoiceAvailable,
  emptyDocumentReadingState,
  enterDocumentScene,
  replayDocumentSteps,
  StoryDocumentReadError,
  type StoryDocument,
  type StoryDocumentReadingState,
  type TextSpeed,
} from '@keres/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import {
  loadDocumentProgress,
  loadDocumentSaves,
  loadDocumentSpeed,
  loadStoryDocument,
  saveDocumentProgress,
  saveDocumentSaves,
  saveDocumentSpeed,
  type DocumentManualSave,
  type DocumentStep,
  type LoadedStoryDocument,
} from '@/src/services/showcase/storyDocumentReader';
import { createULID } from '@/src/utils/entity/entityUtils';
import { logger } from '@/src/utils/logging/logger';

export type StoryDocumentLoadError = 'unsupported' | 'too_large' | 'invalid' | 'failed';

export type StoryDocumentReaderState =
  | { status: 'loading'; progress: number | null }
  | { status: 'ready'; loaded: LoadedStoryDocument }
  | { status: 'error'; error: StoryDocumentLoadError };

function errorKindOf(error: unknown): StoryDocumentLoadError {
  if (error instanceof StoryDocumentReadError) {
    if (error.reason === 'unsupported_version') return 'unsupported';
    if (error.reason === 'too_large') return 'too_large';
    return 'invalid';
  }
  return 'failed';
}

/**
 * One compiled document being read: the download, the branching path and
 * reading state, the manual saves, and the text-speed choice. Storage is
 * the showcase document service's; the simulation rules are shared.
 */
export function useStoryDocumentReader(
  source: ShowcaseSource | null,
  storyId: string,
  publicationId: string,
  unlockToken: string | null | undefined,
) {
  const [state, setState] = useState<StoryDocumentReaderState>({
    status: 'loading',
    progress: null,
  });
  const [steps, setSteps] = useState<DocumentStep[]>([]);
  const [readingState, setReadingState] = useState<StoryDocumentReadingState>(() =>
    emptyDocumentReadingState(),
  );
  const [saves, setSaves] = useState<DocumentManualSave[]>([]);
  const [speed, setSpeedState] = useState<TextSpeed>('instant');
  const loadedRef = useRef(false);

  useEffect(() => {
    let alive = true;
    if (!source) return;
    loadedRef.current = false;
    void (async () => {
      try {
        const loaded = await loadStoryDocument(
          source,
          storyId,
          publicationId,
          unlockToken,
          (fraction) => {
            if (alive) setState({ status: 'loading', progress: fraction });
          },
        );
        if (!alive) return;
        const [savedSteps, savedSaves, savedSpeed] = await Promise.all([
          loadDocumentProgress(storyId, publicationId),
          loadDocumentSaves(storyId, publicationId),
          loadDocumentSpeed(),
        ]);
        if (!alive) return;
        const document: StoryDocument = loaded.document;
        const replayed =
          savedSteps && savedSteps.length > 0 ? replayDocumentSteps(document, savedSteps) : null;
        if (savedSteps && savedSteps.length > 0 && replayed) {
          setSteps(savedSteps);
          setReadingState(replayed);
        }
        setSaves(savedSaves);
        setSpeedState(savedSpeed);
        loadedRef.current = true;
        setState({ status: 'ready', loaded });
      } catch (error) {
        logger.debug('Story document reader: could not load the document.', error);
        if (alive) setState({ status: 'error', error: errorKindOf(error) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [publicationId, source, storyId, unlockToken]);

  const document: StoryDocument | null = state.status === 'ready' ? state.loaded.document : null;

  const persistSteps = useCallback(
    (nextSteps: DocumentStep[]) => {
      setSteps(nextSteps);
      void saveDocumentProgress(storyId, publicationId, nextSteps);
    },
    [publicationId, storyId],
  );

  const begin = useCallback(
    (sceneId: string) => {
      if (!document) return;
      const scene = document.scenes.find((entry) => entry.id === sceneId);
      if (!scene) return;
      setReadingState(enterDocumentScene(emptyDocumentReadingState(), sceneId, scene.effects));
      persistSteps([{ s: sceneId, c: null }]);
    },
    [document, persistSteps],
  );

  const choose = useCallback(
    (choiceId: string) => {
      if (!document) return;
      const current = steps[steps.length - 1];
      const scene = current ? document.scenes.find((entry) => entry.id === current.s) : undefined;
      const choice = scene?.choices.find((entry) => entry.i === choiceId);
      if (!choice?.to) return;
      const target = document.scenes.find((entry) => entry.id === choice.to);
      if (!target) return;
      const afterChoice = applyDocumentEffects(
        readingState,
        'Choice',
        choiceId,
        document.choiceEffects[choiceId] ?? [],
      );
      setReadingState(enterDocumentScene(afterChoice, target.id, target.effects));
      persistSteps([...steps, { s: target.id, c: choiceId }]);
    },
    [document, persistSteps, readingState, steps],
  );

  const back = useCallback(() => {
    if (!document || steps.length < 2) return;
    const nextSteps = steps.slice(0, -1);
    const replayed = replayDocumentSteps(document, nextSteps);
    if (replayed) setReadingState(replayed);
    persistSteps(nextSteps);
  }, [document, persistSteps, steps]);

  const restart = useCallback(() => {
    setReadingState(emptyDocumentReadingState());
    persistSteps([]);
  }, [persistSteps]);

  const restoreSteps = useCallback(
    (nextSteps: readonly DocumentStep[]) => {
      if (!document) return;
      const replayed = replayDocumentSteps(document, nextSteps);
      if (!replayed) return;
      setReadingState(replayed);
      persistSteps([...nextSteps]);
    },
    [document, persistSteps],
  );

  const createSave = useCallback(
    (name: string) => {
      if (steps.length === 0) return;
      const save: DocumentManualSave = {
        id: createULID(),
        name: name.trim() || new Date().toLocaleString(),
        at: new Date().toISOString(),
        steps,
      };
      const nextSaves = [...saves.filter((entry) => entry.id !== 'auto'), save];
      setSaves(nextSaves);
      void saveDocumentSaves(storyId, publicationId, nextSaves);
    },
    [publicationId, saves, steps, storyId],
  );

  const deleteSave = useCallback(
    (saveId: string) => {
      const nextSaves = saves.filter((entry) => entry.id !== saveId);
      setSaves(nextSaves);
      void saveDocumentSaves(storyId, publicationId, nextSaves);
    },
    [publicationId, saves, storyId],
  );

  const setSpeed = useCallback((nextSpeed: TextSpeed) => {
    setSpeedState(nextSpeed);
    void saveDocumentSpeed(nextSpeed);
  }, []);

  const isChoiceAvailable = useCallback(
    (choiceId: string) =>
      document ? documentChoiceAvailable(document, choiceId, readingState) : false,
    [document, readingState],
  );

  return {
    state,
    document,
    steps,
    readingState,
    saves,
    speed,
    setSpeed,
    begin,
    choose,
    back,
    restart,
    restoreSteps,
    createSave,
    deleteSave,
    isChoiceAvailable,
  };
}
