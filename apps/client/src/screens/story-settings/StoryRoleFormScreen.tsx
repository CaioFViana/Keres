import { Button, TriStateSwitch, type TriStateOption } from '@/src/components/common';
import { Ionicons } from '@expo/vector-icons';
import EntityFormContainer from '@/src/components/common/forms/EntityFormContainer/EntityFormContainer';
import FormField from '@/src/components/common/forms/FormField/FormField';
import {
  ScreenError,
  ScreenLoading,
} from '@/src/components/common/feedback/ScreenState/ScreenState';
import TextInput from '@/src/components/common/inputs/TextInput/TextInput';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useStoryRoles } from '@/src/hooks/social/useStoryRoles';
import { useStoryVocabulary } from '@/src/hooks/vocabulary/useStoryVocabulary';
import type { StorySettingsStackParamList } from '@/src/navigation/stacks/StorySettingsStack';
import { useStoryStore } from '@/src/state/story/storyStore';
import { useTheme } from '@/src/theme';
import { getCommonInputStyles } from '@/src/theme/commonStyles';
import { AppAlert } from '@/src/state/ui/AppAlert';
import { logger } from '@/src/utils/logging/logger';
import {
  buildRoleGrantsPayload,
  complexGrantTypes,
  groupRoleEntityTypesByCategory,
  initialRoleGrantChoices,
  ROLE_GRANT_CHOICES,
  type RoleGrantChoice,
} from './storyRoleGrants';

type StoryRoleFormRouteProp = RouteProp<StorySettingsStackParamList, 'StoryRoleForm'>;
type StoryRoleFormNavigationProp = NativeStackNavigationProp<
  StorySettingsStackParamList,
  'StoryRoleForm'
>;

/**
 * Create or edit a custom role: a name, and per kind of content whether people with the role can
 * edit it, only view it, or cannot see it at all. Brands of grant the simple choices cannot
 * express (their own items only, specific items) are shown as view-only but saved untouched.
 */
const StoryRoleFormScreen = () => {
  useBackButtonHandler({ showWebBackButton: true });
  const { t } = useTranslation();
  const { colors } = useTheme();
  const commonInputStyles = getCommonInputStyles(colors);
  const navigation = useNavigation<StoryRoleFormNavigationProp>();
  const route = useRoute<StoryRoleFormRouteProp>();
  const editingRoleId = route.params?.roleId;
  const storyId = useStoryStore((state) => state.selectedStory?.id);
  const { linked, roles, loading, loadFailed, createRole, updateRole } = useStoryRoles(storyId);

  const existingRole = editingRoleId
    ? roles.find((candidate) => candidate.id === editingRoleId)
    : undefined;
  const isEditing = existingRole !== undefined;

  const [name, setName] = useState('');
  const [choices, setChoices] = useState<Record<string, RoleGrantChoice>>(() =>
    initialRoleGrantChoices(undefined),
  );
  const [seededRoleId, setSeededRoleId] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  // Seed the form once the role being edited has loaded (render-phase adjustment).
  if (existingRole && seededRoleId !== existingRole.id) {
    setSeededRoleId(existingRole.id);
    setName(existingRole.name);
    setChoices(initialRoleGrantChoices(existingRole.grants));
  }

  const complexTypes = useMemo(
    () => new Set(complexGrantTypes(existingRole?.grants)),
    [existingRole],
  );
  const entityGroups = useMemo(() => groupRoleEntityTypesByCategory(), []);
  const { label: entityLabel } = useStoryVocabulary();

  useScreenHeader({
    target: 'parent',
    title: isEditing ? t('story_role_edit_title') : t('story_role_create'),
  });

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

  const styles = useMemo(
    () =>
      StyleSheet.create({
        legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginTop: 4, marginBottom: 10 },
        legendItem: { flexDirection: 'row', alignItems: 'center', gap: 8 },
        legendChip: {
          width: 26,
          height: 26,
          borderRadius: 13,
          backgroundColor: colors.primary,
          alignItems: 'center',
          justifyContent: 'center',
        },
        legendLabel: { fontSize: 13, fontWeight: '600', color: colors.text },
        row: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingVertical: 8,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
        rowBody: { flexGrow: 1, flexShrink: 1 },
        categoryHeader: {
          fontSize: 13,
          fontWeight: '700',
          color: colors.textSecondary,
          marginTop: 18,
          marginBottom: 2,
        },
        rowLabel: { fontSize: 15, color: colors.text },
        rowNote: { fontSize: 12, lineHeight: 16, marginTop: 2, color: colors.textSecondary },
      }),
    [colors],
  );

  const labelFor = (entityType: string) => entityLabel(entityType, true);

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    const grants = buildRoleGrantsPayload(existingRole?.grants, choices);
    try {
      setSaving(true);
      if (existingRole) {
        await updateRole(existingRole.id, { name: trimmed, grants, version: existingRole.version });
      } else {
        await createRole(trimmed, grants);
      }
      navigation.goBack();
    } catch (err) {
      logger.error('Failed to save story role:', err);
      const status = (err as { response?: { status?: number } })?.response?.status;
      AppAlert.alert(
        t('error'),
        status === 409 ? t('story_role_conflict') : t('story_role_save_failed'),
      );
    } finally {
      setSaving(false);
    }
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
  if (loadFailed || !linked || (editingRoleId && !existingRole)) {
    return (
      <ScreenError
        message={
          loadFailed
            ? t('story_role_load_error')
            : !linked
              ? t('story_role_not_linked')
              : t('story_role_not_found')
        }
        onGoBack={() => navigation.goBack()}
      />
    );
  }

  return (
    <EntityFormContainer
      title={isEditing ? existingRole.name : t('story_role_create')}
      description={t('story_role_form_intro')}
      actions={
        <Button onPress={() => void handleSave()} disabled={saving || name.trim().length === 0}>
          {saving ? t('saving') : t('save')}
        </Button>
      }
    >
      <FormField label={t('story_role_name')}>
        {(fieldAccessibility) => (
          <TextInput
            {...fieldAccessibility}
            placeholder={t('story_role_name_placeholder')}
            value={name}
            onChangeText={setName}
            style={commonInputStyles.input}
            testID="story-role-name-input"
          />
        )}
      </FormField>

      <View style={styles.legend} testID="story-role-grant-legend">
        {grantOptions.map((option) => (
          <View key={option.value} style={styles.legendItem}>
            <View style={styles.legendChip}>
              <Ionicons name={option.icon} size={15} color={colors.onPrimary} />
            </View>
            <Text style={styles.legendLabel}>{option.label}</Text>
          </View>
        ))}
      </View>

      {entityGroups.map((group) => (
        <View key={group.category}>
          <Text style={styles.categoryHeader} testID={`story-role-category-${group.category}`}>
            {t(`story_role_category_${group.category}`)}
          </Text>
          {group.entityTypes.map((entityType) => (
            <View key={entityType} style={styles.row}>
              <View style={styles.rowBody}>
                <Text style={styles.rowLabel}>{labelFor(entityType)}</Text>
                {complexTypes.has(entityType) && (
                  <Text style={styles.rowNote}>{t('story_role_complex_note')}</Text>
                )}
              </View>
              <TriStateSwitch
                options={grantOptions}
                value={choices[entityType] ?? 'read'}
                onValueChange={(value) =>
                  setChoices((current) => ({ ...current, [entityType]: value }))
                }
                accessibilityLabel={labelFor(entityType)}
                testID={`story-role-grant-${entityType}`}
              />
            </View>
          ))}
        </View>
      ))}
    </EntityFormContainer>
  );
};

export default StoryRoleFormScreen;
