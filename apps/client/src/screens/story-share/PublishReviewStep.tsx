import Button from '@/src/components/common/controls/Button/Button';
import type { PublicationLabelMode } from '@keres/shared';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { LoadingIndicator } from '@/src/components/common/feedback/LoadingIndicator/LoadingIndicator';
import { type ThemeColors, useTheme } from '@/src/theme';
import { typography } from '@/src/theme/tokens';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';
import type { useStoryPublishing } from './useStoryPublishing';

/**
 * The last step before anything leaves the device: where the story stands, a plain restatement of
 * the choices made on the steps before (so what is about to be sent can be checked in one place),
 * and the publish itself with its phases and its failure card.
 */
export function PublishReviewStep({
  publishing,
}: {
  publishing: ReturnType<typeof useStoryPublishing>;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { story, server, showcase, manuscript } = publishing;

  if (!story || !server || !showcase) return null;

  const { reason, busy, phase, uploadProgress, publishError } = publishing;
  const cannotPublish = !!reason || busy || manuscript.nothingSelected;
  // Compiling and uploading share `busy`, but not their words: the button says which is happening.
  const busyLabel =
    phase === 'compiling'
      ? t('publish_compiling')
      : phase === 'uploading'
        ? t('publish_uploading')
        : t('publish_in_progress');
  const uploadPercent =
    uploadProgress == null ? null : Math.round(Math.max(0, Math.min(1, uploadProgress)) * 100);
  const yesNo = (included: boolean) => t(included ? 'common_yes' : 'common_no');
  const releasingWork = manuscript.releaseArcId !== null;
  const releaseTitle =
    manuscript.manuscriptArcs.find((work) => work.id === manuscript.releaseArcId)?.title ??
    t('publish_release_universe');
  const summary: { label: string; value: string }[] = [
    ...(releasingWork
      ? [{ label: t('publish_release_what'), value: releaseTitle }]
      : [
          { label: t('publish_package_attach'), value: yesNo(manuscript.includePackage) },
          { label: t('publish_manuscript_attach'), value: yesNo(manuscript.attachManuscript) },
          { label: t('publish_reading_attach'), value: yesNo(manuscript.publishReading) },
        ]),
    ...(manuscript.attachManuscript
      ? [{ label: t('export_format'), value: manuscript.settings.format }]
      : []),
    {
      label: t('publish_label_style'),
      value: t(`publish_label_style_${publishing.labelMode as PublicationLabelMode}`),
    },
    { label: t('publish_use_password'), value: yesNo(publishing.usePassword) },
  ];

  return (
    <>
      <View style={styles.card} testID="story-publish-status">
        <View style={styles.statusRow}>
          <Ionicons
            name={showcase.isPublished ? 'cloud-done-outline' : 'cloud-upload-outline'}
            size={28}
            color={showcase.isPublished ? colors.primary : colors.textSecondary}
          />
          <View style={styles.statusBody}>
            <Text style={styles.statusTitle}>
              {showcase.isPublished
                ? t('publish_versions_count', { count: showcase.publications.length })
                : t('publish_not_published')}
            </Text>
            <Text style={styles.statusMeta}>
              {[
                serverDisplayName(server, t),
                t('publish_synced_version', { version: story.lastServerSyncedLog ?? 0 }),
                showcase.visibility === 'password' ? t('publish_password_protected') : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
        </View>
        {reason ? <Text style={styles.blocked}>{reason}</Text> : null}
      </View>

      <View style={styles.card} testID="story-publish-review">
        {summary.map((row) => (
          <View key={row.label} style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>{row.label}</Text>
            <Text style={styles.summaryValue}>{row.value}</Text>
          </View>
        ))}
      </View>

      <Button
        onPress={publishing.publish}
        disabled={cannotPublish}
        testID="story-publish-submit"
        style={styles.publishButton}
        accessibilityLabel={busy ? busyLabel : t('publish_create_version')}
      >
        <View style={styles.primaryButtonContent}>
          <Ionicons name="cloud-upload-outline" size={18} color={colors.onPrimary} />
          <Text style={styles.primaryButtonText}>
            {busy ? busyLabel : t('publish_create_version')}
          </Text>
        </View>
      </Button>
      {/*
        Compiling runs through on this device, so it offers no cancel;
        uploading can be stopped, and shows how far the bytes got when the
        service reports it.
      */}
      {phase === 'compiling' ? (
        <View style={styles.phaseRow}>
          <LoadingIndicator testID="story-publish-compiling" color={colors.primary} />
        </View>
      ) : null}
      {phase === 'uploading' ? (
        <View style={styles.phaseRow}>
          {uploadPercent == null ? (
            <LoadingIndicator testID="story-publish-uploading" color={colors.primary} />
          ) : (
            <View style={styles.progressWrap}>
              <View
                style={styles.progressTrack}
                testID="story-publish-progress"
                accessibilityRole="progressbar"
                accessibilityLabel={t('publish_upload_progress')}
                accessibilityValue={{ min: 0, max: 100, now: uploadPercent }}
              >
                <View style={[styles.progressFill, { width: `${uploadPercent}%` }]} />
              </View>
              <Text style={styles.phaseText}>{`${uploadPercent}%`}</Text>
            </View>
          )}
          <TouchableOpacity
            style={styles.cancelButton}
            testID="story-publish-cancel"
            accessibilityRole="button"
            onPress={publishing.cancelPublish}
          >
            <Text style={styles.cancelButtonText}>{t('publish_cancel_upload')}</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {/*
        A failed publish stays on the screen after its toast is gone: the
        message, and another try where trying again can help. The fields
        above are editable again - only the publish runs under `busy`.
      */}
      {publishError && !busy ? (
        <View style={styles.errorCard} testID="story-publish-error">
          {publishError.kind === 'upload' ? (
            <Text style={styles.errorTitle}>{t('publish_upload_failed')}</Text>
          ) : null}
          <Text style={styles.errorMessage}>{publishError.message}</Text>
          {publishError.retryable ? (
            <TouchableOpacity
              style={styles.retryButton}
              testID="story-publish-retry"
              accessibilityRole="button"
              onPress={() => void publishing.retryPublish()}
            >
              <Text style={styles.retryButtonText}>{t('publish_retry')}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
    </>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      marginBottom: 20,
      padding: 14,
    },
    statusRow: { alignItems: 'center', flexDirection: 'row', gap: 12 },
    statusBody: { flex: 1 },
    statusTitle: { ...typography.sectionTitle, color: colors.text },
    statusMeta: { color: colors.textSecondary, fontSize: 12, lineHeight: 17, marginTop: 2 },
    blocked: { ...typography.hint, color: colors.error, marginTop: 10 },
    summaryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    summaryLabel: { ...typography.body, color: colors.text, flex: 1 },
    summaryValue: { ...typography.body, color: colors.textSecondary },
    publishButton: { marginTop: 8 },
    phaseRow: { marginTop: 12, gap: 8 },
    phaseText: { ...typography.caption, color: colors.textSecondary },
    progressWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    progressTrack: {
      flex: 1,
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.border,
      overflow: 'hidden',
    },
    progressFill: { height: 8, borderRadius: 4, backgroundColor: colors.primary },
    cancelButton: {
      alignItems: 'center',
      alignSelf: 'flex-start',
      borderColor: colors.border,
      borderRadius: 8,
      borderWidth: 1,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    cancelButtonText: { ...typography.label, color: colors.textSecondary },
    errorCard: {
      backgroundColor: colors.surface,
      borderColor: colors.error,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      marginTop: 12,
      padding: 14,
      gap: 8,
    },
    errorTitle: { fontSize: 14, fontWeight: 'bold', color: colors.error },
    errorMessage: { fontSize: 13, color: colors.text },
    retryButton: {
      alignItems: 'center',
      alignSelf: 'flex-start',
      backgroundColor: colors.primary,
      borderRadius: 8,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    retryButtonText: { ...typography.label, color: colors.onPrimary },
    primaryButtonContent: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
    primaryButtonText: {
      color: colors.onPrimary,
      fontSize: 15,
      fontWeight: 'bold',
      marginLeft: 8,
    },
  });
