import ScreenSection from '@/src/components/layout/ScreenSection/ScreenSection';
import { Ionicons } from '@expo/vector-icons';
import { commonScreenStyleDefs } from '@/src/theme/commonStyles';
import { galleryHasFile, type MediaType } from '@keres/shared';
import { iconForGalleryMedia } from '@/src/components/features/list-items/GalleryGridItem';
import { Image } from 'expo-image';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Button from '@/src/components/common/controls/Button/Button';
import FormActions from '@/src/components/common/controls/FormActions/FormActions';
import MultiSelectPill from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import {
  ScreenError,
  ScreenLoading,
} from '@/src/components/common/feedback/ScreenState/ScreenState';
import TextInput from '@/src/components/common/inputs/TextInput/TextInput';
import FavoritedByList from '@/src/components/features/favorites/FavoritedByList/FavoritedByList';
import AudioPreviewPlayer from '@/src/components/features/media/MediaPlayer/AudioPreviewPlayer';
import ImageZoomViewer from '@/src/components/features/media/MediaPlayer/ImageZoomViewer';
import VideoPreviewPlayer from '@/src/components/features/media/MediaPlayer/VideoPreviewPlayer';
import { useGalleryDetail } from '@/src/hooks/gallery/useGalleryDetail';
import { useResponsiveLayout } from '@/src/hooks/ui/useResponsiveLayout';
import { type ThemeColors, useTheme } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { typography } from '@/src/theme/tokens';

