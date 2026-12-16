import type { StoryDocument, TextSpeed } from '@keres/shared';
import { TEXT_SPEEDS } from '@keres/shared';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
} from '@/src/navigation/stacks/StorySelectionStack';
import { type ThemeColors, useTheme } from '@/src/theme';
import { space, typography } from '@/src/theme/tokens';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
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
}: {
  document: StoryDocument;
  mediaUriById: Readonly<Record<string, string>>;
}) {
  const styles = useThemedStyles(createStyles);
  const sections = useMemo(() => {
    const chaptersById = new Map(document.chapters.map((chapter) => [chapter.id, chapter]));
    const out: { scene: StoryDocument['scenes'][number]; chapterName: string | null }[] = [];
    let lastChapterId: string | null = null;
    for (const scene of document.scenes) {
      const chapterChanged = scene.chapterId !== lastChapterId;
      lastChapterId = scene.chapterId;
      const chapter = scene.chapterId ? chaptersById.get(scene.chapterId) : undefined;
      out.push({ scene, chapterName: chapterChanged && chapter ? chapter.name : null });
    }
    return out;
  }, [document]);
  return (
    <View>
      <Text style={styles.title} accessibilityRole="header">
        {document.title}
      </Text>
      {document.author ? <Text style={styles.byline}>{document.author}</Text> : null}
      {sections.map(({ scene, chapterName }) => (
        <View key={scene.id}>
          {chapterName ? (
            <Text style={styles.chapter} accessibilityRole="header">
              {chapterName}
            </Text>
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
      <LinearDocument document={document} mediaUriById={mediaUriById} />
    );

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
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
    chapter: {
      ...typography.sectionTitle,
      color: colors.text,
      marginTop: space.xl,
      marginBottom: space.md,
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
