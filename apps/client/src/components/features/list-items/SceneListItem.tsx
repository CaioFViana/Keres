import React from 'react';
import { Text, View } from 'react-native';
import type { SceneListItemData } from '@/src/utils/scene/sceneListItemData';
import { useTheme } from '@/src/theme';

import GenericExpandedListItemWithActions from '@/src/components/common/lists/GenericExpandedListItemWithActions/GenericExpandedListItemWithActions';
import ListItemTitle from '@/src/components/features/list-items/ListItemTitle';
import TagList from '@/src/components/common/display/TagList/TagList';
import { createReferenceListItemStyles } from '@/src/components/features/list-items/styles/sharedListItemStyles';

interface SceneListItemProps {
  scene: SceneListItemData;
  storyType: 'linear' | 'branching' | undefined;
  onToggleFavorite: (sceneId: string, isFavorite: boolean) => void;
  onViewDetails: (sceneId: string) => void;
  density?: 'default' | 'nested';
  isExpanded?: boolean;
  onExpandedChange?: (isExpanded: boolean) => void;
}

const SceneListItem: React.FC<SceneListItemProps> = ({
  scene,
  storyType,
  onToggleFavorite,
  onViewDetails,
  density,
  isExpanded,
  onExpandedChange,
}) => {
  const { colors } = useTheme();

  const styles = createReferenceListItemStyles(colors);

  const renderHeaderContent = (scn: SceneListItemData) => (
    <ListItemTitle
      // The scene's index is already the human count: 1..N within the chapter, the same convention
      // as the chapters (see `StoryIndexService`).
      text={storyType === 'linear' && scn.chapterId ? `${scn.index}. ${scn.name}` : scn.name}
      headerLeftStyle={styles.headerLeft}
      nameStyle={styles.name}
    />
  );

  const renderExpandedContent = () => (
    <View>
      {scene.summaryText && <Text style={styles.summaryText}>{scene.summaryText}</Text>}
      {scene.notesText && <Text style={styles.notesText}>{scene.notesText}</Text>}
      {scene.tags.length > 0 && <TagList tags={scene.tags} />}
    </View>
  );

  return (
    <GenericExpandedListItemWithActions
      item={scene}
      onToggleFavorite={onToggleFavorite}
      onViewDetails={onViewDetails}
      entityType="Scene"
      renderHeaderContent={renderHeaderContent}
      renderExpandedContent={renderExpandedContent}
      density={density}
      isExpanded={isExpanded}
      onExpandedChange={onExpandedChange}
    />
  );
};

export default SceneListItem;
