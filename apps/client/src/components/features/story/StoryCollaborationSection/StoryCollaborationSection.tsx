import { Button, SingleSelectPill } from '@/src/components/common';
import Avatar from '@/src/components/common/display/Avatar/Avatar';
import StoryMyRoleCard from '@/src/components/features/story/StoryMyRoleCard/StoryMyRoleCard';
import ThemedSwitch from '@/src/components/common/controls/ThemedSwitch/ThemedSwitch';
import { useResponsiveLayout } from '@/src/hooks/ui/useResponsiveLayout';
import {
  assignmentFor,
  useStoryServerCollaboration,
  type RoleAssignment,
} from '@/src/hooks/social/useStoryServerCollaboration';
import { Ionicons } from '@expo/vector-icons';
import type { ThemeColors } from '@keres/shared';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useTheme } from '@/src/theme';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';

interface StoryCollaborationSectionProps {
  storyId: string;
  allowReaderComments: boolean;
  onAllowReaderCommentsChange: (value: boolean) => void;
  canManageStoryPolicy: boolean;
  /** Runs once the person has left the story and this device's copy is gone. */
  onLeftStory?: () => void;
}

export default function StoryCollaborationSection({
  storyId,
  allowReaderComments,
  onAllowReaderCommentsChange,
  canManageStoryPolicy,
  onLeftStory,
}: StoryCollaborationSectionProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { isCompact } = useResponsiveLayout();
  const collaboration = useStoryServerCollaboration(storyId);
  const styles = useMemo(() => createStyles(colors), [colors]);

  const permissionTypeOptions = [
    { label: t('permission_reader'), value: 'reader' },
    { label: t('permission_writer'), value: 'writer' },
  ];
  // Every assignment a person can carry: the plain tiers plus the story's custom roles by name.
  // A custom role the list no longer knows (deleted elsewhere, or not loaded yet) still gets an
  // option below, so its row shows a value instead of a blank picker.
  const roleAssignmentOptions: { label: string; value: RoleAssignment }[] =
    collaboration.roleAssignmentOptions ?? permissionTypeOptions;
  const optionsFor = (value: RoleAssignment) =>
    roleAssignmentOptions.some((option) => option.value === value)
      ? roleAssignmentOptions
      : [...roleAssignmentOptions, { label: t('story_role_deleted_label'), value }];

  const linked = collaboration.serverId !== null;
  const isOwner = collaboration.isOwnerOnServer === true;
  const hasCollaborators =
    collaboration.collaborators !== null && collaboration.collaborators.length > 0;
  const unlinkBlocked =
    collaboration.serverActionLoading || collaboration.collaborators === null || hasCollaborators;

  return (
    <View style={styles.card}>
      <Text style={styles.sectionTitle}>{t('server')}</Text>

      {!linked ? (
        collaboration.uploadServerOptions.length > 0 ? (
          <View style={styles.block}>
            <Text style={styles.muted}>{t('send_to_server_description')}</Text>
            <SingleSelectPill
              options={collaboration.uploadServerOptions}
              value={collaboration.uploadTargetServerId}
              onValueChange={collaboration.setUploadTargetServerId}
              placeholder={t('select_server')}
              style={styles.pillFlush}
              noOptionsText={t('no_servers_available')}
            />
            <Button
              onPress={collaboration.handleSendToServer}
              disabled={!collaboration.uploadTargetServerId || collaboration.serverActionLoading}
            >
              {t('send_to_server')}
            </Button>
            <StoryMyRoleCard storyId={storyId} />
          </View>
        ) : (
          <View style={styles.block}>
            <Text style={styles.muted}>{t('no_registered_servers')}</Text>
            <StoryMyRoleCard storyId={storyId} />
          </View>
        )
      ) : (
        <View style={styles.block}>
          <View style={styles.serverStatus}>
            <View style={styles.serverStatusIcon}>
              <Ionicons name="cloud-done-outline" size={20} color={colors.primary} />
            </View>
            <View style={styles.serverStatusBody}>
              <Text style={styles.serverStatusLabel}>{t('server')}</Text>
              <Text style={styles.serverStatusName} numberOfLines={1}>
                {(collaboration.linkedServer && serverDisplayName(collaboration.linkedServer, t)) ||
                  collaboration.serverId}
              </Text>
            </View>
          </View>

          <StoryMyRoleCard storyId={storyId} />

          {isOwner && (
            <View style={styles.preferenceRow}>
              <View style={styles.preferenceBody}>
                <Text style={styles.preferenceTitle}>{t('allow_reader_comments')}</Text>
                <Text style={styles.muted}>{t('allow_reader_comments_description')}</Text>
              </View>
              <ThemedSwitch
                value={allowReaderComments}
                onValueChange={onAllowReaderCommentsChange}
                disabled={!canManageStoryPolicy}
              />
            </View>
          )}
        </View>
      )}

      {/* Somebody else's story: what the owner can do is taken away, but leaving is always the person's own. */}
      {linked && collaboration.isOwnerOnServer === false && (
        <View style={styles.dangerZone} testID="leave-story-zone">
          <Text style={styles.muted}>{t('leave_story_hint')}</Text>
          <Button
            onPress={() => collaboration.handleLeaveStory(onLeftStory)}
            disabled={collaboration.serverActionLoading}
            variant="destructive"
            testID="leave-story-button"
          >
            {t('leave_story_title')}
          </Button>
        </View>
      )}

      {linked && isOwner && (
        <>
          <View style={styles.divider} />
          <Text style={styles.sectionTitle}>{t('collaborators_title')}</Text>

          {collaboration.addableFriendOptions.length > 0 ? (
            <View style={[styles.addForm, isCompact && styles.addFormStacked]}>
              <View
                style={[styles.addField, isCompact ? styles.addFieldFull : styles.addFieldFriend]}
              >
                <SingleSelectPill
                  options={collaboration.addableFriendOptions}
                  value={collaboration.selectedFriendId}
                  onValueChange={collaboration.setSelectedFriendId}
                  placeholder={t('select_friend_to_add')}
                  style={styles.pillFlush}
                  noOptionsText={t('no_friendships_found')}
                />
              </View>
              <View
                style={[
                  styles.addField,
                  isCompact ? styles.addFieldFull : styles.addFieldPermission,
                ]}
              >
                <SingleSelectPill
                  options={roleAssignmentOptions}
                  value={collaboration.selectedRoleAssignment ?? 'reader'}
                  onValueChange={(value) =>
                    collaboration.setSelectedRoleAssignment?.(value as RoleAssignment)
                  }
                  placeholder={t('select_permission_type')}
                  style={styles.pillFlush}
                />
              </View>
              <Button
                onPress={collaboration.handleAddCollaborator}
                disabled={!collaboration.selectedFriendId || collaboration.serverActionLoading}
                style={isCompact ? undefined : styles.addButtonWide}
              >
                {t('invite')}
              </Button>
            </View>
          ) : (
            <Text style={styles.muted}>{t('no_addable_friends')}</Text>
          )}

          {collaboration.collaborators !== null &&
            collaboration.collaborators.length === 0 &&
            collaboration.pendingInvitations.length === 0 && (
              <Text style={[styles.muted, styles.listEmpty]}>{t('no_collaborators')}</Text>
            )}

          <View style={styles.collaboratorList}>
            {(collaboration.collaborators ?? []).map((collaborator) => {
              const assignment = assignmentFor(collaborator.roleId, collaborator.permissionType);
              const options = optionsFor(assignment);
              const currentLabel =
                options.find((option) => option.value === assignment)?.label ?? assignment;
              const name = collaborator.user?.username ?? collaborator.userId;
              return (
                <View key={collaborator.id} style={styles.collaboratorRow}>
                  <Avatar
                    color={collaborator.user?.avatarColor}
                    icon={collaborator.user?.avatarIcon}
                    seed={collaborator.userId}
                    size={38}
                  />
                  <Text style={styles.collaboratorName} numberOfLines={1}>
                    {name}
                  </Text>
                  <SingleSelectPill
                    options={options}
                    value={assignment}
                    onValueChange={(value) => {
                      if (typeof value === 'string') {
                        void collaboration.handleUpdateCollaboratorPermission(collaborator, value);
                      }
                    }}
                    disabled={collaboration.serverActionLoading}
                    trigger={(open) => (
                      <TouchableOpacity
                        onPress={open}
                        disabled={collaboration.serverActionLoading}
                        accessibilityRole="button"
                        accessibilityLabel={currentLabel}
                        style={[
                          styles.assignmentChip,
                          collaboration.serverActionLoading && styles.assignmentChipDisabled,
                        ]}
                      >
                        <Text style={styles.assignmentChipText} numberOfLines={1}>
                          {currentLabel}
                        </Text>
                        <Ionicons name="chevron-down" size={16} color={colors.textSecondary} />
                      </TouchableOpacity>
                    )}
                  />
                  <TouchableOpacity
                    onPress={() => collaboration.handleRemoveCollaborator(collaborator)}
                    disabled={collaboration.serverActionLoading}
                    accessibilityRole="button"
                    accessibilityLabel={t('remove')}
                    style={[
                      styles.removeButton,
                      collaboration.serverActionLoading && styles.removeButtonDisabled,
                    ]}
                    hitSlop={8}
                  >
                    <Ionicons name="trash-outline" size={20} color={colors.error} />
                  </TouchableOpacity>
                </View>
              );
            })}
            {collaboration.pendingInvitations.map((invitation) => {
              const assignment = assignmentFor(invitation.roleId, invitation.permissionType);
              const options = optionsFor(assignment);
              const currentLabel =
                options.find((option) => option.value === assignment)?.label ?? assignment;
              return (
                <View
                  key={invitation.id}
                  style={styles.collaboratorRow}
                  testID={`pending-invitation-${invitation.inviteeId}`}
                >
                  {/* Invitations carry no avatar fields yet: the shared fallback (seed colour, default icon) is the look. */}
                  <Avatar seed={invitation.inviteeId} size={38} />
                  <View style={styles.collaboratorBody}>
                    <Text style={styles.collaboratorName} numberOfLines={1}>
                      {invitation.inviteeUsername}
                    </Text>
                    <Text style={styles.pendingTag}>{t('story_invitation_pending')}</Text>
                  </View>
                  <SingleSelectPill
                    options={options}
                    value={assignment}
                    onValueChange={(value) => {
                      if (typeof value === 'string') {
                        void collaboration.handleUpdateInvitationRole(invitation, value);
                      }
                    }}
                    disabled={collaboration.serverActionLoading}
                    trigger={(open) => (
                      <TouchableOpacity
                        onPress={open}
                        disabled={collaboration.serverActionLoading}
                        accessibilityRole="button"
                        accessibilityLabel={currentLabel}
                        style={[
                          styles.assignmentChip,
                          collaboration.serverActionLoading && styles.assignmentChipDisabled,
                        ]}
                      >
                        <Text style={styles.assignmentChipText} numberOfLines={1}>
                          {currentLabel}
                        </Text>
                        <Ionicons name="chevron-down" size={16} color={colors.textSecondary} />
                      </TouchableOpacity>
                    )}
                  />
                  <TouchableOpacity
                    onPress={() => collaboration.handleCancelInvitation(invitation)}
                    disabled={collaboration.serverActionLoading}
                    accessibilityRole="button"
                    accessibilityLabel={t('story_invitation_withdraw')}
                    style={[
                      styles.removeButton,
                      collaboration.serverActionLoading && styles.removeButtonDisabled,
                    ]}
                    hitSlop={8}
                  >
                    <Ionicons name="close-circle-outline" size={20} color={colors.error} />
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>

          <View style={styles.dangerZone}>
            {hasCollaborators && (
              <Text style={styles.muted}>{t('unlink_blocked_by_collaborators')}</Text>
            )}
            <Button
              onPress={collaboration.handleUnlinkFromServer}
              disabled={unlinkBlocked}
              variant="destructive"
            >
              {t('unlink_from_server_title')}
            </Button>
          </View>
        </>
      )}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
      marginTop: 20,
      padding: 15,
    },
    sectionTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.text,
      marginBottom: 10,
    },
    block: {
      gap: 12,
    },
    muted: {
      color: colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
    },
    pillFlush: {
      marginBottom: 0,
    },
    serverStatus: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 8,
      backgroundColor: colors.primaryContainer,
    },
    serverStatusIcon: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.card,
    },
    serverStatusBody: {
      flex: 1,
      minWidth: 0,
    },
    serverStatusLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.onPrimaryContainer,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
      marginBottom: 2,
      opacity: 0.8,
    },
    serverStatusName: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.onPrimaryContainer,
    },
    preferenceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingTop: 4,
    },
    preferenceBody: {
      flex: 1,
      minWidth: 0,
    },
    preferenceTitle: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.text,
      marginBottom: 3,
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.border,
      marginVertical: 16,
    },
    addForm: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      marginBottom: 16,
    },
    addFormStacked: {
      flexDirection: 'column',
    },
    addField: {
      minWidth: 0,
    },
    addFieldFull: {
      width: '100%',
    },
    addFieldFriend: {
      flex: 2,
    },
    addFieldPermission: {
      width: 180,
      flexShrink: 0,
    },
    addButtonWide: {
      alignSelf: 'stretch',
      paddingHorizontal: 14,
    },
    listEmpty: {
      marginBottom: 8,
    },
    collaboratorList: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    collaboratorRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    collaboratorBody: {
      flex: 1,
      minWidth: 0,
    },
    pendingTag: {
      fontSize: 12,
      color: colors.textSecondary,
      marginTop: 1,
    },
    collaboratorName: {
      flex: 1,
      minWidth: 0,
      fontSize: 15,
      fontWeight: '600',
      color: colors.text,
    },
    assignmentChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      maxWidth: 190,
      paddingVertical: 6,
      paddingLeft: 12,
      paddingRight: 8,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      flexShrink: 0,
    },
    assignmentChipDisabled: {
      opacity: 0.4,
    },
    assignmentChipText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.text,
      flexShrink: 1,
    },
    removeButton: {
      width: 36,
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    removeButtonDisabled: {
      opacity: 0.4,
    },
    dangerZone: {
      marginTop: 16,
      paddingTop: 14,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
      gap: 10,
    },
  });
