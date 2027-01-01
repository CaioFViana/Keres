import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  LoadingIndicator,
  LoadingState,
} from '@/src/components/common/feedback/LoadingIndicator/LoadingIndicator';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import { useTheme } from '@/src/theme';
import { getCommonContainerStyles } from '@/src/theme/commonStyles';

/**
 * Every shape of the shared loading thread, on one page.
 *
 * Loading is over before anyone can see it on a fast machine, so the component that every
 * screen shows while waiting earns a place to be looked at: the story's appearance settings
 * link here, beside the theme preview, because the thread takes the story theme's primary —
 * this page is where that colour can be watched being spun. What is on show is the component
 * itself in its real configurations — the full state, the small inline thread, the thread on
 * a coloured button, a custom colour and the bare thread without a caption.
 */
const LoadingPreviewScreen = () => {
  useBackButtonHandler({ showWebBackButton: true });
  const { t } = useTranslation();
  useScreenHeader({ target: 'parent', title: t('loading_preview') });
  const { colors } = useTheme();
  const commonContainerStyles = getCommonContainerStyles(colors);

  const sections: { label: string; children: React.ReactNode }[] = [
    {
      label: t('loading_preview_state'),
      children: <LoadingState testID="loading-preview-state" />,
    },
    {
      label: t('loading_preview_small'),
      children: (
        <View style={styles.inlineRow}>
          <Text style={{ color: colors.text }}>{t('loading')}</Text>
          <LoadingIndicator testID="loading-preview-small" />
        </View>
      ),
    },
    {
      label: t('loading_preview_on_primary'),
      children: (
        <View style={[styles.chip, { backgroundColor: colors.primary }]}>
          <LoadingIndicator testID="loading-preview-on-primary" color={colors.onPrimary} />
          <Text style={{ color: colors.onPrimary }}>{t('loading')}</Text>
        </View>
      ),
    },
    {
      label: t('loading_preview_custom_color'),
      children: (
        <LoadingIndicator testID="loading-preview-custom" size="large" color={colors.text} />
      ),
    },
    {
      label: t('loading_preview_no_caption'),
      children: <LoadingState testID="loading-preview-no-caption" message={null} />,
    },
  ];

  return (
    <ScrollView style={commonContainerStyles.container} contentContainerStyle={styles.content}>
      {sections.map((section) => (
        <View key={section.label} style={styles.section}>
          <Text style={[styles.sectionLabel, { color: colors.text }]}>{section.label}</Text>
          <View style={[styles.demo, { borderColor: colors.border }]}>{section.children}</View>
        </View>
      ))}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  content: {
    paddingBottom: 24,
  },
  section: {
    marginTop: 24,
    paddingHorizontal: 16,
  },
  sectionLabel: {
    fontSize: 15,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  demo: {
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 16,
    alignItems: 'center',
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
});

export default LoadingPreviewScreen;
