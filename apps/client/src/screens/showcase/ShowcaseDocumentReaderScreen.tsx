import type { StoryDocument, TextSpeed } from '@keres/shared';
import { TEXT_SPEEDS } from '@keres/shared';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollViewInstance } from 'react-native';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Button from '@/src/components/common/controls/Button/Button';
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
  type DocumentPlace,
  loadDocumentPlace,
  saveDocumentPlace,
} from '@/src/services/showcase/storyDocumentReader';
import { useShowcaseSource } from './useShowcaseSource';
import { useStoryDocumentReader } from './useStoryDocumentReader';

type Route = RouteProp<ShowcaseStackParamList, 'ShowcaseDocumentReader'>;
type Navigation = NativeStackNavigationProp<ShowcaseStackParamList, 'ShowcaseDocumentReader'>;

type Panel = 'path' | 'inventory' | 'saves' | 'speed' | null;

const SPEED_LABEL_KEYS: Record<TextSpeed, string> = {
  instant: 'reader_speed_instant',
  fast: 'reader_speed_fast',
  normal: 'reader_speed_normal',
  slow: 'reader_speed_slow',
};

/** Full linear reading: chapters and scenes in order, all text shown. */
function LinearDocument({
  document,
  mediaUriById,
  onSceneLayout,
}: {
  document: StoryDocument;
  mediaUriById: Readonly<Record<string, string>>;
  onSceneLayout?: (sceneId: string, chapterId: string | null, y: number) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const sections = useMemo(() => {
    const chaptersById = new Map(document.chapters.map((chapter) => [chapter.id, chapter]));
    const out: {
      scene: StoryDocument['scenes'][number];
      chapterName: string | null;
      chapterId: string | null;
    }[] = [];
    let lastChapterId: string | null = null;
    for (const scene of document.scenes) {
      const chapterChanged = scene.chapterId !== lastChapterId;
      lastChapterId = scene.chapterId;
      const chapter = scene.chapterId ? chaptersById.get(scene.chapterId) : undefined;
      out.push({
        scene,
        chapterName: chapterChanged && chapter ? chapter.name : null,
        chapterId: scene.chapterId ?? null,
      });
    }
    return out;
  }, [document]);
  return (
    <View>
      <Text style={styles.title} accessibilityRole="header">
        {document.title}
      </Text>
      {document.author ? <Text style={styles.byline}>{document.author}</Text> : null}
      {sections.map(({ scene, chapterName, chapterId }, index) => (
        <View
          key={scene.id}
          onLayout={
            onSceneLayout
              ? (event) => onSceneLayout(scene.id, chapterId, event.nativeEvent.layout.y)
              : undefined
          }
        >
          {chapterName ? (
            <View style={[styles.chapterBreak, index === 0 ? styles.chapterBreakFirst : null]}>
              <View style={styles.chapterRule} />
              <Text style={styles.chapter} accessibilityRole="header">
                {chapterName}
              </Text>
            </View>
          ) : null}
          {scene.name ? <Text style={styles.sceneName}>{scene.name}</Text> : null}
          <DocumentSceneBlocks
            blocks={scene.blocks}
            mediaUriById={mediaUriById}
            visibleChars={null}
          />
        </View>
      ))}
    </View>
  );
}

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

  useScreenHeader({
    target: 'parent',
    title: document?.title ?? t('showcase_document_title'),
  });

  // The linear bookmark: where this reading left off, kept on this device only.
  // Saving tracks the scroll (debounced, and flushed on the way out); restoring waits
  // until the layout is known, then jumps to the scene last passed, or the fraction.
  const isLinear = document?.kind === 'linear';
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const viewportHeightRef = useRef(0);
  const contentHeightRef = useRef(0);
  const sceneOffsetsRef = useRef(new Map<string, { chapterId: string | null; y: number }>());
  const restorePlaceRef = useRef<DocumentPlace | null>(null);
  const restoredRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestOffsetRef = useRef(0);

  const tryRestore = useCallback(() => {
    if (restoredRef.current) return;
    const place = restorePlaceRef.current;
    if (!place) return;
    const anchored = place.sceneId ? sceneOffsetsRef.current.get(place.sceneId) : undefined;
    if (place.sceneId && sceneOffsetsRef.current.size === 0) return;
    if (viewportHeightRef.current <= 0 || contentHeightRef.current <= 0) return;
    const span = contentHeightRef.current - viewportHeightRef.current;
    const y = anchored ? anchored.y : span > 0 ? place.fraction * span : 0;
    restoredRef.current = true;
    scrollViewRef.current?.scrollTo({ y, animated: false });
  }, []);

  const savePlaceForOffset = useCallback(
    (offsetY: number) => {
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

  useEffect(() => {
    if (!isLinear) return;
    let cancelled = false;
    void loadDocumentPlace(storyId, publicationId).then((place) => {
      if (cancelled) return;
      restorePlaceRef.current = place;
      tryRestore();
    });
    return () => {
      cancelled = true;
    };
  }, [isLinear, storyId, publicationId, tryRestore]);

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

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!isLinear) return;
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    contentHeightRef.current = contentSize.height;
    viewportHeightRef.current = layoutMeasurement.height;
    latestOffsetRef.current = contentOffset.y;
    // A scroll reports the real sizes; if the layout events somehow beat the saved
    // place to it, the first scroll is the last chance to land on the bookmark.
    tryRestore();
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      savePlaceForOffset(latestOffsetRef.current);
    }, 600);
  };

  const handleSceneLayout = useCallback(
    (sceneId: string, chapterId: string | null, y: number) => {
      sceneOffsetsRef.current.set(sceneId, { chapterId, y });
      tryRestore();
    },
    [tryRestore],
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
        <Button variant="secondary" onPress={() => togglePanel('speed')}>
          {labels.appearance}
        </Button>
        <Button variant="secondary" onPress={reader.restart}>
          {labels.restart}
        </Button>
      </View>
    ) : null;

  const speedPanel =
    panel === 'speed' ? (
      <View style={styles.panel}>
        <Text style={styles.panelTitle}>{t('reader_text_speed')}</Text>
        <View style={styles.panelRow}>
          {TEXT_SPEEDS.map((speed) => (
            <Button
              key={speed}
              variant={reader.speed === speed ? 'primary' : 'secondary'}
              onPress={() => void reader.setSpeed(speed)}
            >
              {t(SPEED_LABEL_KEYS[speed])}
            </Button>
          ))}
        </View>
      </View>
    ) : null;

  const pathPanel =
    panel === 'path' ? (
      <View style={styles.panel}>
        {reader.steps.map((step, index) => {
          const scene = document.scenes.find((entry) => entry.id === step.s);
          const label = scene?.name || `${labels.scene} ${scene?.number ?? index + 1}`;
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

  const branchingBody =
    document.kind === 'branching' ? (
      reader.steps.length === 0 || !currentScene ? (
        <View>
          <Text style={styles.title} accessibilityRole="header">
            {document.title}
          </Text>
          {document.author ? <Text style={styles.byline}>{document.author}</Text> : null}
          {document.start.prompt ? (
            <Text style={styles.prompt}>{document.start.prompt}</Text>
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
          {currentScene.name ? (
            <Text style={styles.sceneName} accessibilityRole="header">
              {currentScene.name}
            </Text>
          ) : null}
          <Pressable onPress={reveal.completeNow}>
            <DocumentSceneBlocks
              blocks={currentScene.blocks}
              mediaUriById={mediaUriById}
              visibleChars={reveal.visibleChars}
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
      <LinearDocument
        document={document}
        mediaUriById={mediaUriById}
        onSceneLayout={handleSceneLayout}
      />
    );

  return (
    <ScrollView
      ref={scrollViewRef}
      style={styles.screen}
      contentContainerStyle={styles.content}
      onLayout={(event) => {
        viewportHeightRef.current = event.nativeEvent.layout.height;
        tryRestore();
      }}
      onContentSizeChange={(_width, height) => {
        contentHeightRef.current = height;
        tryRestore();
      }}
      onScroll={handleScroll}
      scrollEventThrottle={250}
    >
      {branchingBody}
      {branchingBar}
      {speedPanel}
      {pathPanel}
      {inventoryPanel}
      {savesPanel}
    </ScrollView>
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
    chapterBreak: {
      alignItems: 'center',
      marginTop: space.xl * 2,
      marginBottom: space.md,
    },
    chapterBreakFirst: { marginTop: space.lg },
    chapterRule: {
      width: 48,
      height: 1,
      backgroundColor: colors.border,
      marginBottom: space.lg,
    },
    chapter: {
      ...typography.sectionTitle,
      color: colors.text,
      textAlign: 'center',
    },
    sceneName: {
      ...typography.label,
      color: colors.textSecondary,
      textAlign: 'center',
      marginTop: space.lg,
      marginBottom: space.md,
    },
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
    panelRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    saveRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      flexWrap: 'wrap',
    },
    saveInput: {
      flexGrow: 1,
      minWidth: 160,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
    },
  });

export default ShowcaseDocumentReaderScreen;
