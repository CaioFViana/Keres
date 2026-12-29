import { Button, TriStateSwitch, type TriStateOption } from '@/src/components/common';
import {
  ScreenError,
  ScreenLoading,
} from '@/src/components/common/feedback/ScreenState/ScreenState';
import ThemedText from '@/src/components/common/display/ThemedText/ThemedText';
import DetailContainer from '@/src/components/layout/DetailContainer/DetailContainer';
import ScreenSection from '@/src/components/layout/ScreenSection/ScreenSection';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useStoryRoles } from '@/src/hooks/social/useStoryRoles';
import type { StorySettingsStackParamList } from '@/src/navigation/stacks/StorySettingsStack';
import { useStoryStore } from '@/src/state/story/storyStore';
import { useTheme } from '@/src/theme';
import { AppAlert } from '@/src/state/ui/AppAlert';
import { httpStatusOf } from '@/src/utils/errors/errorInfo';
import { logger } from '@/src/utils/logging/logger';
import { useStoryVocabulary } from '@/src/hooks/vocabulary/useStoryVocabulary';
import {
  groupRoleEntityTypesForEditor,
  ROLE_GRANT_CHOICES,
  roleEntityTypeTagKey,
  summarizeRoleGrants,
  type RoleGrantChoice,
  type RoleGrantSummaryKind,
} from './storyRoleGrants';
import { RoleGrantEntityRow, RoleGrantGroupCard } from './roleGrantGroupCard';

type StoryRoleDetailRouteProp = RouteProp<StorySettingsStackParamList, 'StoryRoleDetail'>;
type StoryRoleDetailNavigationProp = NativeStackNavigationProp<
  StorySettingsStackParamList,
  'StoryRoleDetail'
>;

const GRANT_KIND_KEYS: Record<RoleGrantSummaryKind, string> = {
  write: 'story_role_grant_write',
  read: 'story_role_grant_read',
  none: 'story_role_grant_none',
  own: 'story_role_grant_own',
  specific: 'story_role_grant_specific',
};

/**
 * One custom role seen whole: who carries it, and what it lets each of them do - which kinds of
 * content they can edit, merely view, or cannot see at all. Editing lives in the form screen;
 * deleting is refused while somebody still carries the role.
 */
