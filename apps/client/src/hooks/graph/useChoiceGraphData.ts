import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDrizzle } from '@/src/db';
import type {
  ChapterSelect,
  ChoiceSelect,
  PlotSceneSelect,
  PlotSelect,
  SceneSelect,
} from '@/src/db/schema';
import type { ChoiceCheck } from '@keres/shared/entities/narrative/ChoiceCheck';
import type { ChoiceCheckGroup } from '@keres/shared/entities/narrative/ChoiceCheckGroup';
import type { Effect } from '@keres/shared/entities/narrative/Effect';
import { createChapterService } from '@/src/services/storymanagement/scenes-chapters/ChapterService';
import { createChoiceCheckGroupService } from '@/src/services/storymanagement/choices-stats/ChoiceCheckGroupService';
import { createChoiceCheckService } from '@/src/services/storymanagement/choices-stats/ChoiceCheckService';
import { createChoiceService } from '@/src/services/storymanagement/choices-stats/ChoiceService';
import { createEffectService } from '@/src/services/storymanagement/choices-stats/EffectService';
import { createItemService } from '@/src/services/storymanagement/entities/ItemService';
import { createPlotSceneService } from '@/src/services/storymanagement/entities/PlotSceneService';
import { createPlotService } from '@/src/services/storymanagement/entities/PlotService';
import { createSceneService } from '@/src/services/storymanagement/scenes-chapters/SceneService';
import { logger } from '@/src/utils/logging/logger';

/**
 * Everything the story map draws, loaded in one parallel sweep: scenes, choices, chapters, the
 * choice checks and effects, item names for the effect labels, and the plot membership of scenes.
 *
 * `loadGraph` is handed to `useGraphStoryReload`, which re-runs it when the story's graph data
 * changes underneath the open map.
 */
export function useChoiceGraphData(storyId: string | undefined) {
  const { t } = useTranslation();
  const drizzleDb = useDrizzle();

  const [scenes, setScenes] = useState<SceneSelect[]>([]);
  const [choices, setChoices] = useState<ChoiceSelect[]>([]);
  const [chapters, setChapters] = useState<ChapterSelect[]>([]);
  const [plots, setPlots] = useState<PlotSelect[]>([]);
  const [plotScenes, setPlotScenes] = useState<PlotSceneSelect[]>([]);
  const [checkGroups, setCheckGroups] = useState<ChoiceCheckGroup[]>([]);
  const [checks, setChecks] = useState<ChoiceCheck[]>([]);
  const [effects, setEffects] = useState<Effect[]>([]);
  const [itemNamesById, setItemNamesById] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadGraph = useCallback(async () => {
    if (!storyId) return;
    try {
      setLoading(true);
      setError(null);
      const [
        loadedScenes,
        loadedChoices,
        loadedChapters,
        loadedCheckGroups,
        loadedChecks,
        loadedEffects,
        loadedItems,
        loadedPlots,
        loadedPlotScenes,
      ] = await Promise.all([
        createSceneService(drizzleDb).getScenesByStoryId(storyId),
        createChoiceService(drizzleDb).getChoicesByStoryId(storyId),
        createChapterService(drizzleDb).getChaptersByStoryId(storyId),
        createChoiceCheckGroupService(drizzleDb).getAllByStoryId(storyId),
        createChoiceCheckService(drizzleDb).getAllByStoryId(storyId),
        createEffectService(drizzleDb).getAllByStoryId(storyId),
        createItemService(drizzleDb).getItemsByStoryId(storyId),
        createPlotService(drizzleDb).getAllByStoryId(storyId),
        createPlotSceneService(drizzleDb).getAllByStoryId(storyId),
      ]);
      setScenes(loadedScenes);
      setChoices(loadedChoices);
      setChapters(loadedChapters);
      setCheckGroups(loadedCheckGroups);
      setChecks(loadedChecks);
      setEffects(loadedEffects);
      setItemNamesById(Object.fromEntries(loadedItems.map((item) => [item.id, item.name])));
      setPlots(loadedPlots);
      setPlotScenes(loadedPlotScenes);
    } catch (loadError) {
      logger.debug('useChoiceGraphData: failed to load graph data.', loadError);
      setError(t('failed_to_load_graph_data'));
    } finally {
      setLoading(false);
    }
  }, [drizzleDb, storyId, t]);

  return {
    scenes,
    choices,
    chapters,
    plots,
    plotScenes,
    checkGroups,
    checks,
    effects,
    itemNamesById,
    loading,
    error,
    loadGraph,
  };
}
