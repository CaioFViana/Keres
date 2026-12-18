import type { StoryDocument } from '@keres/shared';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { DocumentSceneBlocks } from '@/src/components/features/showcase/DocumentSceneBlocks';
import type { ThemeColors } from '@/src/theme';
import { space, typography } from '@/src/theme/tokens';
import { useThemedStyles } from '@/src/theme/useThemedStyles';

/** Full linear reading: chapters and scenes in order, all text shown. */
export function LinearStoryDocument({
  document,
  mediaUriById,
  fontScale = 1,
  onSceneLayout,
}: {
  document: StoryDocument;
  mediaUriById: Readonly<Record<string, string>>;
  fontScale?: number;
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
          {scene.name && document.showSceneNames !== false ? (
            <Text style={styles.sceneName}>{scene.name}</Text>
          ) : null}
          <DocumentSceneBlocks
            blocks={scene.blocks}
            mediaUriById={mediaUriById}
            visibleChars={null}
            fontScale={fontScale}
          />
        </View>
      ))}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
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
    chapterBreak: {
      alignItems: 'center',
      marginTop: space.xl * 2,
      marginBottom: space.md,
    },
    chapterBreakFirst: { marginTop: space.lg },
    chapterRule: {
      width: 64,
      height: 2,
      backgroundColor: colors.textSecondary,
      opacity: 0.45,
      marginBottom: space.lg,
    },
    chapter: {
      ...typography.title,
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
  });

export default LinearStoryDocument;