const StoryRoleDetailScreen = () => {
  useBackButtonHandler({ showWebBackButton: true });
  const { t } = useTranslation();
  const { colors } = useTheme();
  const navigation = useNavigation<StoryRoleDetailNavigationProp>();
  const route = useRoute<StoryRoleDetailRouteProp>();
  const { roleId } = route.params;
  const storyId = useStoryStore((state) => state.selectedStory?.id);
  const { roles, membersOfRole, loading, loadFailed, refresh, deleteRole } = useStoryRoles(storyId);
  const { label: entityLabel } = useStoryVocabulary();
  const [deleting, setDeleting] = useState(false);

  const role = roles.find((candidate) => candidate.id === roleId);
  const members = useMemo(() => membersOfRole(roleId), [membersOfRole, roleId]);
  const summary = useMemo(() => (role ? summarizeRoleGrants(role.grants) : null), [role]);
  const lineByType = useMemo(
    () => new Map((summary?.lines ?? []).map((line) => [line.entityType, line])),
    [summary],
  );
  const editorGroups = useMemo(() => groupRoleEntityTypesForEditor(), []);
  const grantOptions = useMemo<readonly TriStateOption<RoleGrantChoice>[]>(
    () =>
      ROLE_GRANT_CHOICES.map((value) => ({
        value,
        icon:
          value === 'write' ? 'create-outline' : value === 'read' ? 'eye-outline' : 'ban-outline',
        label: t(
          value === 'write'
            ? 'story_role_grant_write'
            : value === 'read'
              ? 'story_role_grant_read'
              : 'story_role_grant_none',
        ),
      })),
    [t],
  );

  useScreenHeader({
    target: 'parent',
    title: role ? role.name : t('loading'),
    actions: role
      ? [
          {
            id: 'action-0',
            icon: 'create-outline',
            label: t('edit'),
            onPress: () => navigation.navigate('StoryRoleForm', { roleId: role.id }),
            visible: true,
          },
        ]
      : [],
  });

  const styles = useMemo(
    () =>
      StyleSheet.create({
        muted: { fontSize: 13, color: colors.textSecondary, lineHeight: 19, marginBottom: 4 },
        member: { fontSize: 14, color: colors.text, lineHeight: 20, marginBottom: 4 },
        actions: { gap: 10, marginTop: 24 },
      }),
    [colors],
  );

  const handleDelete = () => {
    if (!role || members.length > 0) return;
    AppAlert.alert(
      t('story_role_delete_title'),
      t('story_role_delete_message', { name: role.name }),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('delete'),
          style: 'destructive',
          onPress: async () => {
            try {
              setDeleting(true);
              await deleteRole(role.id);
              navigation.goBack();
            } catch (err) {
              logger.error('Failed to delete story role:', err);
              // Somebody took the role (or was offered it) after this screen loaded: the server
              // refused, so reload and say why instead of blaming the connection.
              if (httpStatusOf(err) === 409) {
                refresh();
                AppAlert.alert(t('error'), t('story_role_in_use_hint'));
              } else {
                AppAlert.alert(t('error'), t('story_role_delete_failed'));
              }
            } finally {
              setDeleting(false);
            }
          },
        },
      ],
    );
  };

  if (!storyId) {
    return (
      <ScreenError
        message={t('no_story_selected_for_settings')}
        onGoBack={() => navigation.goBack()}
      />
    );
  }
  if (loading) return <ScreenLoading />;
  if (loadFailed || !role || !summary) {
    return (
      <ScreenError
        message={loadFailed ? t('story_role_load_error') : t('story_role_not_found')}
        onGoBack={() => navigation.goBack()}
      />
    );
  }

  const labelFor = (entityType: string) => entityLabel(entityType, true);

  return (
    <DetailContainer title={role.name} description={t('story_roles_intro')}>
      <ScreenSection title={t('story_role_people_title')}>
        {members.length === 0 ? (
          <Text style={styles.muted}>{t('story_role_people_empty')}</Text>
        ) : (
          members.map((member) => (
            <Text
              key={member.id}
              style={styles.member}
              testID={`story-role-member-${member.userId}`}
            >
              {member.user?.username ?? member.userId}
            </Text>
          ))
        )}
      </ScreenSection>

      <ScreenSection title={t('story_role_allows_title')}>
        {editorGroups.map((group) => (
          <RoleGrantGroupCard key={group.id} group={group}>
            {group.entityTypes.map((entityType, index) => {
              const grant = role.grants[entityType];
              const line = lineByType.get(entityType);
              const complex =
                line && (line.kind === 'own' || line.kind === 'specific') ? line : undefined;
              const tagKey = roleEntityTypeTagKey(entityType);
              return (
                <RoleGrantEntityRow
                  key={entityType}
                  entityType={entityType}
                  isLast={index === group.entityTypes.length - 1}
                  label={labelFor(entityType)}
                  tagLabel={tagKey ? t(tagKey) : undefined}
                  note={
                    complex ? (
                      <Text style={styles.muted}>
                        {t(GRANT_KIND_KEYS[complex.kind], { count: complex.count ?? 0 })}
                      </Text>
                    ) : undefined
                  }
                  right={
                    <TriStateSwitch
                      options={grantOptions}
                      value={grant === 'write' || grant === 'none' ? grant : 'read'}
                      onValueChange={() => undefined}
                      disabled
                      accessibilityLabel={labelFor(entityType)}
                      testID={`story-role-grant-${entityType}`}
                    />
                  }
                />
              );
            })}
          </RoleGrantGroupCard>
        ))}
      </ScreenSection>

      <View style={styles.actions}>
        <Button onPress={() => navigation.navigate('StoryRoleForm', { roleId: role.id })}>
          {t('edit')}
        </Button>
        <Button
          variant="destructive"
          onPress={handleDelete}
          disabled={members.length > 0 || deleting}
        >
          {t('delete')}
        </Button>
        {members.length > 0 && (
          <ThemedText tone="secondary">{t('story_role_in_use_hint')}</ThemedText>
        )}
      </View>
    </DetailContainer>
  );
};

export default StoryRoleDetailScreen;
