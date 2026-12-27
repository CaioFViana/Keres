import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDrizzle } from '@/src/db';
import type { GallerySelect } from '@/src/db/schemas/galleries';
import { useResolvedMediaUri } from '@/src/hooks/media/useResolvedMediaUri';
import { useStoryRole } from '@/src/hooks/story/useStoryRole';
import { useEntityInitialLoad } from '@/src/hooks/lists/useEntityRefreshLifecycle';
import {
  decodeOwnerValue,
  encodeOwnerValue,
  useGalleryOwnerOptions,
} from './useGalleryOwnerOptions';
import { mediaFileService } from '@/src/services/media/MediaFileService';
import type { GalleryOwnerRef } from '@/src/services/storymanagement/relations/GalleryRelationService';
import { createGalleryRelationService } from '@/src/services/storymanagement/relations/GalleryRelationService';
import { createGalleryService } from '@/src/services/storymanagement/media-music/GalleryService';
import { openGalleryExternally } from '@/src/services/media/openGalleryExternally';
import { useNotificationStore } from '@/src/state/ui/notificationStore';
import { useStoryStore } from '@/src/state/story/storyStore';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { AppAlert } from '@/src/state/ui/AppAlert';
import { logger } from '@/src/utils/logging/logger';

/**
 * Everything `GalleryDetailContent` needs that touches the database or the services: loading the
 * media file and its owner links, saving edits, toggling the favourite, deleting and opening the
 * file outside Keres. The component itself only renders what this hook returns (architecture rank:
 * data fetching lives in the hooks layer, never in `components/`).
 */
export function useGalleryDetail(galleryId: string, onClose: () => void) {
  const { t } = useTranslation();
  const db = useDrizzle();
  const { selectedStory } = useStoryStore();
  const { userId } = useUserSettingsStore();
  const { showNotification } = useNotificationStore();
  const storyId = selectedStory?.id;
  const { canEdit } = useStoryRole(storyId);

  const galleryService = useMemo(() => createGalleryService(db), [db]);
  const relationService = useMemo(() => createGalleryRelationService(db), [db]);
  const { groupedOptions: ownerGroups } = useGalleryOwnerOptions(storyId);

  const [media, setMedia] = useState<GallerySelect | null>(null);
  const [title, setTitle] = useState('');
  const [extraNotes, setExtraNotes] = useState('');
  const [selectedOwners, setSelectedOwners] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Must run on every render regardless of `loading`/`error` - the early returns in the component
  // would otherwise skip this hook on some renders and not others ("Rendered more hooks than during
  // the previous render", React error #310).
  const resolvedUri = useResolvedMediaUri(media?.localPath);

  // Opening something else (another gallery, another database) is "loading" from this render on,
  // not from a state change made inside the load itself.
  const [opened, setOpened] = useState({ galleryId, galleryService });
  if (opened.galleryId !== galleryId || opened.galleryService !== galleryService) {
    setOpened({ galleryId, galleryService });
    setLoading(true);
  }

  const load = useCallback(async () => {
    if (!storyId) {
      setError(t('no_story_selected'));
      setLoading(false);
      return;
    }

    try {
      const found = await galleryService.getById(galleryId);
      if (!found) {
        setError(t('media_not_found'));
        setLoading(false);
        return;
      }

      const links = await relationService.getOwnersForGallery(storyId, galleryId);

      setMedia(found);
      setTitle(found.title || '');
      setExtraNotes(found.extraNotes || '');
      setSelectedOwners(
        links.map((link) =>
          encodeOwnerValue(link.ownerType as GalleryOwnerRef['ownerType'], link.ownerId),
        ),
      );
      setError(null);
    } catch (loadError) {
      logger.error('Failed to load media:', loadError);
      setError(t('media_load_failed'));
    } finally {
      setLoading(false);
    }
  }, [storyId, galleryId, galleryService, relationService, t]);

  useEntityInitialLoad(load);

  const handleSave = useCallback(async () => {
    if (!media || !storyId || !userId) {
      return;
    }

    setSaving(true);
    try {
      await galleryService.updateGallery(userId, media.id, {
        title: title.trim() || null,
        extraNotes: extraNotes.trim() || null,
      });

      const owners = selectedOwners
        .map(decodeOwnerValue)
        .filter((owner): owner is GalleryOwnerRef => owner !== null);

      await relationService.setOwnersForGallery(userId, storyId, media.id, owners);

      showNotification(t('media_updated_successfully'), 'success');
      onClose();
    } catch (saveError) {
      logger.error('Failed to save media:', saveError);
      showNotification(t('media_save_failed'), 'error');
    } finally {
      setSaving(false);
    }
  }, [
    media,
    storyId,
    userId,
    galleryService,
    relationService,
    title,
    extraNotes,
    selectedOwners,
    showNotification,
    t,
    onClose,
  ]);

  const handleToggleFavorite = useCallback(async () => {
    if (!media || !userId) {
      return;
    }
    try {
      await galleryService.updateGalleryFavoriteStatus(userId, media.id, !media.isFavorite);
      setMedia({ ...media, isFavorite: !media.isFavorite });
    } catch (favoriteError) {
      logger.error('Failed to toggle media favorite:', favoriteError);
      showNotification(t('media_save_failed'), 'error');
    }
  }, [media, userId, galleryService, showNotification, t]);

  const handleDelete = useCallback(() => {
    if (!media || !userId) {
      return;
    }

    AppAlert.alert(t('delete_media_title'), t('delete_media_message'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await galleryService.deleteGallery(userId, media.id);
            // The local file is only removed after the record has been marked deleted: were the order reversed, a
            // failure in the deletion would leave an active media file pointing at a file that no longer exists. A
            // hash is unique per story (deduped in galleryMediaImport), so this is the only record pointing at this
            // file and its thumbnail - removing both is safe.
            mediaFileService.deleteLocal(media.localPath);
            mediaFileService.deleteLocal(media.thumbnailPath);
            showNotification(t('media_deleted_successfully'), 'success');
            onClose();
          } catch (deleteError) {
            logger.error('Failed to delete media:', deleteError);
            showNotification(t('media_delete_failed'), 'error');
          }
        },
      },
    ]);
  }, [media, userId, galleryService, showNotification, t, onClose]);

  const handleOpenOutside = useCallback(async () => {
    if (!media) {
      return;
    }
    try {
      const opened = await openGalleryExternally(media);
      if (!opened) {
        showNotification(t('gallery_open_outside_failed'), 'warning');
      }
    } catch (openError) {
      logger.debug('Failed to open gallery item outside Keres:', openError);
      showNotification(t('gallery_open_outside_failed'), 'error');
    }
  }, [media, showNotification, t]);

  return {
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
  };
}
