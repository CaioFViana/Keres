import ThemedSwitch from '@/src/components/common/controls/ThemedSwitch/ThemedSwitch';
import PasswordInput from '@/src/components/common/inputs/PasswordInput/PasswordInput';
import type { PublicationLabelMode } from '@keres/shared';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { ThemeColors } from '@/src/theme';
import { typography } from '@/src/theme/tokens';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import type { useStoryPublishing } from './useStoryPublishing';

const LABEL_MODES: PublicationLabelMode[] = ['both', 'version', 'date'];

/**
 * The second publish step: how the new version is named, and who may open the story's page. The
 * password answers for the story's page as a whole - every version inside it, the ones already
 * online included - and the step says so where the choice is made.
 */
export function PublishAudienceStep({
  publishing,
}: {
  publishing: ReturnType<typeof useStoryPublishing>;
}) {
  const { t } = useTranslation();
  const styles = useThemedStyles(createStyles);
  const { busy, showcase } = publishing;

  return (
    <>
      <Text style={styles.label}>{t('publish_label_style')}</Text>
      <View style={styles.modeRow}>
        {LABEL_MODES.map((mode) => (
          <TouchableOpacity
            key={mode}
            style={[styles.modeOption, publishing.labelMode === mode && styles.modeOptionActive]}
            onPress={() => publishing.setLabelMode(mode)}
            disabled={busy}
            accessibilityRole="radio"
            accessibilityState={{ selected: publishing.labelMode === mode, disabled: busy }}
          >
            <Text style={[styles.modeText, publishing.labelMode === mode && styles.modeTextActive]}>
              {t(`publish_label_style_${mode}`)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.switchRow}>
        <Text style={styles.label}>{t('publish_use_password')}</Text>
        <ThemedSwitch
          value={publishing.usePassword}
          onValueChange={publishing.setUsePassword}
          disabled={busy}
          testID="publish-password-switch"
        />
      </View>
      {/*
        The protection belongs to the story, not to each version: the site shows one page per story with
        every version inside it. Someone with more than one version out has to know this choice covers all
        of them - the ones already online included.
      */}
      {showcase && showcase.publications.length > 1 && (
        <Text style={styles.hint}>
          {t('publish_visibility_applies_to_all', { count: showcase.publications.length })}
        </Text>
      )}
      {publishing.usePassword && (
        <>
          <PasswordInput
            value={publishing.password}
            onChangeText={publishing.setPassword}
            editable={!busy}
            placeholder={t('publish_password_placeholder')}
          />
          {showcase?.hasPassword && (
            // Publishing again saves the password typed now, so leaving the field blank is not "keep the existing
            // one" - it is publishing with no password.
            <Text style={styles.hint}>{t('publish_password_replaces_previous')}</Text>
          )}
        </>
      )}
    </>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    label: { fontSize: 13, fontWeight: 'bold', color: colors.text, marginBottom: 8 },
    modeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
    modeOption: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      borderRadius: 6,
      paddingVertical: 6,
      paddingHorizontal: 12,
    },
    modeOptionActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    modeText: { fontSize: 13, color: colors.text },
    modeTextActive: { color: colors.onPrimary, fontWeight: 'bold' },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 10,
    },
    hint: { ...typography.caption, color: colors.textSecondary, marginTop: -4, marginBottom: 16 },
  });
