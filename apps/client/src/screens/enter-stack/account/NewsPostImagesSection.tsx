import type { ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Button from '@/src/components/common/controls/Button/Button';
import type { StagedNewsImage } from '@/src/services/api/NewsPostApiService';
import { showcasePostMediaUrl } from '@/src/services/api/ShowcaseApiService';
import { useTheme, type ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';

export interface ExistingAttachment {
  hash: string;
  mimeType: string;
  sizeBytes: number;
  caption: string | null;
}

/**
 * The media half of the post editor: whether this post carries images at all, and the picker and
 * previews when it does. Its own component so the editor screen stays the form's owner while this
 * section alone answers to the media toggle and to what the plan allows - flipping the toggle or
 * learning the plan redraws this section, never the title, body or story choices above it.
 */
const NewsPostImagesSection = ({
  existing,
  staged,
  source,
  loadedPostId,
  addMedia,
  imagesAllowed,
  busy,
  onToggleMedia,
  onRemoveExisting,
  onRemoveStaged,
  onPick,
}: {
  existing: ExistingAttachment[];
  staged: StagedNewsImage[];
  source: ShowcaseSource | null;
  loadedPostId: string;
  addMedia: boolean;
  imagesAllowed: boolean;
  busy: boolean;
  onToggleMedia: (value: boolean) => void;
  onRemoveExisting: (hash: string) => void;
  onRemoveStaged: (localPath: string) => void;
  onPick: () => void;
}) => {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const mediaVisible = addMedia || existing.length > 0 || staged.length > 0;

  return (
    <>
      <Text style={styles.label}>{t('news_editor_images_label')}</Text>
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: mediaVisible, disabled: !imagesAllowed || busy }}
        accessibilityLabel={t('news_editor_add_media_label')}
        testID="news-editor-add-media"
        disabled={!imagesAllowed || busy}
        onPress={() => onToggleMedia(!mediaVisible)}
        style={({ pressed }) => [
          styles.toggleRow,
          { borderColor: colors.border },
          pressed && imagesAllowed && styles.pressed,
        ]}
      >
        <Ionicons
          name={mediaVisible ? 'image-outline' : 'images-outline'}
          size={20}
          color={imagesAllowed ? colors.primary : colors.textSecondary}
        />
        <Text style={[styles.toggleText, { color: colors.text }]}>
          {t('news_editor_add_media_label')}
        </Text>
      </Pressable>
      {!imagesAllowed && existing.length === 0 && staged.length === 0 ? (
        <Text style={styles.hint} testID="news-editor-no-images">
          {t('news_editor_no_images_in_plan')}
        </Text>
      ) : mediaVisible ? (
        <>
          <View
            style={[
              styles.previewRow,
              existing.length + staged.length > 0 && styles.previewRowWithImages,
            ]}
          >
            {existing.map((attachment) =>
              source ? (
                <View key={attachment.hash} style={styles.preview}>
                  <Image
                    source={{
                      uri: showcasePostMediaUrl(
                        source,
                        loadedPostId === 'new' ? '' : loadedPostId,
                        attachment.hash,
                      ),
                    }}
                    style={styles.previewImage}
                    resizeMode="cover"
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('news_editor_remove_image')}
                    testID={`news-editor-remove-existing-${attachment.hash}`}
                    onPress={() => onRemoveExisting(attachment.hash)}
                    style={styles.removeBadge}
                  >
                    <Ionicons name="close-circle" size={22} color={colors.error} />
                  </Pressable>
                </View>
              ) : null,
            )}
            {staged.map((image) => (
              <View key={`${image.hash}|${image.localPath}`} style={styles.preview}>
                <Image
                  source={{ uri: image.previewUri }}
                  style={styles.previewImage}
                  resizeMode="cover"
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('news_editor_remove_image')}
                  testID={`news-editor-remove-staged-${image.hash}`}
                  onPress={() => onRemoveStaged(image.localPath)}
                  style={styles.removeBadge}
                >
                  <Ionicons name="close-circle" size={22} color={colors.error} />
                </Pressable>
              </View>
            ))}
          </View>
          <Button
            variant="secondary"
            icon="image-outline"
            onPress={onPick}
            testID="news-editor-add-image"
          >
            {t('news_editor_add_image')}
          </Button>
          <Text style={styles.hint}>{t('news_editor_images_hint')}</Text>
        </>
      ) : null}
    </>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    label: { fontSize: 16, fontWeight: 'bold', color: colors.text, marginTop: 22, marginBottom: 8 },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 8 },
    pressed: { opacity: 0.7 },
    toggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      borderWidth: 1,
      borderRadius: 10,
      padding: 12,
    },
    toggleText: { fontSize: 15 },
    previewRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 10 },
    // The remove badge hangs 8px above its thumbnail (`top: -8`); with images on show the
    // row needs that headroom, or the badge draws over the toggle row above it.
    previewRowWithImages: { marginTop: 12 },
    preview: { position: 'relative' },
    previewImage: { width: 96, height: 96, borderRadius: 8 },
    removeBadge: { position: 'absolute', top: -8, right: -8 },
  });

export default NewsPostImagesSection;
