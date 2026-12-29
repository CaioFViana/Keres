import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import type { DrawerNavigationProp } from '@react-navigation/drawer';
import { CommonActions, useFocusEffect, useNavigation } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BackHandler } from 'react-native';
import { isServerless, isWebPlatform } from '@/src/utils/platform/clientFlavor';

import { useDrizzle } from '@/src/db';
import { useScreenTour } from '@/src/hooks/guides/useScreenTour';
import { useStoryArcs } from '@/src/hooks/story/useStoryArcs';
import { useStoryReport } from '@/src/screens/main-story-stack/useStoryReport';
import { useStoryRole } from '@/src/hooks/story/useStoryRole';
import ReportStoryModal from '@/src/components/features/story/ReportStoryModal/ReportStoryModal';
import type { MainSystemDrawerParamList } from '@/src/navigation/drawer/MainSystemDrawer';
import { createStoryAnalysisService } from '@/src/services/storymanagement/story-lifecycle/StoryAnalysisService';
import { createStoryContentMetricsService } from '@/src/services/storymanagement/story-lifecycle/StoryContentMetricsService';
import { useNotificationStore } from '@/src/state/ui/notificationStore';
import { useStoryStore } from '@/src/state/story/storyStore';
import { useSyncConflictStore } from '@/src/state/sync/syncConflictStore';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import { shouldCompleteFirstStory } from '@/src/utils/ui/tutorialProgress';
import { useNavigateAcrossStacks } from '@/src/hooks/nav/useNavigateAcrossStacks';
import { useResumeScene } from '@/src/hooks/scene/useResumeScene';
import { MainDashboardContent } from './MainDashboardContent';
import StoryMyRoleCard from '@/src/components/features/story/StoryMyRoleCard/StoryMyRoleCard';
import { logger } from '@/src/utils/logging/logger';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';

