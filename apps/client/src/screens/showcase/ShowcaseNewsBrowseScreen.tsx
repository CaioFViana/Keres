import type { NewsPostReactionSummary, PostReaction } from '@keres/shared';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import Button from '@/src/components/common/controls/Button/Button';
import ListSearchField from '@/src/components/common/lists/GenericFilterSortList/ListSearchField';
import { FiltersButton } from '@/src/components/common/lists/GenericFilterSortList/ListToolbarButtons';
import { ScreenLoading } from '@/src/components/common/feedback/ScreenState/ScreenState';
import NewsFiltersModal from '@/src/components/features/showcase/NewsFiltersModal';
import ShowcaseTabs from '@/src/components/features/showcase/ShowcaseTabs';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import type { NewsStackParamList } from '@/src/navigation/stacks/NewsStack';
import { getServerAccessToken } from '@/src/services/api/apiClient';
import { showcaseApiService, type ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import {
  useEntityEventSubscriptions,
  type EntityEventSubscription,
} from '@/src/hooks/lists/useEntityRefreshLifecycle';
import { NEWS_CHANGED, NEWS_REACTION_CHANGED } from '@/src/state/events/entityEvents';
import ImageZoomViewer from '@/src/components/features/media/MediaPlayer/ImageZoomViewer';
import { useTimelineFavoritesStore } from '@/src/state/ui/timelineFavoritesStore';
import { useUnseenNewsStore } from '@/src/state/ui/unseenNewsStore';
import { type ThemeColors, useTheme } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { commonScreenStyleDefs } from '@/src/theme/commonStyles';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';
import { useDebouncedValue } from '@/src/hooks/ui/useDebouncedValue';
import {
  useAggregatedNews,
  type AggregatedNewsItem,
  type AggregatedNewsTab,
} from './useAggregatedNews';
import { showcaseSourceKey, showcaseSourcesOf, useShowcaseSources } from './useShowcaseSources';
import {
  buildTimelinePickOptions,
  emptyTimelineFilter,
  feedQueryForSource,
  timelineFilterActive,
  type TimelineFilterState,
} from './timelineFeedFilter';
import { NewsFeedRow } from './NewsFeedRow';
import { reconcileTimelineFavorites } from './timelineFavorites';

type Navigation = NativeStackNavigationProp<NewsStackParamList, 'NewsBrowse'>;

/** The News tab reads without a Timeline narrowing; one shared empty record keeps the read's identity. */
const NO_FILTERS: Record<string, never> = {};

/**
 * Every readable server's posts as one feed, read inside the app: the authors' Timeline first
 * (what people are making and teasing), the administrators' official News after it - kept apart,
 * because an official post is a server's and a timeline post is a person's. Each post says which
 * server it came from; the filters - the app lists' own search field and Filters button, opening
 * the same modal the showcase filters use - narrow by those servers and by who posted (`@name`,
 * or a word in the title), over what is already loaded, with the included servers left as chips
 * under the search. Opening News clears its drawer dot.
 */
const ShowcaseNewsBrowseScreen = () => {
  const { t } = useTranslation();
  useBackButtonHandler({ showWebBackButton: true });
  const { colors } = useTheme();
  const navigation = useNavigation<Navigation>();
  const styles = useThemedStyles(createStyles);
  const { servers, guestServers } = useShowcaseSources();
  const sources = useMemo(() => showcaseSourcesOf(servers, guestServers), [servers, guestServers]);

  useScreenHeader({ target: 'parent', title: t('news_title') });

  const [tab, setTab] = useState<AggregatedNewsTab>('timeline');
  const [authorQuery, setAuthorQuery] = useState('');
  const settledQuery = useDebouncedValue(authorQuery.trim().toLowerCase(), 300);
  const [selectedSources, setSelectedSources] = useState<string[] | null>(null);
  const [timelineFilter, setTimelineFilter] = useState<TimelineFilterState>(emptyTimelineFilter);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, NewsPostReactionSummary>>({});
  /** The cover being viewed in full screen, or null. The state lives here; each row just names its address. */
  const [zoomUri, setZoomUri] = useState<string | null>(null);

  // This device's Timeline favourites, per server - and, when a server is signed in, the account's
  // mirror reconciled onto the device: opening the feed after signing in is what ports the
  // guest-gathered favourites to the account.
  const favoritesByOrigin = useTimelineFavoritesStore((state) => state.byOrigin);
  const hydrateFavorites = useTimelineFavoritesStore((state) => state.hydrate);
  useEffect(() => {
    void hydrateFavorites();
  }, [hydrateFavorites]);
  useFocusEffect(
    useCallback(() => {
      for (const source of sources) void reconcileTimelineFavorites(source);
    }, [sources]),
  );

  const filtersBySource = useMemo(
    () =>
      Object.fromEntries(
        sources.map((source) => [
          showcaseSourceKey(source),
          feedQueryForSource(source, timelineFilter, favoritesByOrigin),
        ]),
      ),
    [sources, timelineFilter, favoritesByOrigin],
  );
  const feed = useAggregatedNews(sources, tab, tab === 'timeline' ? filtersBySource : NO_FILTERS);

  const sourceServerIds = useMemo(
    () =>
      new Set(sources.flatMap((source) => (source.kind === 'server' ? [source.server.id] : []))),
    [sources],
  );
  // A publication on a feed server - say, from the admin panel - re-reads the open feed. A reaction
  // only patches that post's counts in place: no refetch, no redraw of the rest. Screens that are not
  // this one ignore both nudges, so nothing refetches in the background.
  const reloadFeed = feed.reload;
  const patchReactions = feed.patchReactions;
  // A marked story the viewer may open goes to its showcase page, on its own server - through the
  // drawer, because the story screen lives in the showcase stack, not in this one.
  const openStoryInShowcase = useCallback(
    (item: AggregatedNewsItem) => {
      if (!item.post.referencedStory?.linkable) return;
      navigation.getParent()?.navigate('ShowcaseDrawer', {
        screen: 'ShowcaseStory',
        params: {
          ...(item.source.kind === 'server'
            ? { serverId: item.source.server.id }
            : { guestOrigin: item.source.origin }),
          storyId: item.post.referencedStory.storyId,
        },
        initial: false,
      });
    },
    [navigation],
  );

  const subscriptions = useMemo<EntityEventSubscription[]>(
    () => [
      {
        event: NEWS_CHANGED,
        listener: (changedServerId: string) => {
          if (!sourceServerIds.has(changedServerId)) return;
          setOverrides({});
          reloadFeed();
        },
      },
      {
        event: NEWS_REACTION_CHANGED,
        listener: (changedServerId: string, postId: string, summary: NewsPostReactionSummary) => {
          if (!sourceServerIds.has(changedServerId)) return;
          patchReactions(changedServerId, postId, summary);
          setOverrides((current) => {
            if (!(postId in current)) return current;
            const next = { ...current };
            delete next[postId];
            return next;
          });
        },
      },
    ],
    [patchReactions, reloadFeed, sourceServerIds],
  );
  useEntityEventSubscriptions(subscriptions);

  const markSeen = useUnseenNewsStore((state) => state.markSeen);
  useEffect(() => {
    void markSeen();
  }, [markSeen]);

  // The drawer probe may still be in flight when this screen mounts (a slow server): whatever
  // official posts the feed itself has loaded are seen too, so the probe landing a moment later
  // cannot resurrect the dot over news the person is reading right now.
  const newestOfficialAt = useMemo(() => {
    let newest: string | null = null;
    for (const item of feed.items) {
      if (item.post.kind === 'official' && (newest === null || item.post.publishedAt > newest)) {
        newest = item.post.publishedAt;
      }
    }
    return newest;
  }, [feed.items]);
  useEffect(() => {
    if (newestOfficialAt) void markSeen(newestOfficialAt);
  }, [markSeen, newestOfficialAt]);

  const sourceLabel = useCallback(
    (source: ShowcaseSource): string =>
      source.kind === 'server' ? serverDisplayName(source.server, t) : source.origin,
    [t],
  );

  const filtered = useMemo(() => {
    return feed.items.filter((item) => {
      if (selectedSources && !selectedSources.includes(showcaseSourceKey(item.source))) {
        return false;
      }
      if (!settledQuery) return true;
      const { post } = item;
      return (
        post.author.username.toLowerCase().includes(settledQuery) ||
        post.author.tag.toLowerCase().includes(settledQuery) ||
        post.title.toLowerCase().includes(settledQuery)
      );
    });
  }, [feed.items, selectedSources, settledQuery]);

  const react = async (item: AggregatedNewsItem, reaction: PostReaction) => {
    const summary = await showcaseApiService.reactToPost(item.source, item.post.id, reaction);
    setOverrides((current) => ({ ...current, [item.post.id]: summary }));
  };

  const toggleSource = (key: string) => {
    setSelectedSources((current) => {
      const base = current ?? sources.map(showcaseSourceKey);
      return base.includes(key) ? base.filter((entry) => entry !== key) : [...base, key];
    });
  };

  const clearFilters = () => {
    setAuthorQuery('');
    setSelectedSources(null);
    setTimelineFilter(emptyTimelineFilter());
  };

  const pickOptions = useMemo(
    () => buildTimelinePickOptions(sources, feed.items, favoritesByOrigin, sourceLabel),
    [sources, feed.items, favoritesByOrigin, sourceLabel],
  );

  /** The modal's multi-selection, back to the feed's own terms: every server chosen is no narrowing. */
  const applyServers = (keys: string[]) => {
    setSelectedSources(keys.length >= sources.length ? null : keys);
  };

  const narrowed = selectedSources !== null;
  const excludedCount = narrowed ? sources.length - selectedSources.length : 0;
  const timelineActive = timelineFilterActive(timelineFilter);
  const hasFilters = settledQuery.length > 0 || narrowed || (tab === 'timeline' && timelineActive);
  const filterCount =
    excludedCount +
    (tab === 'timeline'
      ? (timelineFilter.onlyFavorites ? 1 : 0) +
        timelineFilter.pickedAuthors.length +
        timelineFilter.pickedStories.length +
        timelineFilter.pickedPosts.length
      : 0);
  const pickLabel = (value: string): string =>
    pickOptions.authors.find((option) => option.value === value)?.label ??
    pickOptions.stories.find((option) => option.value === value)?.label ??
    pickOptions.posts.find((option) => option.value === value)?.label ??
    value;

  const header = (
    <View style={styles.header}>
      <ShowcaseTabs
        variant="underline"
        tabs={[
          { key: 'timeline', label: t('news_tab_timeline') },
          { key: 'news', label: t('news_tab_news') },
        ]}
        value={tab}
        onChange={setTab}
      />
      <View style={styles.filterRow}>
        <View style={styles.filterInput}>
          <ListSearchField
            value={authorQuery}
            placeholder={t('news_filter_author_placeholder')}
            onChangeText={setAuthorQuery}
            onSubmitEditing={() => undefined}
            onClear={() => setAuthorQuery('')}
            accessibilityLabel={t('news_filter_author_placeholder')}
            autoCapitalize="none"
            testID="news-author-filter"
          />
        </View>
        <FiltersButton count={filterCount} onPress={() => setFiltersOpen(true)} />
      </View>
      <NewsFiltersModal
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        options={sources.map((source) => ({
          label: sourceLabel(source),
          value: showcaseSourceKey(source),
        }))}
        selected={selectedSources ?? sources.map(showcaseSourceKey)}
        onChange={applyServers}
        narrowed={narrowed || (tab === 'timeline' && timelineActive)}
        onClear={clearFilters}
        timeline={
          tab === 'timeline'
            ? {
                onlyFavorites: timelineFilter.onlyFavorites,
                onOnlyFavoritesChange: (value) =>
                  setTimelineFilter((current) => ({ ...current, onlyFavorites: value })),
                authorOptions: pickOptions.authors,
                pickedAuthors: timelineFilter.pickedAuthors,
                onPickedAuthorsChange: (pickedAuthors) =>
                  setTimelineFilter((current) => ({ ...current, pickedAuthors })),
                storyOptions: pickOptions.stories,
                pickedStories: timelineFilter.pickedStories,
                onPickedStoriesChange: (pickedStories) =>
                  setTimelineFilter((current) => ({ ...current, pickedStories })),
                postOptions: pickOptions.posts,
                pickedPosts: timelineFilter.pickedPosts,
                onPickedPostsChange: (pickedPosts) =>
                  setTimelineFilter((current) => ({ ...current, pickedPosts })),
              }
            : undefined
        }
      />
      {narrowed ? (
        <View style={styles.chips} testID="news-active-server-filters">
          {sources
            .filter((source) => selectedSources.includes(showcaseSourceKey(source)))
            .map((source) => {
              const key = showcaseSourceKey(source);
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityLabel={sourceLabel(source)}
                  testID={`news-active-server-filter-${key}`}
                  onPress={() => toggleSource(key)}
                  style={[
                    styles.chip,
                    { borderColor: colors.primary, backgroundColor: colors.primary },
                  ]}
                >
                  <Text style={[styles.chipText, { color: colors.onPrimary }]} numberOfLines={1}>
                    {`${sourceLabel(source)} ×`}
                  </Text>
                </Pressable>
              );
            })}
        </View>
      ) : null}
      {tab === 'timeline' && timelineActive ? (
        <View style={styles.chips} testID="news-active-timeline-filters">
          {timelineFilter.onlyFavorites ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('news_only_favorites')}
              testID="news-active-favorite-filter"
              onPress={() => setTimelineFilter((current) => ({ ...current, onlyFavorites: false }))}
              style={[
                styles.chip,
                { borderColor: colors.primary, backgroundColor: colors.primary },
              ]}
            >
              <Text style={[styles.chipText, { color: colors.onPrimary }]} numberOfLines={1}>
                {`★ ${t('news_only_favorites')} ×`}
              </Text>
            </Pressable>
          ) : null}
          {timelineFilter.pickedAuthors.map((pick) => (
            <Pressable
              key={pick}
              accessibilityRole="button"
              accessibilityLabel={pickLabel(pick)}
              testID={`news-active-author-filter-${pick}`}
              onPress={() =>
                setTimelineFilter((current) => ({
                  ...current,
                  pickedAuthors: current.pickedAuthors.filter((entry) => entry !== pick),
                }))
              }
              style={[
                styles.chip,
                { borderColor: colors.primary, backgroundColor: colors.primary },
              ]}
            >
              <Text style={[styles.chipText, { color: colors.onPrimary }]} numberOfLines={1}>
                {`${pickLabel(pick)} ×`}
              </Text>
            </Pressable>
          ))}
          {timelineFilter.pickedStories.map((pick) => (
            <Pressable
              key={pick}
              accessibilityRole="button"
              accessibilityLabel={pickLabel(pick)}
              testID={`news-active-story-filter-${pick}`}
              onPress={() =>
                setTimelineFilter((current) => ({
                  ...current,
                  pickedStories: current.pickedStories.filter((entry) => entry !== pick),
                }))
              }
              style={[
                styles.chip,
                { borderColor: colors.primary, backgroundColor: colors.primary },
              ]}
            >
              <Text style={[styles.chipText, { color: colors.onPrimary }]} numberOfLines={1}>
                {`${pickLabel(pick)} ×`}
              </Text>
            </Pressable>
          ))}
          {timelineFilter.pickedPosts.map((pick) => (
            <Pressable
              key={pick}
              accessibilityRole="button"
              accessibilityLabel={pickLabel(pick)}
              testID={`news-active-post-filter-${pick}`}
              onPress={() =>
                setTimelineFilter((current) => ({
                  ...current,
                  pickedPosts: current.pickedPosts.filter((entry) => entry !== pick),
                }))
              }
              style={[
                styles.chip,
                { borderColor: colors.primary, backgroundColor: colors.primary },
              ]}
            >
              <Text style={[styles.chipText, { color: colors.onPrimary }]} numberOfLines={1}>
                {`${pickLabel(pick)} ×`}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {!feed.loading && !feed.failedAll ? (
        <Text style={styles.count} testID="news-count">
          {t('news_post_count', { count: filtered.length })}
        </Text>
      ) : null}
    </View>
  );

  const footer = (
    <View style={styles.footer}>
      {feed.loadingMore ? <ActivityIndicator testID="news-loading-more" /> : null}
      {feed.hasMore && !feed.loadingMore ? (
        <Button variant="secondary" onPress={feed.loadMore} testID="news-more">
          {t('showcase_show_more')}
        </Button>
      ) : null}
    </View>
  );

  const empty = feed.loading ? (
    <ActivityIndicator style={styles.state} testID="news-loading" />
  ) : feed.failedAll ? (
    <View style={styles.state}>
      <Text style={styles.stateText}>{t('news_list_failed')}</Text>
      <Button variant="secondary" icon="refresh-outline" onPress={feed.reload} testID="news-retry">
        {t('showcase_retry')}
      </Button>
    </View>
  ) : (
    <Text style={[styles.state, styles.stateText]} testID="news-empty">
      {t(
        hasFilters
          ? 'showcase_empty_filtered'
          : tab === 'news'
            ? 'news_empty_news'
            : 'news_empty_timeline',
      )}
    </Text>
  );

  if (feed.failedAll && sources.length > 0) {
    // Outside the list there is no content container to inset this: the failed body wears the
    // list's own padded content style, or the header sits flush at the screen edges.
    return (
      <View style={[styles.container, styles.content]} testID="news-failed-state">
        {header}
        {empty}
      </View>
    );
  }
  if (feed.loading && feed.items.length === 0) {
    return <ScreenLoading message={t('loading')} />;
  }

  return (
    <>
      <FlatList
        style={styles.container}
        contentContainerStyle={styles.content}
        data={filtered}
        keyExtractor={(item) => `${showcaseSourceKey(item.source)}|${item.post.id}`}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={footer}
        renderItem={({ item }) => (
          <NewsFeedRow
            item={item}
            serverName={sourceLabel(item.source)}
            post={
              overrides[item.post.id]
                ? { ...item.post, reactions: overrides[item.post.id] }
                : item.post
            }
            canReact={
              item.source.kind === 'server' && !!getServerAccessToken(item.source.server.id)
            }
            onPress={() =>
              navigation.navigate('ShowcasePostDetail', {
                ...(item.source.kind === 'server'
                  ? { serverId: item.source.server.id }
                  : { guestOrigin: item.source.origin }),
                kind: item.post.kind,
                postId: item.post.id,
              })
            }
            onReact={(reaction) => void react(item, reaction)}
            onZoomImage={setZoomUri}
            onOpenStory={openStoryInShowcase}
            favoritesEnabled={tab === 'timeline'}
          />
        )}
      />
      <ImageZoomViewer
        visible={zoomUri !== null}
        uri={zoomUri ?? ''}
        onClose={() => setZoomUri(null)}
      />
    </>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...commonScreenStyleDefs(colors),
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 20, paddingBottom: 60 },
    header: { gap: 12, marginBottom: 14 },
    filterRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    filterInput: { flex: 1, minWidth: 0 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    chipText: { fontSize: 13, fontWeight: '600' },
    count: { fontSize: 13, color: colors.textSecondary },
    footer: { alignItems: 'flex-start', marginTop: 10 },
    state: { marginTop: 40, alignSelf: 'center' },
    stateText: { fontSize: 15, color: colors.textSecondary, textAlign: 'center', marginBottom: 12 },
  });

export default ShowcaseNewsBrowseScreen;
