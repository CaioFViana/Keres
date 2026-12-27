import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import SummaryCard from '@/src/components/common/display/SummaryCard/SummaryCard';
import ServerReLoginBanner from '@/src/components/features/servers/ServerReLoginBanner';
import SyncAccountBanner from '@/src/components/features/servers/SyncAccountBanner';
import FirstStoryStart from '@/src/components/features/story/FirstStoryStart';
import StorySelectionListItem from '@/src/components/features/list-items/StorySelectionListItem';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { Ionicons } from '@expo/vector-icons';
import type { DrawerNavigationProp } from '@react-navigation/drawer';
import type { Story } from '@keres/shared/entities/story/Story';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BackHandler, FlatList, StyleSheet, Text, View } from 'react-native';
import { isServerless, isWebPlatform } from '@/src/utils/platform/clientFlavor';
import { useDrizzle } from '@/src/db';
import type { StorySelectionDrawerParamList } from '@/src/navigation/stacks/StorySelectionStack';
import { useScreenTour } from '@/src/hooks/guides/useScreenTour';
import { useSyncAccountNotice } from '@/src/hooks/guides/useSyncAccountNotice';
import { useServersNeedingReLogin } from '@/src/screens/enter-stack/servers/useServersNeedingReLogin';
import { createServerService } from '@/src/services/servers/ServerService';
import { createStoryContentMetricsService } from '@/src/services/storymanagement/story-lifecycle/StoryContentMetricsService';
import { createStoryService } from '@/src/services/storymanagement/story-lifecycle/StoryService';
import { useNotificationStore } from '@/src/state/ui/notificationStore';
import { useStoryListStore } from '@/src/state/story/storyListStore';
import { useStoryStore } from '@/src/state/story/storyStore';
import { useSummaryStore } from '@/src/state/story/summaryStore';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { type ThemeColors, useTheme } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { commonScreenStyleDefs } from '@/src/theme/commonStyles';
import { AppAlert } from '@/src/state/ui/AppAlert';
import GuideAnchor from '@/src/components/features/guides/GuideAnchor';
import { logger } from '@/src/utils/logging/logger';
import { useEntityInitialLoad } from '@/src/hooks/lists/useEntityRefreshLifecycle';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';

type RootStackParamList = {
  ColdInstall: undefined;
  StorySelection: undefined;
  MainSystem: { storyId: string };
  StoryForm: { storyId?: string; start?: 'blank' | 'packs' };
  Settings: undefined;
};

type StorySelectionScreenNavigationProp = NativeStackNavigationProp<
  RootStackParamList,
  'StorySelection'
>;

