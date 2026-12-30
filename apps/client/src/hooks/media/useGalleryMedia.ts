import type { MediaType } from '@keres/shared';
import { useMemo } from 'react';
import { useDrizzle } from '@/src/db';
import type { GallerySelect, SketchSelect } from '@/src/db/schema';
import { useLoadedResource } from '@/src/hooks/lists/useLoadedResource';
import { createGalleryService } from '@/src/services/storymanagement/media-music/GalleryService';
import { createSketchService } from '@/src/services/storymanagement/media-music/SketchService';

const IMAGE_TYPES: readonly MediaType[] = ['image'];
const NO_MEDIA: GallerySelect[] = [];
const NO_SKETCHES: SketchSelect[] = [];
const NO_ROW: GallerySelect | null = null;

/** One Gallery medium by id: `null` while loading, when there is none, and when it was deleted. */
export function useGalleryRow(galleryId: string | null | undefined): GallerySelect | null {
  const db = useDrizzle();
  const load = useMemo(
    () => (galleryId ? () => createGalleryService(db).getById(galleryId) : null),
    [db, galleryId],
  );
  const { data } = useLoadedResource({
    load,
    initial: NO_ROW,
    label: 'a Gallery row',
    quiet: true,
  });
  return data && !data.isDeleted ? data : null;
}

/** The story's Gallery media of some kinds, read when `enabled` turns on (a picker opening). */
export function useGalleryMedia(
  storyId: string | undefined,
  enabled: boolean,
  mediaTypes: readonly MediaType[],
) {
  const db = useDrizzle();
  // The kinds are compared by value, so a caller can pass a fresh array every render.
  const kinds = mediaTypes.join(',');
  const load = useMemo(
    () =>
      enabled && storyId
        ? () =>
            createGalleryService(db).getGalleriesByStoryId(storyId, {
              mediaTypes: kinds.split(',') as MediaType[],
            })
        : null,
    [db, enabled, kinds, storyId],
  );
  const { data: media, loading } = useLoadedResource({
    load,
    initial: NO_MEDIA,
    label: 'the Gallery media',
    quiet: true,
  });
  return { media, loading };
}

/** The story's Gallery images, read when `enabled` turns on (a picker opening). */
export function useGalleryImages(storyId: string | undefined, enabled: boolean) {
  const { media, loading } = useGalleryMedia(storyId, enabled, IMAGE_TYPES);
  return { images: media, loading };
}

/** What a scene page can show: the story's Sketches and its Gallery images, read when `enabled` turns on. */
export function useScenePageChoices(storyId: string | undefined, enabled: boolean) {
  const db = useDrizzle();
  const { images, loading: loadingImages } = useGalleryImages(storyId, enabled);
  const load = useMemo(
    () => (enabled && storyId ? () => createSketchService(db).getSketchesForStory(storyId) : null),
    [db, enabled, storyId],
  );
  const { data: sketches } = useLoadedResource({
    load,
    initial: NO_SKETCHES,
    label: 'the scene sketches',
    quiet: true,
  });

  return { sketches, images, loading: loadingImages };
}
