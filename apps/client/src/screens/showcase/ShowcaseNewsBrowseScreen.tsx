import type { NewsPostReactionSummary, PostReaction } from '@keres/shared';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import Button from '@/src/components/common/controls/Button/Button';
import TextInput from '@/src/components/common/inputs/TextInput/TextInput';
import { ScreenLoading } from '@/src/components/common/feedback/ScreenState/ScreenState';
import NewsPostRow from '@/src/components/features/showcase/NewsPostRow';
import ShowcaseTabs from '@/src/components/features/showcase/ShowcaseTabs';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import type { NewsStackParamList } from '@/src/navigation/stacks/NewsStack';
import { getServerAccessToken } from '@/src/services/api/apiClient';
import { showcaseApiService, type ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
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
import { useNewsPostCoverUrl } from './useNewsPostCoverUrl';
import { showcaseSourceKey, showcaseSourcesOf, useShowcaseSources } from './useShowcaseSources';

type Navigation = NativeStackNavigationProp<NewsStackParamList, 'NewsBrowse'>;

/**
 * Every readable server's posts as one feed, read inside the app: the authors' Timeline first
 * (what people are making and teasing), the administrators' official News after it - kept apart,
 * because an official post is a server's and a timeline post is a person's. Each post says which
 * server it came from; the filters narrow by those servers and by who posted (`@name`, or a
 * word in the title), over what is already loaded. Opening News clears its drawer dot.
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
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, NewsPostReactionSummary>>({});

  const feed = useAggregatedNews(sources, tab);

  const markSeen = useUnseenNewsStore((state) => state.markSeen);
  useEffect(() => {
    void markSeen();
  }, [markSeen]);

  const sourceLabel = (source: ShowcaseSource): string =>
    source.kind === 'server' ? serverDisplayName(source.server, t) : source.origin;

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
  };

  const hasFilters =
    settledQuery.length > 0 ||
    (selectedSources !== null && selectedSources.length < sources.length);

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
          <TextInput
            value={authorQuery}
            onChangeText={setAuthorQuery}
            placeholder={t('news_filter_author_placeholder')}
            accessibilityLabel={t('news_filter_author_placeholder')}
            autoCapitalize="none"
            autoCorrect={false}
            testID="news-author-filter"
            style={{ borderColor: colors.border, marginHorizontal: 4, width: 'auto' }}
          />
        </View>
        <Button
          variant="secondary"
          icon="options-outline"
          onPress={() => setFiltersOpen((open) => !open)}
          testID="news-filters-button"
        >
          {`${t('list_filters_button')}${hasFilters ? ' •' : ''}`}
        </Button>
      </View>
      {filtersOpen ? (
        <View style={styles.serverChips} testID="news-server-filters">
          <Text style={[styles.chipsTitle, { color: colors.textSecondary }]}>
            {t('news_filter_by_server')}
          </Text>
          <View style={styles.chips}>
            {sources.map((source) => {
              const key = showcaseSourceKey(source);
              const selected = selectedSources === null || selectedSources.includes(key);
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  testID={`news-server-filter-${key}`}
                  onPress={() => toggleSource(key)}
                  style={[
                    styles.chip,
                    { borderColor: selected ? colors.primary : colors.border },
                    selected && { backgroundColor: colors.primary },
                  ]}
                >
                  <Text
                    style={[styles.chipText, { color: selected ? colors.onPrimary : colors.text }]}
                    numberOfLines={1}
                  >
                    {sourceLabel(source)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {hasFilters ? (
            <Button variant="secondary" onPress={clearFilters} testID="news-filters-clear">
              {t('showcase_filters_clear')}
            </Button>
          ) : null}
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
    return (
      <View style={styles.container}>
        {header}
        {empty}
      </View>
    );
  }
  if (feed.loading && feed.items.length === 0) {
    return <ScreenLoading message={t('loading')} />;
  }

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.content}
      data={filtered}
      keyExtractor={(item) => `${showcaseSourceKey(item.source)}|${item.post.id}`}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      ListFooterComponent={footer}
      renderItem={({ item }) => (
        <NewsBrowseRow
          item={item}
          serverName={sourceLabel(item.source)}
          post={
            overrides[item.post.id]
              ? { ...item.post, reactions: overrides[item.post.id] }
              : item.post
          }
          canReact={item.source.kind === 'server' && !!getServerAccessToken(item.source.server.id)}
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
        />
      )}
    />
  );
};

/** One feed row: the cover's address is fetched here, in the screen layer, never in the row. */
function NewsBrowseRow({
  item,
  serverName,
  post,
  canReact,
  onPress,
  onReact,
}: {
  item: AggregatedNewsItem;
  serverName: string;
  post: AggregatedNewsItem['post'];
  canReact: boolean;
  onPress: () => void;
  onReact: (reaction: PostReaction) => void;
}) {
  const coverUrl = useNewsPostCoverUrl(item.source, item.post);
  return (
    <NewsPostRow
      post={post}
      serverName={serverName}
      coverUrl={coverUrl}
      canReact={canReact}
      onPress={onPress}
      onReact={onReact}
    />
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...commonScreenStyleDefs(colors),
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 20, paddingBottom: 60 },
    header: { gap: 12, marginBottom: 14 },
    filterRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    filterInput: { flex: 1, minWidth: 0 },
    serverChips: { gap: 8 },
    chipsTitle: { fontSize: 13, fontWeight: '600' },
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