function formatSize(bytes: number): string {
  if (bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface GalleryDetailContentProps {
  galleryId: string;
  /**
   * Called on save, on delete, or when asked to close (the host screen's "back" button).
   *
   * The component does not know whether it sits inside real navigation (`GalleryStack.GalleryDetail`) or
   * a simple overlay (the "peek" opened from an entity screen); that is why it does not call
   * `navigation.goBack()` directly - its host decides what "close" means.
   */
  onClose: () => void;
  /** Shows an explicit control to close the screen or the overlay hosting the content. */
  showCloseButton?: boolean;
}

/**
 * The content of a media file's detail screen: fetching, preview/player, editing and links.
 *
 * Deliberately with nothing about navigation (no `useRoute`/`useNavigation`) so it can be hosted two
 * ways: as an ordinary screen of the Gallery stack (`GalleryDetailScreen`, real navigation, the back
 * button leaving its own stack), or inside a `Modal` opened by `GalleryMediaViewerOverlay` when an
 * entity screen "peeks" at a linked media file.
 *
 * That second form exists because opening the media through `navigation.navigate` makes the whole app
 * lose focus on the Drawer tab the person was on, and each tab has a `blur` listener that resets its
 * own stack to the list (see `MainSystemDrawer.tsx`) - useful for genuinely switching tabs, but it threw
 * away the entity's detail screen merely for having shown a media file on top. A `Modal` does not take
 * part in React Navigation's focus, so it does not trigger that reset.
 */
const GalleryDetailContent: React.FC<GalleryDetailContentProps> = ({
  galleryId,
  onClose,
  showCloseButton = false,
}) => {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { isCompact } = useResponsiveLayout();

  const {
    media,
    title,
    setTitle,
    extraNotes,
    setExtraNotes,
    selectedOwners,
    setSelectedOwners,
    ownerGroups,
    canEdit,
    loading,
    saving,
    error,
    resolvedUri,
    handleSave,
    handleToggleFavorite,
    handleDelete,
    handleOpenOutside,
  } = useGalleryDetail(galleryId, onClose);
  const [zoomVisible, setZoomVisible] = useState(false);

  const styles = useThemedStyles(createStyles);

  if (loading) {
    return <ScreenLoading message={t('loading')} padded />;
  }

  if (error || !media) {
    return <ScreenError message={error || t('media_not_found')} onGoBack={onClose} padded />;
  }

  const mediaType = media.mediaType as MediaType;
  const isDownloading = galleryHasFile(mediaType) && media.downloadState === 'pending';
  const hasLocalImage = mediaType === 'image' && !!resolvedUri;
  const hasLocalVideo = mediaType === 'video' && !!resolvedUri;
  const hasLocalAudio = mediaType === 'audio' && !!resolvedUri;
  const canOpenLink = mediaType === 'link' && !!media.sourceUrl;
  const canOpenDocument = mediaType === 'document' && !!media.localPath;

  return (
    <>
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        <View style={[styles.layout, !isCompact && styles.wideLayout]}>
          <View style={!isCompact && styles.widePreviewColumn}>
            <View style={[styles.preview, !isCompact && styles.widePreview]}>
              {hasLocalImage ? (
                <TouchableOpacity
                  activeOpacity={0.9}
                  onPress={() => setZoomVisible(true)}
                  style={styles.image}
                >
                  <Image
                    source={{ uri: resolvedUri as string }}
                    style={styles.image}
                    contentFit="contain"
                  />
                </TouchableOpacity>
              ) : hasLocalVideo ? (
                <VideoPreviewPlayer key={media.hash} uri={resolvedUri as string} />
              ) : hasLocalAudio ? (
                <AudioPreviewPlayer key={media.hash} uri={resolvedUri as string} />
              ) : (
                <View style={{ alignItems: 'center', paddingHorizontal: 16 }}>
                  <Ionicons
                    name={iconForGalleryMedia(mediaType, media.mimeType)}
                    size={64}
                    color={colors.textSecondary}
                  />
                  <Text style={styles.placeholderText}>
                    {mediaType === 'link'
                      ? media.sourceUrl
                      : isDownloading
                        ? t('media_downloading')
                        : mediaType === 'document'
                          ? media.fileName
                          : mediaType === 'image'
                            ? t('media_file_unavailable')
                            : t('media_preview_unavailable')}
                  </Text>
                  {(canOpenLink || canOpenDocument) && (
                    <View style={{ marginTop: 12, width: '100%' }}>
                      <Button onPress={() => void handleOpenOutside()}>
                        {t('gallery_open_outside')}
                      </Button>
                    </View>
                  )}
                </View>
              )}
            </View>
          </View>

          <View style={!isCompact && styles.wideDetailsColumn}>
            <View style={styles.headerRow}>
              <Text style={styles.fileName} numberOfLines={2}>
                {media.fileName}
              </Text>
              <View style={styles.headerActions}>
                {canEdit && (
                  <TouchableOpacity onPress={handleToggleFavorite}>
                    <Ionicons
                      name={media.isFavorite ? 'star' : 'star-outline'}
                      size={28}
                      color={media.isFavorite ? colors.star : colors.textSecondary}
                    />
                  </TouchableOpacity>
                )}
                {showCloseButton && (
                  <TouchableOpacity
                    accessibilityLabel={t('close')}
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={onClose}
                    style={styles.closeButton}
                  >
                    <Ionicons name="close" size={28} color={colors.textSecondary} />
                  </TouchableOpacity>
                )}
              </View>
            </View>

            <View style={styles.metaRow}>
              <Text style={styles.metaLabel}>{t('media_type')}</Text>
              <Text style={styles.metaValue}>{t(`media_type_${mediaType}`)}</Text>
            </View>
            <View style={styles.metaRow}>
              <Text style={styles.metaLabel}>{t('media_format')}</Text>
              <Text style={styles.metaValue}>{media.mimeType}</Text>
            </View>
            <View style={styles.metaRow}>
              <Text style={styles.metaLabel}>{t('media_size')}</Text>
              <Text style={styles.metaValue}>{formatSize(media.sizeBytes)}</Text>
            </View>
            <View style={styles.metaRow}>
              <Text style={styles.metaLabel}>{t('media_sync_status')}</Text>
              <Text style={styles.metaValue}>
                {isDownloading
                  ? t('media_downloading')
                  : media.uploadState === 'uploaded'
                    ? t('media_synced')
                    : media.uploadState === 'failed'
                      ? t('media_transfer_failed')
                      : t('media_pending_upload')}
              </Text>
            </View>

            <ScreenSection title={t('title')} />
            <TextInput
              style={styles.input}
              value={title}
              onChangeText={setTitle}
              placeholder={t('media_title_placeholder')}
              editable={canEdit}
            />

            <ScreenSection title={t('extra_notes')} />
            <TextInput
              style={[styles.input, styles.notesInput]}
              value={extraNotes}
              onChangeText={setExtraNotes}
              placeholder={t('media_notes_placeholder')}
              multiline
              editable={canEdit}
            />

            <ScreenSection title={t('media_linked_entities')} />
            <MultiSelectPill
              groups={ownerGroups}
              selectedValues={selectedOwners}
              onSelectionChange={canEdit ? setSelectedOwners : () => {}}
              placeholder={t('media_select_entities')}
              noOptionsText={t('media_no_entities_available')}
            />

            <FavoritedByList storyId={media.storyId} entityId={galleryId} entityType="Gallery" />

            {canEdit && (
              <FormActions stackOnCompact style={{ marginTop: 24 }}>
                <Button onPress={handleDelete} style={styles.deleteButton} disabled={saving}>
                  {t('delete')}
                </Button>
                <Button onPress={handleSave} disabled={saving}>
                  {saving ? t('saving') : t('save_changes')}
                </Button>
              </FormActions>
            )}
          </View>
        </View>
      </ScrollView>
      {hasLocalImage && (
        <ImageZoomViewer
          visible={zoomVisible}
          uri={resolvedUri as string}
          onClose={() => setZoomVisible(false)}
        />
      )}
    </>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...commonScreenStyleDefs(colors),
    content: {
      padding: 20,
      width: '100%',
      maxWidth: 1500,
      alignSelf: 'center',
    },
    layout: {
      width: '100%',
    },
    wideLayout: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 24,
    },
    widePreviewColumn: {
      flex: 1,
    },
    wideDetailsColumn: {
      flex: 1.15,
    },
    preview: {
      width: '100%',
      aspectRatio: 1,
      borderRadius: 8,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
      marginBottom: 15,
    },
    widePreview: {
      marginBottom: 0,
    },
    image: {
      width: '100%',
      height: '100%',
    },
    placeholderText: {
      color: colors.textSecondary,
      marginTop: 10,
      fontSize: 14,
      textAlign: 'center',
      paddingHorizontal: 20,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 15,
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    closeButton: {
      padding: 4,
    },
    fileName: {
      ...typography.title,
      color: colors.text,
      flex: 1,
      marginRight: 10,
    },
    metaRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 4,
    },
    metaLabel: {
      fontSize: 13,
      color: colors.textSecondary,
    },
    metaValue: {
      fontSize: 13,
      color: colors.text,
      flexShrink: 1,
      textAlign: 'right',
      marginLeft: 10,
    },
    input: {
      width: '100%',
      marginBottom: 10,
    },
    notesInput: {
      height: 100,
      textAlignVertical: 'top',
      paddingTop: 10,
    },
    deleteButton: {
      backgroundColor: colors.error,
    },
  });

export default GalleryDetailContent;
