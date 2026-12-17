import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { ChoiceSelect, SceneSelect, TagSelect } from '@/src/db/schema';
import { toSceneListItemData } from '@/src/utils/scene/sceneListItemData';
import { useTheme } from '@/src/theme';
import SceneListItem from '@/src/components/features/list-items/SceneListItem';
import ChapterSceneBranchTree from './ChapterSceneBranchTree';

type SceneListSort = 'name' | 'index' | 'createdAt' | 'updatedAt';

interface Props {
  storyType: 'linear' | 'branching' | undefined;
  scenes: SceneSelect[];
  allChapterScenes?: SceneSelect[];
  choices: ChoiceSelect[];
  canEdit: boolean;
  onOpenScene: (sceneId: string) => void;
  onToggleFavorite: (sceneId: string, isFavorite: boolean) => void;
  onAddScene: () => void;
  onReorderScenes: () => void;
  /** Unchaptered scenes have no 1..N: default is name, and reorder is hidden. */
  unchaptered?: boolean;
  sortBy?: string | null;
  sortDirection?: 'asc' | 'desc';
  expandedSceneIds: ReadonlySet<string>;
  onSceneExpandedChange: (sceneId: string, isExpanded: boolean) => void;
  tagsBySceneId?: ReadonlyMap<string, TagSelect[]>;
  /** Opens title-only capture for this group; absent hides the quick-add button entirely. */
  onQuickAddPress?: () => void;
  quickAddTestID?: string;
}

const ChapterScenesList: React.FC<Props> = ({
  storyType,
  scenes,
  allChapterScenes = scenes,
  choices,
  canEdit,
  onOpenScene,
  onToggleFavorite,
  onAddScene,
  onReorderScenes,
  unchaptered = false,
  sortBy = 'index',
  sortDirection = 'asc',
  expandedSceneIds,
  onSceneExpandedChange,
  tagsBySceneId,
  onQuickAddPress,
  quickAddTestID,
}) => {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const showQuickAdd = canEdit && onQuickAddPress !== undefined;
  const sorted = useMemo(() => {
    const direction = sortDirection === 'desc' ? -1 : 1;
    const key: SceneListSort =
      unchaptered && (sortBy === 'index' || !sortBy)
        ? 'name'
        : sortBy === 'name' || sortBy === 'createdAt' || sortBy === 'updatedAt'
          ? sortBy
          : 'index';
    return [...scenes].sort((a, b) => {
      const by =
        key === 'name'
          ? a.name.localeCompare(b.name)
          : key === 'createdAt'
            ? a.createdAt.getTime() - b.createdAt.getTime()
            : key === 'updatedAt'
              ? a.updatedAt.getTime() - b.updatedAt.getTime()
              : a.index - b.index;
      return by * direction || a.id.localeCompare(b.id);
    });
  }, [scenes, sortBy, sortDirection, unchaptered]);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        titleRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
        title: { color: colors.textSecondary, fontSize: 12, fontWeight: '700', flex: 1 },
        add: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 },
        addText: { color: colors.primary, fontSize: 12, fontWeight: '700' },
        empty: { color: colors.textSecondary, fontSize: 13, paddingVertical: 8 },
      }),
    [colors],
  );

  return (
    <View>
      <View style={styles.titleRow}>
        <Text style={styles.title}>
          {t(
            sorted.length === 1
              ? 'chapter_outline_scene_count_one'
              : 'chapter_outline_scene_count_other',
            { count: sorted.length },
          )}
        </Text>
        {canEdit && (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {sorted.length > 1 && !unchaptered && (
              <TouchableOpacity style={styles.add} onPress={onReorderScenes}>
                <Ionicons name="swap-vertical" size={16} color={colors.primary} />
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.add} onPress={onAddScene}>
              <Ionicons name="add" size={16} color={colors.primary} />
              <Text style={styles.addText}>{t('add_scene')}</Text>
            </TouchableOpacity>
            {showQuickAdd && (
              <TouchableOpacity
                style={styles.add}
                onPress={onQuickAddPress}
                accessibilityRole="button"
                accessibilityLabel={t('quick_add_scene')}
                testID={quickAddTestID ? `${quickAddTestID}-button` : 'quick-add-scene-button'}
              >
                <Ionicons name="flash-outline" size={16} color={colors.primary} />
                <Text style={styles.addText}>{t('quick_add_scene')}</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
      {!sorted.length ? (
        <Text style={styles.empty}>{t('no_scenes_in_chapter')}</Text>
      ) : storyType === 'branching' ? (
        <ChapterSceneBranchTree
          scenes={sorted}
          allChapterScenes={allChapterScenes}
          choices={choices}
          onOpenScene={onOpenScene}
          onToggleFavorite={onToggleFavorite}
          expandedSceneIds={expandedSceneIds}
          onSceneExpandedChange={onSceneExpandedChange}
          tagsBySceneId={tagsBySceneId}
        />
      ) : (
        sorted.map((scene) => (
          <SceneListItem
            key={scene.id}
            scene={toSceneListItemData(scene, tagsBySceneId?.get(scene.id))}
            storyType="linear"
            density="nested"
            onViewDetails={onOpenScene}
            onToggleFavorite={onToggleFavorite}
            isExpanded={expandedSceneIds.has(scene.id)}
            onExpandedChange={(isExpanded) => onSceneExpandedChange(scene.id, isExpanded)}
          />
        ))
      )}
    </View>
  );
};

export default ChapterScenesList;