const StorySelectionScreen = () => {
  useBackButtonHandler();
  useScreenTour('StorySelectionMain');
  const navigation = useNavigation<StorySelectionScreenNavigationProp>();
  const { colors, setTheme } = useTheme();
  const drizzleClient = useDrizzle();
  const [storyService] = useState(() => createStoryService(drizzleClient));
  const [storyContentMetricsService] = useState(() =>
    createStoryContentMetricsService(drizzleClient),
  );
  const [serverService] = useState(() => createServerService(drizzleClient));
  const { setSelectedStory } = useStoryStore();
  const { stories, fetchStories, updateStoryFavoriteStatus } = useStoryListStore();
  const { t } = useTranslation();

  const { showNotification } = useNotificationStore();
  const [serverNamesById, setServerNamesById] = useState<Record<string, string>>({});
  // `null` until the servers have been read: the account notice must not mistake "not read yet" for "none".
  const [serverCount, setServerCount] = useState<number | null>(null);

  const summary = useSummaryStore((state) => state.summary);
  const updateSummary = useSummaryStore((state) => state.updateSummary);

  const { userId, showTutorials, tutorialProgress, setFirstStoryProgress } = useUserSettingsStore();

  const backPressTimer = useRef<number | null>(null);
  const isFocused = useIsFocused();

  const fetchStoriesData = useCallback(async () => {
    await fetchStories(storyService);
  }, [fetchStories, storyService]);

  const fetchServerNames = useCallback(async () => {
    const servers = await serverService.getAllServers();
    setServerNamesById(
      Object.fromEntries(servers.map((server) => [server.id, serverDisplayName(server, t)])),
    );
    setServerCount(servers.length);
  }, [serverService, t]);

  useEffect(() => {
    if (!isFocused) {
      return;
    }
    // The web build has no hardware back button; registering only logs
    // "BackHandler is not supported on web" noise.
    if (isWebPlatform()) {
      return;
    }

    const backAction = () => {
      if (backPressTimer.current && Date.now() - backPressTimer.current < 2000) {
        BackHandler.exitApp();
        return true;
      } else {
        backPressTimer.current = Date.now();
        showNotification(t('press_back_again_to_exit'), 'info');
        return true;
      }
    };

    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);

    return () => backHandler.remove();
  }, [isFocused, t, showNotification]);

  const fetchSummary = useCallback(async () => {
    try {
      const [storyCounts, contentCounts] = await Promise.all([
        storyContentMetricsService.getCatalogCounts(),
        storyContentMetricsService.getContentCounts(),
      ]);

      updateSummary({
        ...storyCounts,
        ...contentCounts,
      });
    } catch (error) {
      logger.error(t('error_fetching_summary'), error);
      AppAlert.alert(t('error'), t('failed_to_load_summary_data'));
    }
  }, [storyContentMetricsService, updateSummary, t]);

  useEffect(() => {
    if (isFocused) {
      fireAndLog(fetchStoriesData(), 'fetchStoriesData');
      fireAndLog(fetchSummary(), 'fetchSummary');
      setTheme('default');
    }
  }, [isFocused, setTheme, fetchStoriesData, fetchSummary]);

  const refreshServerNames = useCallback(async () => {
    if (isFocused) await fetchServerNames();
  }, [isFocused, fetchServerNames]);
  useEntityInitialLoad(refreshServerNames);

  const handleSelectStory = useCallback(
    (story: Story) => {
      setSelectedStory(story);
      setTheme(story.theme || 'default');
      navigation.replace('MainSystem', { storyId: story.id });
    },
    [navigation, setSelectedStory, setTheme],
  );

  const openServerManagement = useCallback(() => {
    navigation
      .getParent<DrawerNavigationProp<StorySelectionDrawerParamList>>()
      ?.navigate('ServerManagementDrawer', { screen: 'ServerManagement' });
  }, [navigation]);
  const { visible: syncNoticeVisible, dismiss: dismissSyncNotice } =
    useSyncAccountNotice(serverCount);
  const handleSyncNoticeAction = useCallback(() => {
    dismissSyncNotice();
    openServerManagement();
  }, [dismissSyncNotice, openServerManagement]);

  // A server whose session expired: the sync failure toast is long gone, so the story list
  // carries the card until signing in again makes the condition false. Straight to that
  // server's form - choosing it again from a list would only repeat the question.
  const serversNeedingReLogin = useServersNeedingReLogin();
  const openServerReLogin = useCallback(
    (serverId: string) => {
      navigation
        .getParent<DrawerNavigationProp<StorySelectionDrawerParamList>>()
        ?.navigate('ServerManagementDrawer', { screen: 'ServerReLogin', params: { serverId } });
    },
    [navigation],
  );

  const handleCreateNewStory = useCallback(() => {
    navigation.navigate('StoryForm', {});
  }, [navigation]);

  const recordTrailChoice = useCallback(
    (patch: Parameters<typeof setFirstStoryProgress>[1]) => {
      setFirstStoryProgress(drizzleClient, patch).catch((error: unknown) => {
        logger.warn('[StorySelectionScreen] failed to record the first-story choice.', error);
      });
    },
    [drizzleClient, setFirstStoryProgress],
  );

  // Each card of the first-story panel goes straight to what it describes; the choice is remembered
  // so the dashboard can celebrate the first story once one is open.
  const handleStartBlank = useCallback(() => {
    navigation.navigate('StoryForm', { start: 'blank' });
    recordTrailChoice({ choice: 'create' });
  }, [navigation, recordTrailChoice]);

  const handleStartWithPacks = useCallback(() => {
    navigation.navigate('StoryForm', { start: 'packs' });
    recordTrailChoice({ choice: 'create' });
  }, [navigation, recordTrailChoice]);

  const handleStartFromExample = useCallback(() => {
    navigation.getParent()?.navigate('ExampleStories');
    recordTrailChoice({ choice: 'example' });
  }, [navigation, recordTrailChoice]);

  const handleTrailLater = useCallback(() => {
    recordTrailChoice({ dismissed: true });
  }, [recordTrailChoice]);

  const showTrailCta =
    showTutorials && !tutorialProgress.firstStory?.done && !tutorialProgress.firstStory?.dismissed;

  useScreenHeader({
    target: 'parent',
    title: t('story_selection_title'),
    actions: [
      { id: 'action-0', icon: 'add', label: t('create_new_story'), onPress: handleCreateNewStory },
      // Where a person looking at their stories goes to bring one in; the menu has it too.
      {
        id: 'action-1',
        icon: 'download-outline',
        label: t('import_story_title'),
        onPress: () => navigation.getParent()?.navigate('ImportStory'),
      },
      // A server's public site - what others published there - is a step away; a build with no server has none.
      {
        id: 'action-2',
        icon: 'storefront-outline',
        label: t('showcase_title'),
        onPress: () => navigation.getParent()?.navigate('ShowcaseDrawer'),
        visible: !isServerless(),
      },
    ],
  });

  const handleEditStory = useCallback(
    (storyId: string) => {
      navigation.navigate('StoryForm', { storyId });
    },
    [navigation],
  );

  const toggleFavorite = useCallback(
    async (storyId: string, currentFavoriteStatus: boolean) => {
      if (!userId) {
        logger.error('User not logged in. Cannot toggle favorite status.');
        return;
      }
      try {
        await storyService.updateStoryFavoriteStatus(userId, storyId, !currentFavoriteStatus);
        updateStoryFavoriteStatus(storyId, !currentFavoriteStatus);
      } catch (error) {
        logger.error('Error toggling favorite status:', error);
        AppAlert.alert(t('error'), t('failed_to_update_favorite_status'));
      }
    },
    [storyService, t, updateStoryFavoriteStatus, userId],
  );

  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.container} testID="story-selection-screen">
      <GuideAnchor screen="StorySelection" part="list" style={styles.list}>
        <FlatList
          data={stories}
          renderItem={({ item }) => (
            <StorySelectionListItem
              story={item}
              serverName={item.serverId ? serverNamesById[item.serverId] : undefined}
              onSelectStory={handleSelectStory}
              onToggleFavorite={toggleFavorite}
              onEditStory={handleEditStory}
            />
          )}
          keyExtractor={(item) => item.id}
          ListHeaderComponent={
            <>
              {summary && <SummaryCard {...summary} title={t('global_summary')} />}

              <Text style={styles.title}>{t('your_stories')}</Text>
              {syncNoticeVisible && (
                <SyncAccountBanner
                  onCreateAccount={handleSyncNoticeAction}
                  onLater={dismissSyncNotice}
                />
              )}
              {!isServerless() &&
                serversNeedingReLogin.map((server) => (
                  <ServerReLoginBanner
                    key={server.id}
                    serverId={server.id}
                    serverName={serverDisplayName(server, t)}
                    onReLogin={() => openServerReLogin(server.id)}
                  />
                ))}
              {showTrailCta && (
                <FirstStoryStart
                  onBlank={handleStartBlank}
                  onPacks={handleStartWithPacks}
                  onExample={handleStartFromExample}
                  onLater={handleTrailLater}
                />
              )}
            </>
          }
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <View style={styles.emptyIconWrap}>
                <Ionicons name="book-outline" size={28} color={colors.onPrimaryContainer} />
              </View>
              <Text style={styles.emptyText}>{t('no_stories_found_create_one')}</Text>
            </View>
          }
          style={styles.list}
          contentContainerStyle={styles.listContent}
          testID="story-selection-list"
        />
      </GuideAnchor>
    </View>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    // Bleed to the screen edges with no breathing room of its own: the padding lives inside the
    // list's scroll instead, so its scrollbar reaches the bottom and right edges of the screen.
    ...commonScreenStyleDefs(colors),
    title: {
      fontSize: 24,
      fontWeight: 'bold',
      marginBottom: 16,
      marginTop: 4,
      color: colors.text,
    },
    emptyState: {
      alignItems: 'center',
      paddingVertical: 36,
      paddingHorizontal: 24,
    },
    emptyIconWrap: {
      width: 64,
      height: 64,
      borderRadius: 32,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.primaryContainer,
      marginBottom: 14,
    },
    emptyText: {
      color: colors.textSecondary,
      fontSize: 15,
      textAlign: 'center',
      lineHeight: 22,
    },
    list: {
      flex: 1,
    },
    listContent: {
      padding: 20,
    },
  });

export default StorySelectionScreen;
