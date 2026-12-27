import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollViewInstance } from 'react-native';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ManuscriptSection } from '@keres/shared';
import Button from '@/src/components/common/controls/Button/Button';
import TextInput from '@/src/components/common/inputs/TextInput/TextInput';
import ManuscriptIndexModal from '@/src/components/features/manuscript/ManuscriptIndexModal/ManuscriptIndexModal';
import {
  ScreenError,
  ScreenLoading,
} from '@/src/components/common/feedback/ScreenState/ScreenState';
import {
  DocumentSceneBlocks,
  sceneRevealText,
} from '@/src/components/features/showcase/DocumentSceneBlocks';
import { useTextReveal } from '@/src/components/features/showcase/useTextReveal';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import type {
  ShowcaseStackParamList,
  ShowcaseSourceParams,
} from '@/src/navigation/stacks/ShowcaseStack';
import { type ThemeColors, useTheme } from '@/src/theme';
import { space, typography } from '@/src/theme/tokens';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import {
  clampDocumentFontScale,
  type DocumentPlace,
  loadDocumentFontScale,
  loadDocumentPlace,
  saveDocumentFontScale,
  saveDocumentPlace,
} from '@/src/services/showcase/storyDocumentReader';
import { LinearStoryDocument } from './LinearStoryDocument';
import ReaderAppearanceModal from './ReaderAppearanceModal';
import { useShowcaseSource } from './useShowcaseSource';
import { useStoryDocumentReader } from './useStoryDocumentReader';

type Route = RouteProp<ShowcaseStackParamList, 'ShowcaseDocumentReader'>;
type Navigation = NativeStackNavigationProp<ShowcaseStackParamList, 'ShowcaseDocumentReader'>;

type Panel = 'path' | 'inventory' | 'saves' | 'appearance' | 'contents' | null;

/** How often the linear reading place is written while the reader stays still. */
const PLACE_AUTOSAVE_MS = 5000;

