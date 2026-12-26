import { Ionicons } from '@expo/vector-icons';
import type { Story } from '@keres/shared/entities/story/Story';
import type { ThemeColors } from '@keres/shared';
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import CoverImage from '@/src/components/common/display/CoverImage/CoverImage';
import { useStoryPendingUpdates } from '@/src/state/ui/storyPendingStore';
import { useThemeColors } from '@/src/theme/useThemeColors';

export type StorySelectionListItemProps = {
  story: Story;
  serverName: string | undefined;
  onSelectStory: (story: Story) => void;
  onToggleFavorite: (storyId: string, currentFavoriteStatus: boolean) => void;
  onEditStory: (storyId: string) => void;
};

/**
 * Catalog card for the story picker: keeps each story's theme identity via an accent
 * stripe and themed surface, without the heavy full-bleed border of the old row.
 */
const StorySelectionListItem: React.FC<StorySelectionListItemProps> = ({
  story,
  serverName,
  onSelectStory,
  onToggleFavorite,
  onEditStory,
}) => {
  const { t } = useTranslation();
  const theme = useThemeColors(story.theme);
  const styles = useMemo(() => createStyles(theme), [theme]);
  // Server operations this device has not applied yet (the same count the digest lines use).
  const pendingUpdates = useStoryPendingUpdates(story.id);

  const typeIcon = story.type === 'branching' ? 'git-branch-outline' : 'book-outline';
  const typeLabel = story.type === 'branching' ? t('branching') : t('linear');
  const metaParts = [
    story.genre?.trim() || null,
    story.serverId ? serverName || story.serverId : null,
  ].filter(Boolean) as string[];

  return (
    <Pressable
      onPress={() => onSelectStory(story)}
      accessibilityRole="button"
      accessibilityLabel={
        pendingUpdates > 0
          ? `${story.title}, ${t('story_pending_updates', { count: pendingUpdates })}`
          : story.title
      }
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
    >
      <View style={styles.accent} />
      {story.coverGalleryId ? (
        <View style={styles.cover}>
          <CoverImage
            galleryId={story.coverGalleryId}
            width={46}
            height={66}
            testID={`story-cover-${story.id}`}
          />
        </View>
      ) : null}
      <View style={styles.body}>
        <Text style={styles.title} numberOfLines={2}>
          {story.title}
        </Text>

        <View style={styles.metaRow}>
          <View style={styles.typeBadge}>
            <Ionicons name={typeIcon} size={14} color={theme.primary} />
            <Text style={styles.typeBadgeText}>{typeLabel}</Text>
          </View>
          {metaParts.length > 0 ? (
            <Text style={styles.metaText} numberOfLines={1}>
              {metaParts.join(' · ')}
            </Text>
          ) : null}
          {pendingUpdates > 0 ? (
            <View style={styles.pendingBadge} testID={`story-pending-updates-${story.id}`}>
              <Text style={styles.pendingBadgeText}>
                {pendingUpdates > 99 ? '99+' : pendingUpdates}
              </Text>
            </View>
          ) : null}
        </View>

        {!!story.description?.trim() && (
          <Text style={styles.description} numberOfLines={2}>
            {story.description.trim()}
          </Text>
        )}
      </View>

      <View style={styles.actions}>
        <TouchableOpacity
          onPress={(event) => {
            event.stopPropagation();
            onToggleFavorite(story.id, story.isFavorite);
          }}
          style={styles.actionButton}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('favorite')}
          accessibilityState={{ selected: story.isFavorite }}
        >
          <Ionicons
            name={story.isFavorite ? 'star' : 'star-outline'}
            size={22}
            color={story.isFavorite ? theme.star : theme.textSecondary}
          />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={(event) => {
            event.stopPropagation();
            onEditStory(story.id);
          }}
          style={styles.actionButton}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('edit_story')}
        >
          <Ionicons name="pencil-outline" size={22} color={theme.textSecondary} />
        </TouchableOpacity>
      </View>
    </Pressable>
  );
};

const createStyles = (theme: ThemeColors) =>
  StyleSheet.create({
    card: {
      flexDirection: 'row',
      alignItems: 'stretch',
      marginBottom: 10,
      marginRight: 8,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.border,
      backgroundColor: theme.card,
      overflow: 'hidden',
      minHeight: 72,
    },
    cardPressed: {
      opacity: 0.92,
    },
    accent: {
      width: 5,
      backgroundColor: theme.primary,
    },
    cover: {
      alignSelf: 'center',
      marginLeft: 10,
    },
    body: {
      flex: 1,
      paddingVertical: 12,
      paddingHorizontal: 14,
      justifyContent: 'center',
    },
    title: {
      fontSize: 16,
      fontWeight: '700',
      color: theme.text,
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 6,
    },
    typeBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: theme.primaryContainer,
    },
    typeBadgeText: {
      fontSize: 12,
      fontWeight: '600',
      color: theme.onPrimaryContainer,
    },
    metaText: {
      flexShrink: 1,
      fontSize: 12,
      color: theme.textSecondary,
    },
    // The story's own primary, so the count reads as part of this story's theme (light and
    // dark alike) rather than the app-wide alarm red drawer dots use.
    pendingBadge: {
      alignItems: 'center',
      backgroundColor: theme.primary,
      borderRadius: 999,
      justifyContent: 'center',
      minWidth: 22,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    pendingBadgeText: {
      color: theme.onPrimary,
      fontSize: 11,
      fontWeight: '700',
    },
    description: {
      marginTop: 6,
      fontSize: 13,
      lineHeight: 18,
      color: theme.textSecondary,
    },
    actions: {
      justifyContent: 'center',
      paddingRight: 6,
      paddingVertical: 4,
      gap: 2,
    },
    actionButton: {
      minWidth: 44,
      minHeight: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });

export default StorySelectionListItem;
