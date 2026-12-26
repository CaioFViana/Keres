import { OperationLogEntityType, summarizeEntityPreview } from '@keres/shared';
import type { SceneSelect, TagSelect } from '@/src/db/schema';
import { truncate } from '@/src/utils/format/stringUtils';

/**
 * What a scene row in a list actually shows, cut where rows become presentation data: the list
 * components receive this DTO instead of the Drizzle row, so storage types never leak into the
 * view layer. Pure mapping (no fetching), which is why it lives in utils rather than services -
 * components may import it. The preview texts are truncated here, where the row is still at hand.
 */
export type SceneListItemTagData = {
  id: string;
  name: string;
  color?: string | null;
};

export type SceneListItemData = {
  id: string;
  name: string;
  chapterId: string | null;
  index: number;
  isFavorite: boolean;
  summaryText?: string;
  notesText?: string;
  tags: SceneListItemTagData[];
};

export function toSceneListItemData(
  scene: SceneSelect,
  tags?: readonly TagSelect[],
): SceneListItemData {
  const preview = summarizeEntityPreview(OperationLogEntityType.Scene, scene);
  return {
    id: scene.id,
    name: scene.name,
    chapterId: scene.chapterId,
    index: scene.index,
    isFavorite: scene.isFavorite,
    summaryText: truncate(preview?.primaryDetail, 150),
    notesText: truncate(preview?.secondaryDetail, 150),
    tags: (tags ?? []).map((tag) => ({ id: tag.id, name: tag.name, color: tag.color })),
  };
}