/** A compiled story document being read inside the app: linear scroll or branching play. */
const ShowcaseDocumentReaderScreen = () => {
  useBackButtonHandler({ showWebBackButton: true });
  const { t } = useTranslation();
  const navigation = useNavigation<Navigation>();
  const route = useRoute<Route>();
  const { storyId, publicationId, unlockToken, serverId, guestOrigin } = route.params;
  const params: ShowcaseSourceParams = { serverId, guestOrigin };
  const { source, missing } = useShowcaseSource(params);
  const reader = useStoryDocumentReader(source, storyId, publicationId, unlockToken);
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [panel, setPanel] = useState<Panel>(null);
  const [saveName, setSaveName] = useState('');

  const document = reader.document;
  const labels = document?.labels;
  const currentStep = reader.steps[reader.steps.length - 1];
  const currentScene =
    document && currentStep
      ? document.scenes.find((scene) => scene.id === currentStep.s)
      : undefined;
  const currentText = useMemo(
    () => (currentScene ? sceneRevealText(currentScene.blocks) : ''),
    [currentScene],
  );
  const reveal = useTextReveal(currentText, reader.speed);

  const showSceneNames = document?.showSceneNames !== false;
  // The manuscript index over this document: chapters in reading order, with their scenes
  // when the publication shows scene names, chapters alone when it does not.
  const contentsSections = useMemo<ManuscriptSection[]>(() => {
    if (!document) return [];
    const chaptersById = new Map(document.chapters.map((chapter) => [chapter.id, chapter]));
    const sections: ManuscriptSection[] = [];
    let lastChapterId: string | null = null;
    let chapterPosition = 0;
    for (const scene of document.scenes) {
      if (scene.chapterId !== lastChapterId) {
        lastChapterId = scene.chapterId;
        const chapter = scene.chapterId ? chaptersById.get(scene.chapterId) : undefined;
        if (chapter) {
          chapterPosition += 1;
          sections.push({
            key: `chapter-${chapter.id}`,
            kind: 'container',
            containerId: chapter.id,
            name: chapter.name,
            index: chapter.number ?? chapterPosition,
            containerType: 'chapter',
          });
        }
      }
      if (showSceneNames) {
        sections.push({
          key: `scene-${scene.id}`,
          kind: 'scene',
          scene: {
            id: scene.id,
            chapterId: scene.chapterId,
            name: scene.name,
            index: scene.number,
            body: null,
            isDeleted: false,
          },
          position: scene.number,
        });
      }
    }
    return sections;
  }, [document, showSceneNames]);

  // The header is set below, once the appearance action exists.

  // The linear bookmark: where this reading left off, kept on this device only.
  // It is automatic in both directions: the place writes itself while reading
  // (scroll debounce, a periodic save, and a flush on the way out) and a reopening
  // silently returns to it - no mark button, no resume offer.
  const isLinear = document?.kind === 'linear';
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const viewportHeightRef = useRef(0);
  const contentHeightRef = useRef(0);
  const sceneOffsetsRef = useRef(new Map<string, { chapterId: string | null; y: number }>());
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestOffsetRef = useRef(0);
  const [readingProgress, setReadingProgress] = useState(0);
  const [currentContentsIndex, setCurrentContentsIndex] = useState<number | null>(null);
  const pendingRestoreRef = useRef<DocumentPlace | null>(null);
  const restoreTriesRef = useRef(0);

  const savePlaceForOffset = useCallback(
    (offsetY: number) => {
      // Nothing measured yet: writing would store a zero fraction over a real place.
      if (contentHeightRef.current <= 0 || viewportHeightRef.current <= 0) return;
      const span = contentHeightRef.current - viewportHeightRef.current;
      const fraction = span > 0 ? Math.min(1, Math.max(0, offsetY / span)) : 0;
      let sceneId: string | null = null;
      let chapterId: string | null = null;
      const sorted = [...sceneOffsetsRef.current.entries()].sort((a, b) => a[1].y - b[1].y);
      for (const [id, entry] of sorted) {
        if (entry.y > offsetY + 96) break;
        sceneId = id;
        chapterId = entry.chapterId;
      }
      void saveDocumentPlace(storyId, publicationId, { fraction, sceneId, chapterId });
    },
    [storyId, publicationId],
  );

  // Lands the reader back where the last reading stopped, once sizes and scene
  // offsets exist. The scene anchor wins; the fraction is the fallback when the
  // scene has no registered offset after several layouts (e.g. it was cut since).
  const tryRestorePlace = useCallback(() => {
    const place = pendingRestoreRef.current;
    if (!place) return;
    // The reader has already moved: the saved place no longer gets a say.
    if (latestOffsetRef.current > 0) {
      pendingRestoreRef.current = null;
      return;
    }
    const span = contentHeightRef.current - viewportHeightRef.current;
    if (span <= 0) return;
    const anchored = place.sceneId ? sceneOffsetsRef.current.get(place.sceneId) : undefined;
    if (place.sceneId && !anchored) {
      restoreTriesRef.current += 1;
      if (restoreTriesRef.current <= 20) return;
    }
    pendingRestoreRef.current = null;
    const y = anchored ? anchored.y : place.fraction * span;
    scrollViewRef.current?.scrollTo({ y, animated: false });
  }, []);

  useEffect(() => {
    if (!isLinear || !document) return;
    let cancelled = false;
    void loadDocumentPlace(storyId, publicationId).then((place) => {
      if (cancelled || !place) return;
      const firstSceneId = document.scenes[0]?.id;
      const meaningful =
        place.fraction > 0.02 || (place.sceneId !== null && place.sceneId !== firstSceneId);
      if (!meaningful) return;
      pendingRestoreRef.current = place;
      restoreTriesRef.current = 0;
      tryRestorePlace();
    });
    return () => {
      cancelled = true;
    };
  }, [isLinear, document, storyId, publicationId, tryRestorePlace]);

  // The periodic write: reading a long screen without scrolling still leaves a place.
  useEffect(() => {
    if (!isLinear) return;
    const timer = setInterval(() => {
      // A pending restore still owns the place: writing the top here would erase it.
      if (pendingRestoreRef.current) return;
      savePlaceForOffset(latestOffsetRef.current);
    }, PLACE_AUTOSAVE_MS);
    return () => clearInterval(timer);
  }, [isLinear, savePlaceForOffset]);

  // Leaving mid-debounce must not lose the last stretch read.
  useEffect(
    () => () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        savePlaceForOffset(latestOffsetRef.current);
      }
    },
    [savePlaceForOffset],
  );

  // The reader's own font size, kept on this device like the text speed.
  const [fontScale, setFontScale] = useState(1);
  useEffect(() => {
    let cancelled = false;
    void loadDocumentFontScale().then((scale) => {
      if (!cancelled) setFontScale(scale);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const changeFontScale = useCallback(
    (delta: number) => {
      const next = clampDocumentFontScale(fontScale + delta);
      setFontScale(next);
      void saveDocumentFontScale(next);
    },
    [fontScale],
  );
  const toggleAppearance = useCallback(() => {
    setPanel((current) => (current === 'appearance' ? null : 'appearance'));
  }, []);
  const toggleContents = useCallback(() => {
    setPanel((current) => (current === 'contents' ? null : 'contents'));
  }, []);

  useScreenHeader({
    target: 'parent',
    title: document?.title ?? t('showcase_document_title'),
    actions: [
      {
        id: 'reader-contents',
        icon: 'list-outline',
        label: labels?.contents ?? t('manuscript_index_title'),
        active: panel === 'contents',
        visible: isLinear && contentsSections.length > 0,
        onPress: toggleContents,
      },
      {
        id: 'reader-appearance',
        icon: 'options-outline',
        label: t('reader_appearance'),
        active: panel === 'appearance',
        visible: isLinear,
        onPress: toggleAppearance,
      },
    ],
  });

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!isLinear) return;
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    contentHeightRef.current = contentSize.height;
    viewportHeightRef.current = layoutMeasurement.height;
    latestOffsetRef.current = contentOffset.y;
    const span = contentSize.height - layoutMeasurement.height;
    setReadingProgress(span > 0 ? Math.min(1, Math.max(0, contentOffset.y / span)) : 0);
    // Where the index highlight sits: the last scene passed, or its chapter when scenes stay unnamed.
    let currentSceneId: string | null = null;
    let currentChapterId: string | null = null;
    for (const [id, entry] of sceneOffsetsRef.current) {
      if (entry.y > contentOffset.y + 96) break;
      currentSceneId = id;
      currentChapterId = entry.chapterId;
    }
    const nextContentsIndex = showSceneNames
      ? contentsSections.findIndex(
          (section) => section.kind === 'scene' && section.scene.id === currentSceneId,
        )
      : contentsSections.findIndex(
          (section) =>
            section.kind === 'container' &&
            currentChapterId !== null &&
            section.containerId === currentChapterId,
        );
    setCurrentContentsIndex(nextContentsIndex >= 0 ? nextContentsIndex : null);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      savePlaceForOffset(latestOffsetRef.current);
    }, 600);
    tryRestorePlace();
  };

  const handleSceneLayout = useCallback(
    (sceneId: string, chapterId: string | null, y: number) => {
      sceneOffsetsRef.current.set(sceneId, { chapterId, y });
      tryRestorePlace();
    },
    [tryRestorePlace],
  );

  if (missing) {
    return <ScreenError message={t('server_not_found')} onGoBack={() => navigation.goBack()} />;
  }
  if (reader.state.status === 'loading') {
    const percent =
      reader.state.progress != null ? ` ${Math.round(reader.state.progress * 100)}%` : '';
    return <ScreenLoading message={`${t('loading')}${percent}`} />;
  }
  if (reader.state.status === 'error' || !document || !labels) {
    const kind = reader.state.status === 'error' ? reader.state.error : 'failed';
    return (
      <ScreenError message={t(`showcase_document_${kind}`)} onGoBack={() => navigation.goBack()} />
    );
  }

  const mediaUriById = reader.state.loaded.mediaUriById;
  const togglePanel = (next: Exclude<Panel, null>) =>
    setPanel((current) => (current === next ? null : next));

  const branchingBar =
    document.kind === 'branching' ? (
      <View style={styles.bar}>
        <Button variant="secondary" onPress={reader.back} disabled={reader.steps.length < 2}>
          {labels.back}
        </Button>
        <Button variant="secondary" onPress={() => togglePanel('path')}>
          {labels.path}
        </Button>
        <Button variant="secondary" onPress={() => togglePanel('inventory')}>
          {labels.inventory}
        </Button>
        <Button variant="secondary" onPress={() => togglePanel('saves')}>
          {labels.saves}
        </Button>
        <Button variant="secondary" onPress={() => togglePanel('appearance')}>
          {labels.appearance}
        </Button>
        <Button variant="secondary" onPress={reader.restart}>
          {labels.restart}
        </Button>
      </View>
    ) : null;

  const handleContentsSelect = (sectionIndex: number) => {
    const section = contentsSections[sectionIndex];
    if (!section) return;
    // The picked place wins over any silent return still landing.
    pendingRestoreRef.current = null;
    const sceneId =
      section.kind === 'scene'
        ? section.scene.id
        : section.kind === 'container'
          ? (document.scenes.find((scene) => scene.chapterId === section.containerId)?.id ?? null)
          : null;
    const y = sceneId ? sceneOffsetsRef.current.get(sceneId)?.y : undefined;
    if (y != null) scrollViewRef.current?.scrollTo({ y, animated: false });
    setPanel(null);
  };

  const contentsModal = isLinear ? (
    <ManuscriptIndexModal
      visible={panel === 'contents'}
      sections={contentsSections}
      currentSectionIndex={currentContentsIndex}
      looseHeadingLabel={t('export_manuscript_loose_heading')}
      chapterOnly={!showSceneNames}
      onSelectSection={handleContentsSelect}
      onClose={() => setPanel(null)}
    />
  ) : null;

  const appearanceModal = (
    <ReaderAppearanceModal
      visible={panel === 'appearance'}
      title={labels.appearance}
      fontScale={fontScale}
      onChangeFontScale={changeFontScale}
      speed={document.kind === 'branching' ? reader.speed : undefined}
      onSpeedChange={
        document.kind === 'branching' ? (speed) => void reader.setSpeed(speed) : undefined
      }
      onClose={() => setPanel(null)}
    />
  );

  const pathPanel =
    panel === 'path' ? (
      <View style={styles.panel}>
        {reader.steps.map((step, index) => {
          const scene = document.scenes.find((entry) => entry.id === step.s);
          const label =
            document.showSceneNames !== false && scene?.name
              ? scene.name
              : `${labels.scene} ${scene?.number ?? index + 1}`;
          return (
            <Text key={`${step.s}-${index}`} style={styles.panelLine}>
              {`${index + 1}. ${label}`}
            </Text>
          );
        })}
      </View>
    ) : null;

  const inventoryPanel =
    panel === 'inventory' ? (
      <View style={styles.panel}>
        {reader.readingState.inventory.length === 0 ? (
          <Text style={styles.panelLine}>{labels.inventoryEmpty}</Text>
        ) : (
          reader.readingState.inventory.map((itemId) => (
            <Text key={itemId} style={styles.panelLine}>
              {document.items[itemId] ?? itemId}
            </Text>
          ))
        )}
      </View>
    ) : null;

  const savesPanel =
    panel === 'saves' ? (
      <View style={styles.panel}>
        <View style={styles.saveRow}>
          <TextInput
            value={saveName}
            onChangeText={setSaveName}
            placeholder={labels.saveName}
            placeholderTextColor={colors.textSecondary}
            style={[styles.saveInput, { color: colors.text, borderColor: colors.border }]}
          />
          <Button
            onPress={() => {
              reader.createSave(saveName);
              setSaveName('');
            }}
          >
            {labels.save}
          </Button>
        </View>
        <Text style={styles.panelLine}>{labels.autosave}</Text>
        {reader.saves.map((save) => (
          <View key={save.id} style={styles.saveRow}>
            <Text style={styles.panelLine}>{save.name}</Text>
            <Button variant="secondary" onPress={() => reader.restoreSteps(save.steps)}>
              {labels.load}
            </Button>
            <Button variant="secondary" onPress={() => reader.deleteSave(save.id)}>
              {labels.remove}
            </Button>
          </View>
        ))}
        {reader.saves.length === 0 ? <Text style={styles.panelLine}>{labels.noSaves}</Text> : null}
      </View>
    ) : null;

  // The branching headings and prompt wear the reader's font size like the scene text does.
  const scaledTitle = { fontSize: Math.round(typography.title.fontSize * fontScale) };
  const scaledBody = {
    fontSize: Math.round(typography.body.fontSize * fontScale),
    lineHeight: Math.round(typography.body.lineHeight * fontScale),
  };
  const scaledLabel = { fontSize: Math.round(typography.label.fontSize * fontScale) };

  const branchingBody =
    document.kind === 'branching' ? (
      reader.steps.length === 0 || !currentScene ? (
        <View>
          <Text style={[styles.title, scaledTitle]} accessibilityRole="header">
            {document.title}
          </Text>
          {document.author ? (
            <Text style={[styles.byline, scaledBody]}>{document.author}</Text>
          ) : null}
          {document.start.prompt ? (
            <Text style={[styles.prompt, scaledBody]}>{document.start.prompt}</Text>
          ) : null}
          {document.start.options.length === 0 ? (
            <Text style={styles.prompt}>{labels.empty}</Text>
          ) : (
            document.start.options.map((option) => (
              <Button key={option.to} onPress={() => reader.begin(option.to)}>
                {document.start.prompt ? option.text : labels.newGame}
              </Button>
            ))
          )}
        </View>
      ) : (
        <View>
          {currentScene.name && document.showSceneNames !== false ? (
            <Text style={[styles.sceneName, scaledLabel]} accessibilityRole="header">
              {currentScene.name}
            </Text>
          ) : null}
          <Pressable onPress={reveal.completeNow}>
            <DocumentSceneBlocks
              blocks={currentScene.blocks}
              mediaUriById={mediaUriById}
              visibleChars={reveal.visibleChars}
              fontScale={fontScale}
            />
          </Pressable>
          {reveal.complete ? (
            currentScene.choices.length > 0 ? (
              <View style={styles.choices}>
                {currentScene.choices.map((choice) => {
                  const open = choice.to !== null && reader.isChoiceAvailable(choice.i);
                  return (
                    <Button
                      key={choice.i}
                      variant={open ? 'primary' : 'secondary'}
                      disabled={!open}
                      onPress={() => reader.choose(choice.i)}
                    >
                      {choice.text}
                    </Button>
                  );
                })}
              </View>
            ) : (
              <Text style={styles.theEnd}>{labels.theEnd}</Text>
            )
          ) : null}
        </View>
      )
    ) : (
      <LinearStoryDocument
        document={document}
        mediaUriById={mediaUriById}
        fontScale={fontScale}
        onSceneLayout={handleSceneLayout}
      />
    );

  return (
    <>
      {isLinear ? (
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${Math.round(readingProgress * 100)}%` }]} />
        </View>
      ) : null}
      <ScrollView
        ref={scrollViewRef}
        style={styles.screen}
        contentContainerStyle={styles.content}
        onLayout={(event) => {
          viewportHeightRef.current = event.nativeEvent.layout.height;
        }}
        onContentSizeChange={(_width, height) => {
          contentHeightRef.current = height;
          tryRestorePlace();
        }}
        onScroll={handleScroll}
        scrollEventThrottle={250}
      >
        {branchingBody}
        {branchingBar}
        {pathPanel}
        {inventoryPanel}
        {savesPanel}
      </ScrollView>
      {contentsModal}
      {appearanceModal}
    </>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    content: { padding: space.lg, paddingBottom: space.xl * 2 },
    title: {
      ...typography.title,
      color: colors.text,
      textAlign: 'center',
      marginTop: space.xl,
      marginBottom: space.sm,
    },
    byline: {
      ...typography.body,
      color: colors.textSecondary,
      textAlign: 'center',
      marginBottom: space.lg,
    },
    prompt: { ...typography.body, color: colors.text, textAlign: 'center', marginBottom: space.lg },
    sceneName: {
      ...typography.label,
      color: colors.textSecondary,
      textAlign: 'center',
      marginTop: space.lg,
      marginBottom: space.md,
    },
    progressTrack: { height: 3, backgroundColor: colors.border },
    progressFill: { height: '100%', backgroundColor: colors.primary },
    choices: { gap: space.sm, marginTop: space.lg },
    theEnd: {
      ...typography.label,
      color: colors.text,
      textAlign: 'center',
      marginTop: space.xl,
    },
    bar: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.xl },
    panel: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      padding: space.md,
      marginTop: space.md,
      gap: space.sm,
    },
    panelTitle: { ...typography.label, color: colors.text },
    panelLine: { ...typography.body, color: colors.text },
    saveRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      flexWrap: 'wrap',
    },
    saveInput: {
      flexGrow: 1,
      flexBasis: 0,
      minWidth: 160,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
    },
  });

export default ShowcaseDocumentReaderScreen;
