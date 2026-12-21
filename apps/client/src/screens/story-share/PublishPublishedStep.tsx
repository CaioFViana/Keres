import Button from '@/src/components/common/controls/Button/Button';
import ScreenSection from '@/src/components/layout/ScreenSection/ScreenSection';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useTranslation } from 'react-i18next';
import { Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNotificationStore } from '@/src/state/ui/notificationStore';
import { type ThemeColors, useTheme } from '@/src/theme';
import { typography } from '@/src/theme/tokens';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import type { useStoryPublishing } from './useStoryPublishing';

/**
 * The step that only exists once something is out: the public address of the story's page, and the
 * versions living on it - each deletable, all of them together unpublishable. Leaving is the way
 * back, never a step forward: the footer stops at the review before this one.
 */
export function PublishPublishedStep({
  publishing,
  url,
}: {
  publishing: ReturnType<typeof useStoryPublishing>;
  url: string;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { showNotification } = useNotificationStore();
  const { showcase, manuscript, busy } = publishing;

  if (!showcase) return null;

  return (
    <View testID="story-publish-published">
      <ScreenSection title={t('publish_public_link')} />
      {/*
        The address stays in sight whenever the story is published, not only at the instant it is published:
        it is what the person needs to copy to send to somebody, and they are not going to republish just to
        see it again.
      */}
      <View style={styles.card}>
        <Text style={styles.linkText} selectable>
          {url}
        </Text>
        <View style={styles.linkActions}>
          <TouchableOpacity style={styles.linkButton} onPress={() => void Linking.openURL(url)}>
            <Ionicons name="open-outline" size={16} color={colors.primary} />
            <Text style={styles.linkButtonText}>{t('publish_open_link')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.linkButton}
            testID="story-publish-copy-link"
            accessibilityRole="button"
            onPress={async () => {
              await Clipboard.setStringAsync(url);
              showNotification(t('publish_link_copied'), 'success');
            }}
          >
            <Ionicons name="copy-outline" size={16} color={colors.primary} />
            <Text style={styles.linkButtonText}>{t('publish_copy_link')}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScreenSection title={t('story_publish_versions')} />
      {showcase.publications.map((publication) => (
        <View key={publication.id} style={styles.versionRow}>
          <View style={styles.versionInfo}>
            <Text style={styles.versionLabel}>{publication.label}</Text>
            <Text style={styles.versionMeta}>
              {publication.arcId
                ? `${manuscript.manuscriptArcs.find((work) => work.id === publication.arcId)?.title ?? t('publish_removed_work')} · `
                : ''}
              {new Date(publication.createdAt).toLocaleDateString()} ·{' '}
              {Math.max(1, Math.round(publication.byteSize / 1024))} KB
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => publishing.deleteVersion(publication)}
            disabled={busy}
            accessibilityLabel={t('delete')}
          >
            <Ionicons name="trash-outline" size={20} color={colors.error} />
          </TouchableOpacity>
        </View>
      ))}

      <View style={styles.unpublishButton}>
        <Button variant="danger" onPress={publishing.unpublish} disabled={busy}>
          {t('publish_unpublish_confirm')}
        </Button>
      </View>
    </View>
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
    linkText: { fontSize: 13, color: colors.text, marginBottom: 8 },
    linkActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 20, rowGap: 8 },
    linkButton: { flexDirection: 'row', alignItems: 'center', minHeight: 32 },
    linkButtonText: { color: colors.primary, fontSize: 13, marginLeft: 6 },
    versionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    versionInfo: { flex: 1 },
    versionLabel: { fontSize: 14, color: colors.text },
    versionMeta: { ...typography.caption, color: colors.textSecondary, marginTop: 2 },
    unpublishButton: { marginTop: 24, alignItems: 'flex-start' },
  });
