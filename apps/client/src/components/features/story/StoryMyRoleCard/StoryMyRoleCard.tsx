import { Ionicons } from '@expo/vector-icons';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { useStoryRole } from '@/src/hooks/story/useStoryRole';
import { useTheme, type ThemeColors } from '@/src/theme';

interface StoryMyRoleCardProps {
  storyId: string | undefined | null;
}

/**
 * The current user's own role on the story, read from the local snapshot only (`stories.myRole` plus
 * the capability snapshot a pull carried): it resolves from the local database, never the network,
 * so it lands without holding up the screen around it. Memoized and self-contained: a role change
 * redraws this block alone, not the screen that hosts it.
 */
const StoryMyRoleCard = memo(function StoryMyRoleCard({ storyId }: StoryMyRoleCardProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { role, capabilities, loading } = useStoryRole(storyId);
  const styles = createStyles(colors);

  const isCustom = capabilities?.role.startsWith('custom:') ?? false;
  const value = loading
    ? t('my_story_role_loading')
    : role === null
      ? t('my_story_role_pending')
      : role === 'owner'
        ? t('my_story_role_owner')
        : isCustom
          ? (capabilities?.roleName ?? t('story_role_custom_fallback'))
          : role === 'writer'
            ? t('permission_writer')
            : t('permission_reader');

  return (
    <View style={styles.root} testID="my-story-role">
      <Ionicons name="key-outline" size={20} color={colors.primary} />
      <View style={styles.body}>
        <Text style={styles.label}>{t('my_story_role_label')}</Text>
        <Text
          style={[styles.value, (loading || role === null) && styles.valueMuted]}
          numberOfLines={1}
        >
          {value}
        </Text>
      </View>
    </View>
  );
});

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 2,
    },
    body: { flex: 1, minWidth: 0 },
    label: {
      fontSize: 12,
      color: colors.textSecondary,
    },
    value: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text,
      marginTop: 1,
    },
    valueMuted: {
      fontWeight: '400',
      color: colors.textSecondary,
    },
  });

export default StoryMyRoleCard;