const MainDashboardScreen = () => {
  useScreenTour('MainDashboard');
  const { selectedStory } = useStoryStore();
  const db = useDrizzle();
  const navigation =
    useNavigation<DrawerNavigationProp<MainSystemDrawerParamList, 'MainDashboard'>>();
  const navigateAcross = useNavigateAcrossStacks();
  const { showNotification } = useNotificationStore();
  const { t } = useTranslation();
  const tutorialProgress = useUserSettingsStore((state) => state.tutorialProgress);
  const setFirstStoryProgress = useUserSettingsStore((state) => state.setFirstStoryProgress);
  const conflictCount = useSyncConflictStore((state) => state.conflicts.length);
  const [conflictSheetOpen, setConflictSheetOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  // Only a positively known non-owner reports: an unresolved role (or the owner's own) hides
  // the action, and local-only stories have no administrators to report to.
  const { role, canEdit, canManageStoryPolicy } = useStoryRole(selectedStory?.id);
  const { arcs } = useStoryArcs();
  const resumeScene = useResumeScene(selectedStory?.id);
  const storyReport = useStoryReport(selectedStory?.id);
  const showReportAction = role !== null && role !== 'owner' && storyReport.canReport;

  const [characterCount, setCharacterCount] = useState<number | undefined>(undefined);
  const [locationCount, setLocationCount] = useState<number | undefined>(undefined);
  const [chapterCount, setChapterCount] = useState<number | undefined>(undefined);
  const [sceneCount, setSceneCount] = useState<number | undefined>(undefined);
  const [choiceCount, setChoiceCount] = useState<number | undefined>(undefined);
  const [noteCount, setNoteCount] = useState<number | undefined>(undefined);
  const [worldRuleCount, setWorldRuleCount] = useState<number | undefined>(undefined);
  const [itemCount, setItemCount] = useState<number | undefined>(undefined);
  const [galleryCount, setGalleryCount] = useState<number | undefined>(undefined);
  const [tagCount, setTagCount] = useState<number | undefined>(undefined);
  const [customAttributeCount, setCustomAttributeCount] = useState<number | undefined>(undefined);
  const [plotCount, setPlotCount] = useState<number | undefined>(undefined);
  const [boardCount, setBoardCount] = useState<number | undefined>(undefined);
  const [forkCount, setForkCount] = useState<number | undefined>(undefined);
  const [analysisIssueCount, setAnalysisIssueCount] = useState<number | undefined>(undefined);

  const backPressTimer = useRef<number | null>(null);

  useEffect(() => {
    // The web build has no hardware back button; registering only logs
    // "BackHandler is not supported on web" noise.
    if (isWebPlatform()) {
      return;
    }

    const backAction = () => {
      const rootStackNavigation = navigation.getParent();

      if (backPressTimer.current && Date.now() - backPressTimer.current < 2000) {
        if (rootStackNavigation) {
          rootStackNavigation.dispatch(
            CommonActions.reset({
              index: 0,
              routes: [{ name: 'StorySelection' }],
            }),
          );
        } else {
          logger.error(
            'Could not find root stack navigation to dispatch reset action. This is unexpected.',
          );
          navigation.dispatch(
            CommonActions.reset({
              index: 0,
              routes: [{ name: 'StorySelection' }],
            }),
          );
        }
        return true;
      } else {
        backPressTimer.current = Date.now();
        showNotification(t('press_back_again_to_exit'), 'info');
        return true;
      }
    };

    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);

    return () => backHandler.remove();
  }, [navigation, showNotification, t]);

  const fetchCounts = useCallback(async () => {
    if (selectedStory?.id && db) {
      try {
        const storyId = selectedStory.id;
        const counts = await createStoryContentMetricsService(db).getContentCounts(storyId);

        setCharacterCount(counts.characterCount);
        setLocationCount(counts.locationCount);
        setChapterCount(counts.chapterCount);
        setSceneCount(counts.sceneCount);
        setChoiceCount(counts.choiceCount);
        setNoteCount(counts.noteCount);
        setWorldRuleCount(counts.worldRuleCount);
        setItemCount(counts.itemCount);
        setGalleryCount(counts.galleryCount);
        setTagCount(counts.tagCount);
        setCustomAttributeCount(counts.customAttributeCount);
        setPlotCount(counts.plotCount);
        setBoardCount(counts.boardCount);
        setForkCount(counts.branchingStoryForkCount);
      } catch (error) {
        logger.error('Error fetching entity counts:', error);
      }
    } else {
      setCharacterCount(undefined);
      setLocationCount(undefined);
      setChapterCount(undefined);
      setSceneCount(undefined);
      setChoiceCount(undefined);
      setNoteCount(undefined);
      setWorldRuleCount(undefined);
      setItemCount(undefined);
      setGalleryCount(undefined);
      setTagCount(undefined);
      setCustomAttributeCount(undefined);
      setPlotCount(undefined);
      setBoardCount(undefined);
      setForkCount(undefined);
    }
  }, [selectedStory?.id, db]);

  const runAnalysis = useCallback(async () => {
    if (!selectedStory?.id || !db) {
      setAnalysisIssueCount(undefined);
      return;
    }
    try {
      const report = await createStoryAnalysisService(db).analyzeStoryCheap(selectedStory.id);
      setAnalysisIssueCount(report.findings.length);
    } catch (error) {
      logger.error('Error running story analysis:', error);
      setAnalysisIssueCount(undefined);
    }
  }, [selectedStory?.id, db]);

  useFocusEffect(
    useCallback(() => {
      fireAndLog(fetchCounts(), 'fetchCounts');
      fireAndLog(runAnalysis(), 'runAnalysis');
    }, [fetchCounts, runAnalysis]),
  );

  // The "first story" trail ends here: a choice was made on the selection screen and a story is
  // now open. The celebration fires once - persisting first, so a failed write retries next focus
  // instead of celebrating twice.
  useFocusEffect(
    useCallback(() => {
      if (!shouldCompleteFirstStory(tutorialProgress)) return;
      setFirstStoryProgress(db, { done: true })
        .then(() => showNotification(t('first_story_success'), 'success'))
        .catch((error: unknown) => {
          logger.warn('[MainDashboardScreen] failed to complete the first-story trail.', error);
        });
    }, [tutorialProgress, db, setFirstStoryProgress, showNotification, t]),
  );

  useEffect(() => {
    const handleRemoteChange = (change: { storyId?: string }) => {
      if (change?.storyId === selectedStory?.id) {
        fireAndLog(fetchCounts(), 'fetchCounts');
        fireAndLog(runAnalysis(), 'runAnalysis');
      }
    };
    entityEventEmitter.on('story_data_changed', handleRemoteChange);
    return () => entityEventEmitter.off('story_data_changed', handleRemoteChange);
  }, [selectedStory?.id, fetchCounts, runAnalysis]);

  useScreenHeader({
    target: 'self',
    title: selectedStory?.title || t('dashboard_title'),
    actions: [
      {
        id: 'action-0',
        icon: 'settings-outline',
        label: t('story_settings_title'),
        onPress: () => {
          if (selectedStory?.id) {
            navigateAcross('StorySettings', 'StorySettingsIndex');
          } else {
            showNotification(t('no_story_selected_for_settings'), 'warning');
          }
        },
      },
      {
        id: 'action-report',
        icon: 'flag-outline',
        label: t('report_story_title'),
        visible: showReportAction,
        onPress: () => setReportOpen(true),
      },
    ],
  });

  return (
    <>
      <ReportStoryModal
        visible={reportOpen}
        sending={storyReport.sending}
        storyTitle={selectedStory?.title ?? ''}
        onClose={() => setReportOpen(false)}
        onSend={storyReport.report}
      />
      <MainDashboardContent
        myRole={<StoryMyRoleCard storyId={selectedStory?.id} />}
        story={selectedStory}
        t={t}
        conflictCount={conflictCount}
        conflictSheetOpen={conflictSheetOpen}
        onOpenConflictSheet={() => setConflictSheetOpen(true)}
        onCloseConflictSheet={() => setConflictSheetOpen(false)}
        characterCount={characterCount}
        locationCount={locationCount}
        chapterCount={chapterCount}
        sceneCount={sceneCount}
        choiceCount={choiceCount}
        noteCount={noteCount}
        worldRuleCount={worldRuleCount}
        itemCount={itemCount}
        galleryCount={galleryCount}
        tagCount={tagCount}
        customAttributeCount={customAttributeCount}
        plotCount={plotCount}
        boardCount={boardCount}
        forkCount={forkCount}
        analysisIssueCount={analysisIssueCount}
        onOpenAnalysis={() => {
          if (selectedStory?.id) {
            navigateAcross('StoryAnalysisStack', 'StoryAnalysis', { storyId: selectedStory.id });
          }
        }}
        onOpenOperationLog={() => {
          navigateAcross('OperationLogStack', 'OperationLog');
        }}
        arcs={arcs}
        onOpenArcs={() => {
          navigateAcross('ArcsStack', 'StoryArcList');
        }}
        // The shortcuts that open a form start their stack over: otherwise a form left open there (the
        // character just created, say) comes back as an edit of that entity instead of a new one.
        onOpenArc={(arcId) => {
          navigateAcross('ArcsStack', 'StoryArcForm', { arcId }, { fresh: true });
        }}
        onAddArc={
          canEdit
            ? () => navigateAcross('ArcsStack', 'StoryArcForm', {}, { fresh: true })
            : undefined
        }
        writing={{
          resume: resumeScene,
          canEdit,
          onContinue: (sceneId) =>
            navigateAcross(
              'NarrativeElementsStack',
              canEdit ? 'SceneEditor' : 'SceneDetail',
              { sceneId },
              { fresh: true },
            ),
          onNewScene: () =>
            navigateAcross('NarrativeElementsStack', 'SceneForm', {}, { fresh: true }),
          onNewCharacter: () =>
            navigateAcross('CharactersStack', 'CharacterForm', {}, { fresh: true }),
          onNewNote: () => navigateAcross('NotesStack', 'NoteForm', {}, { fresh: true }),
          onOpenManuscript: () => navigateAcross('NarrativeElementsStack', 'Manuscript', {}),
          onExportManuscript: () => navigateAcross('NarrativeElementsStack', 'ManuscriptExport'),
          onPublishManuscript:
            // Only the owner publishes: a writer sees the story, not the door to put it on the public page.
            canManageStoryPolicy && !isServerless()
              ? () => navigateAcross('StoryShare', 'StoryPublish')
              : undefined,
        }}
      />
    </>
  );
};

export default MainDashboardScreen;
