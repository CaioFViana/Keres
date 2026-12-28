import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  ScreenError,
  ScreenLoading,
} from '@/src/components/common/feedback/ScreenState/ScreenState';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useStoryRoles } from '@/src/hooks/social/useStoryRoles';
import type { StorySettingsStackParamList } from '@/src/navigation/stacks/StorySettingsStack';
import { useStoryStore } from '@/src/state/story/storyStore';
import { useTheme } from '@/src/theme';
import type { StoryRole } from '@keres/shared';
import { summarizeRoleGrants } from './storyRoleGrants';

type RolesScreenNavigationProp = NativeStackNavigationProp<
  StorySettingsStackParamList,
  'StorySettingsRoles'
>;

/** One-line gist of a role for its list row: editable/hidden counts, or plain view-only. */
function useRoleSummaryLine(editable: number, hidden: number): string {
  const { t } = useTranslation();
  const parts: string[] = [];
  if (editable > 0) parts.push(t('story_role_count_editable', { count: editable }));
  if (hidden > 0) parts.push(t('story_role_count_hidden', { count: hidden }));
  return parts.length > 0 ? parts.join(' · ') : t('story_role_view_only');
}

function RoleRow({ role, membersCount }: { role: StoryRole; membersCount: number }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const navigation = useNavigation<RolesScreenNavigationProp>();
  const summary = useMemo(() => summarizeRoleGrants(role.grants), [role]);
  const summaryLine = useRoleSummaryLine(summary.counts.write, summary.counts.none);

  return (
    <TouchableOpacity
      style={[rowStyles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
      testID={`story-role-${role.id}`}
      onPress={() => navigation.navigate('StoryRoleDetail', { roleId: role.id })}
    >
      <Ionicons name="key-outline" size={24} color={colors.primary} />
      <View style={rowStyles.body}>
        <Text style={[rowStyles.title, { color: colors.text }]}>{role.name}</Text>
        <Text style={[rowStyles.description, { color: colors.textSecondary }]}>
          {t('story_role_members_count', { count: membersCount })} · {summaryLine}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
    </TouchableOpacity>
  );
}

const rowStyles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 8,
    borderWidth: 1,
    padding: 14,
    marginBottom: 10,
  },
  body: { flexGrow: 1, flexShrink: 1 },
  title: { fontSize: 16, fontWeight: '700' },
  description: { fontSize: 12, marginTop: 3, lineHeight: 17 },
});

/**
 * The story's custom roles: who has each one and what it lets them do, at a glance. Only the
 * owner manages roles (the server refuses anyone else), so this list is owner-only by
 * construction - the settings index shows its entry to the owner alone.
 */
const StorySettingsRolesScreen = () => {
  useBackButtonHandler({ showWebBackButton: true });
  const { t } = useTranslation();
  const { colors } = useTheme();
  const navigation = useNavigation<RolesScreenNavigationProp>();
  const storyId = useStoryStore((state) => state.selectedStory?.id);
  const { linked, roles, membersOfRole, loading, loadFailed } = useStoryRoles(storyId);

  useScreenHeader({
    target: 'parent',
    title: t('story_settings_section_roles'),
    actions: [
      {
        id: 'action-0',
        icon: 'add',
        label: t('story_role_create'),
        onPress: () => navigation.navigate('StoryRoleForm', {}),
        visible: linked && !loading && !loadFailed,
      },
    ],
  });

  const styles = useMemo(
    () =>
      StyleSheet.create({
        root: { flex: 1, backgroundColor: colors.background },
        content: { padding: 14, paddingBottom: 40 },
        intro: { fontSize: 13, color: colors.textSecondary, lineHeight: 19, marginBottom: 14 },
        empty: { fontSize: 13, color: colors.textSecondary, lineHeight: 19 },
      }),
    [colors],
  );

  if (!storyId) {
    return (
      <ScreenError
        message={t('no_story_selected_for_settings')}
        onGoBack={() => navigation.goBack()}
      />
    );
  }
  if (loading) return <ScreenLoading />;
  if (loadFailed) {
    return (
      <ScreenError message={t('story_role_load_error')} onGoBack={() => navigation.goBack()} />
    );
  }

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.intro}>{t('story_roles_intro')}</Text>
        {!linked ? (
          <Text style={styles.empty}>{t('story_role_not_linked')}</Text>
        ) : roles.length === 0 ? (
          <Text style={styles.empty}>{t('story_roles_empty')}</Text>
        ) : (
          roles.map((role) => (
            <RoleRow key={role.id} role={role} membersCount={membersOfRole(role.id).length} />
          ))
        )}
      </ScrollView>
    </View>
  );
};

export default StorySettingsRolesScreen;
