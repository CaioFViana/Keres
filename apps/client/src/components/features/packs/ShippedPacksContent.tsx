import { LanguageInstallRow } from '@/src/components/common';
import { useLanguageLabel } from '@/src/hooks/ui/useLanguageLabel';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  useShippedPacksCatalogue,
  type ShippedPackGroup,
} from '@/src/hooks/packs/useShippedPacksCatalogue';
import { type ThemeColors, useTheme } from '@/src/theme';
import { commonDetailStyleDefs, commonScreenStyleDefs } from '@/src/theme/commonStyles';
import { layout } from '@/src/theme/layout';
import { typography } from '@/src/theme/tokens';
import { useThemedStyles } from '@/src/theme/useThemedStyles';

interface ShippedPacksContentProps {
  /**
   * Called when asked to close (the overlay's close button).
   *
   * The component does not know whether it sits inside real navigation (`PacksStack.ShippedPacks`)
   * or a simple overlay (the installer opened from the story form); that is why it does not call
   * `navigation.goBack()` directly - its host decides what "close" means.
   */
  onClose?: () => void;
  /** Shows an explicit control to close the overlay hosting the content. */
  showCloseButton?: boolean;
}

/**
 * The catalogue of packs Keres ships with.
 *
 * Nothing here is installed on its own. A pack decides how a story is shaped - which fields a
 * character has, whether stats exist at all - and Keres has no business holding that opinion for
 * the writer, so the catalogue offers and waits. Installing one makes it an ordinary pack on this
 * device, editable in no way and deletable in the usual one, exactly like a downloaded pack.
 *
 * Each language is a separate pack rather than a translation, so the dropdown chooses *which pack*
 * is installed, not how this screen is read. Installing both leaves two, and they conflict if
 * applied to the same story - which the creation screen reports, because they define the same keys.
 *
 * Deliberately with nothing about navigation (no `useRoute`/`useNavigation`) so it can be hosted
 * two ways, following `GalleryDetailContent`: as an ordinary screen of the packs stack
 * (`ShippedPacksScreen`, real navigation, the back button leaving its own stack), or inside a
 * `Modal` opened by `ShippedPacksInstallerOverlay` when the story form offers starter packs
 * without leaving. That second form exists because navigating away would abandon the half-filled
 * form, while a `Modal` does not take part in React Navigation's focus and leaves it untouched.
 */
const ShippedPacksContent: React.FC<ShippedPacksContentProps> = ({
  onClose,
  showCloseButton = false,
}) => {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { groups, installingSlug, chooseLanguage, handleInstall, previewFor } =
    useShippedPacksCatalogue();

  const languageLabel = useLanguageLabel();

  const styles = useThemedStyles(createStyles);

  const renderItem = useCallback(
    ({ item }: { item: ShippedPackGroup }) => {
      const preview = previewFor(item);
      if (!preview) return null;
      const { shown, selectedLanguage, chips } = preview;
      const isInstalling = installingSlug === item.slug;

      return (
        <View style={styles.card}>
          <View style={layout.row}>
            <Ionicons name="cube-outline" size={18} color={colors.primary} />
            <Text style={styles.cardTitle} numberOfLines={1}>
              {shown.name}
            </Text>
          </View>
          {!!shown.description && <Text style={styles.cardDescription}>{shown.description}</Text>}

          <View style={styles.contents}>
            {chips.map((chip) => (
              <View key={chip} style={styles.chip}>
                <Text style={styles.chipText}>{chip}</Text>
              </View>
            ))}
          </View>

          <LanguageInstallRow
            options={item.languages.map((language) => ({
              label: languageLabel(language.language),
              value: language.language,
            }))}
            value={selectedLanguage}
            onValueChange={(value) => chooseLanguage(item.slug, value)}
            onInstall={() => handleInstall(item.slug, selectedLanguage)}
            installing={isInstalling}
            accessibilityLabel={t('shipped_packs_install')}
            testID={`install-${item.slug}`}
          />
        </View>
      );
    },
    [
      chooseLanguage,
      colors.primary,
      handleInstall,
      installingSlug,
      languageLabel,
      previewFor,
      styles.card,
      styles.cardDescription,
      styles.cardTitle,
      styles.chip,
      styles.chipText,
      styles.contents,
      t,
    ],
  );

  return (
    <View style={styles.container}>
      {showCloseButton && onClose && (
        <View style={styles.modalHeader}>
          <Text style={styles.modalTitle}>{t('shipped_packs_title')}</Text>
          <TouchableOpacity
            accessibilityLabel={t('close')}
            accessibilityRole="button"
            hitSlop={8}
            onPress={onClose}
          >
            <Ionicons name="close" size={24} color={colors.text} />
          </TouchableOpacity>
        </View>
      )}
      <FlatList
        data={groups}
        keyExtractor={(group) => group.slug}
        renderItem={renderItem}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <Text style={styles.description}>{t('shipped_packs_description')}</Text>
        }
        ListEmptyComponent={<Text style={styles.emptyText}>{t('shipped_packs_empty')}</Text>}
      />
    </View>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...commonScreenStyleDefs(colors),
    ...commonDetailStyleDefs(colors),
    content: { padding: 20, paddingBottom: 60 },
    description: {
      ...typography.body,
      color: colors.textSecondary,
      marginBottom: 18,
    },
    modalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingTop: 16,
      paddingBottom: 4,
    },
    modalTitle: {
      ...typography.title,
      color: colors.text,
      flexShrink: 1,
    },
    card: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      borderRadius: 8,
      paddingVertical: 14,
      paddingHorizontal: 16,
      marginBottom: 10,
      backgroundColor: colors.surface,
    },
    cardTitle: {
      ...typography.sectionTitle,
      color: colors.text,
      marginLeft: 8,
      flexShrink: 1,
    },
    cardDescription: { fontSize: 13, color: colors.textSecondary, marginTop: 6 },
    contents: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8, gap: 6 },
    chip: {
      borderRadius: 12,
      paddingVertical: 3,
      paddingHorizontal: 10,
      backgroundColor: colors.background,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    chipText: { ...typography.caption, color: colors.textSecondary },
  });

export default ShippedPacksContent;
