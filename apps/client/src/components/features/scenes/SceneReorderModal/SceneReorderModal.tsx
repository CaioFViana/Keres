import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import type { SceneSelect } from '@/src/db/schema';
import { useBindChapterStore } from '@/src/hooks/chapter/useBindChapterStore';
import type { ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { buildReorderItems } from '@keres/shared';
import { SingleSelectPill } from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import ReorderModal from '@/src/components/common/modals/ReorderModal/ReorderModal';

interface SceneReorderModalProps {
  isVisible: boolean;
  onClose: () => void;
  storyId: string;
  scenes: SceneSelect[];
  onReorderConfirm: (
    chapterId: string,
    newOrder: { id: string; newIndex: number }[],
  ) => Promise<void>;
  initialChapterId?: string | null;
}

const SceneReorderModal: React.FC<SceneReorderModalProps> = ({
  isVisible,
  onClose,
  storyId,
  scenes,
  onReorderConfirm,
  initialChapterId = null,
}) => {
  const { t } = useTranslation();
  const { chapters } = useBindChapterStore(storyId, isVisible);

  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(initialChapterId);

  const [prevInitialChapterId, setPrevInitialChapterId] = useState(initialChapterId);
  const [prevIsVisible, setPrevIsVisible] = useState(isVisible);
  if (initialChapterId !== prevInitialChapterId || isVisible !== prevIsVisible) {
    setPrevInitialChapterId(initialChapterId);
    setPrevIsVisible(isVisible);
    if (isVisible) setSelectedChapterId(initialChapterId);
  }

  const sortedScenesInChapter = useMemo(() => {
    if (!selectedChapterId) return [];
    return scenes
      .filter((scene) => scene.chapterId === selectedChapterId)
      .sort((a, b) => a.index - b.index);
  }, [scenes, selectedChapterId]);

  const chapterOptions = useMemo(
    () => chapters.map((chapter) => ({ label: chapter.name, value: chapter.id })),
    [chapters],
  );
  const isChapterLocked = Boolean(initialChapterId);

  const handleConfirm = useCallback(
    async (reordered: SceneSelect[]) => {
      if (!selectedChapterId) return;
      await onReorderConfirm(
        selectedChapterId,
        buildReorderItems(reordered, (scene) => scene.id),
      );
    },
    [selectedChapterId, onReorderConfirm],
  );

  const styles = useThemedStyles(createStyles);

  return (
    <ReorderModal<SceneSelect>
      isVisible={isVisible}
      onClose={onClose}
      title={t('reorder_scenes_title')}
      items={sortedScenesInChapter}
      getId={(scene) => scene.id}
      getLabel={(scene) => scene.name}
      onReorderConfirm={handleConfirm}
      confirmDisabled={!selectedChapterId || sortedScenesInChapter.length === 0}
      headerExtra={
        isChapterLocked ? undefined : (
          <View style={styles.chapterSelectContainer}>
            <SingleSelectPill
              options={chapterOptions}
              value={selectedChapterId}
              onValueChange={setSelectedChapterId}
              placeholder={t('select_chapter_to_reorder')}
              multiple={false}
              noOptionsText={t('no_chapters_available')}
            />
          </View>
        )
      }
      emptyListComponent={
        <Text style={styles.emptyListText}>
          {selectedChapterId ? t('no_scenes_in_chapter') : t('select_chapter_to_view_scenes')}
        </Text>
      }
    />
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    chapterSelectContainer: {
      marginBottom: 20,
      zIndex: 2000, // Ensure dropdown is above other elements
    },
    emptyListText: {
      textAlign: 'center',
      color: colors.textSecondary,
      marginTop: 20,
    },
  });

export default SceneReorderModal;
