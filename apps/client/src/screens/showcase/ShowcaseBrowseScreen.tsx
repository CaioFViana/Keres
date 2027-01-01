import type {
  ShowcaseAuthorCard,
  ShowcaseFacets,
  ShowcasePackCard,
  ShowcaseStoryCard,
} from '@keres/shared';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { LoadingIndicator } from '@/src/components/common/feedback/LoadingIndicator/LoadingIndicator';
import Button from '@/src/components/common/controls/Button/Button';
import ShowcaseAuthorRow from '@/src/components/features/showcase/ShowcaseAuthorRow';
import ShowcasePackRow from '@/src/components/features/showcase/ShowcasePackRow';
import ShowcaseSearchBar from '@/src/components/features/showcase/ShowcaseSearchBar';
import ShowcaseStoryRow from '@/src/components/features/showcase/ShowcaseStoryRow';
import ShowcaseTabs from '@/src/components/features/showcase/ShowcaseTabs';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import { useDebouncedValue } from '@/src/hooks/ui/useDebouncedValue';
import type { ShowcaseStackParamList, ShowcaseTab } from '@/src/navigation/stacks/ShowcaseStack';
import {
  showcaseApiService,
  showcaseCoverUrl,
  type ShowcaseSource,
} from '@/src/services/api/ShowcaseApiService';
import { type ThemeColors, useTheme } from '@/src/theme';
import { commonScreenStyleDefs } from '@/src/theme/commonStyles';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import {
  hasActiveShowcaseFilters,
  NO_SHOWCASE_FILTERS,
  storyQueryOf,
} from '@/src/utils/format/showcaseFilters';
import { packMatches } from '@/src/utils/format/showcasePacks';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';
import { logger } from '@/src/utils/logging/logger';
import { useAggregatedShowcase, type AggregatedShowcaseItem } from './useAggregatedShowcase';
import { showcaseSourceKey, showcaseSourcesOf, useShowcaseSources } from './useShowcaseSources';

type Route = RouteProp<ShowcaseStackParamList, 'ShowcaseBrowse'>;
type Navigation = NativeStackNavigationProp<ShowcaseStackParamList, 'ShowcaseBrowse'>;

const byUpdatedAtDesc = (a: string, b: string) => (a < b ? 1 : -1);

function compareStories(
  sort: string,
): (
  a: AggregatedShowcaseItem<ShowcaseStoryCard>,
  b: AggregatedShowcaseItem<ShowcaseStoryCard>,
) => number {
  return (a, b) => {
    if (sort === 'title') {
      const byTitle = a.item.snapshot.title.localeCompare(b.item.snapshot.title);
      if (byTitle !== 0) return byTitle;
    } else if (sort === 'author') {
      const byAuthor = a.item.owner.username.localeCompare(b.item.owner.username);
      if (byAuthor !== 0) return byAuthor;
    }
    return byUpdatedAtDesc(a.item.updatedAt, b.item.updatedAt);
  };
}

const compareAuthors = (
  a: AggregatedShowcaseItem<ShowcaseAuthorCard>,
  b: AggregatedShowcaseItem<ShowcaseAuthorCard>,
) => byUpdatedAtDesc(a.item.updatedAt, b.item.updatedAt);

const comparePacks = (
  a: AggregatedShowcaseItem<ShowcasePackCard>,
  b: AggregatedShowcaseItem<ShowcasePackCard>,
) => byUpdatedAtDesc(a.item.updatedAt, b.item.updatedAt);

function mergeFacets(all: (ShowcaseFacets | null)[]): ShowcaseFacets | null {
  const present = all.filter((facets): facets is ShowcaseFacets => facets !== null);
  if (present.length === 0) return null;
  const merge = (pick: (facets: ShowcaseFacets) => ShowcaseFacets[keyof ShowcaseFacets]) => {
    const counts = new Map<string, number>();
    for (const facets of present) {
      for (const facet of pick(facets)) {
        counts.set(facet.value, (counts.get(facet.value) ?? 0) + facet.count);
      }
    }
    return Array.from(counts, ([value, count]) => ({ value, count }));
  };
  return {
    genres: merge((facets) => facets.genres),
    languages: merge((facets) => facets.languages),
    mediums: merge((facets) => facets.mediums),
    types: merge((facets) => facets.types),
  };
}

function sourceParamsOf(source: ShowcaseSource) {
  return source.kind === 'server' ? { serverId: source.server.id } : { guestOrigin: source.origin };
}

/**
 * The catalogue of every readable server's public site, as one list to browse inside the app:
 * the Stories, Authors and Packs tabs (underlined, like News), searched and filtered as the
 * website's lists are - the filters the servers offer, with how many stories carry each value,
 * counted across all of them - and narrowed to chosen servers by their chips. Stories stay
 * portrait-covered entries here; posts are articles in News.
 */
const ShowcaseBrowseScreen = () => {
  useBackButtonHandler({ showWebBackButton: true });
  const { t } = useTranslation();
  const navigation = useNavigation<Navigation>();
  const route = useRoute<Route>();
  // The drawer opens this root with no params at all: the tab is optional, the object is not there.
  const initialTab = route.params?.tab;
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { servers, guestServers } = useShowcaseSources();
  const sources = useMemo(() => showcaseSourcesOf(servers, guestServers), [servers, guestServers]);

  useScreenHeader({ target: 'parent', title: t('showcase_title') });

  const [tab, setTab] = useState<ShowcaseTab>(initialTab ?? 'stories');
  const [filters, setFilters] = useState(NO_SHOWCASE_FILTERS);
  const settledQuery = useDebouncedValue(filters.q, 300);
  const settled = useMemo(() => ({ ...filters, q: settledQuery }), [filters, settledQuery]);
  const [facets, setFacets] = useState<ShowcaseFacets | null>(null);
  const [selectedSources, setSelectedSources] = useState<string[] | null>(null);

  const sourcesSignature = useMemo(
    () => sources.map(showcaseSourceKey).sort().join('|'),
    [sources],
  );

  useEffect(() => {
    let cancelled = false;
    fireAndLog(
      (async () => {
        const settledFacets = await Promise.all(
          sources.map(async (source) => {
            try {
              return await showcaseApiService.getFacets(source);
            } catch (error) {
              logger.debug('ShowcaseBrowseScreen: no facets from a source.', error);
              return null;
            }
          }),
        );
        if (!cancelled) setFacets(mergeFacets(settledFacets));
      })(),
      'ShowcaseBrowseScreen.facets',
    );
    return () => {
      cancelled = true;
    };
    // Facets count what is on show, not what the person is filtering by: sources only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourcesSignature]);

  const fetchStories = useCallback(
    (source: ShowcaseSource, offset: number, limit: number) =>
      showcaseApiService.listStories(source, storyQueryOf(settled, offset, limit)),
    [settled],
  );
  const fetchAuthors = useCallback(
    (source: ShowcaseSource, offset: number, limit: number) =>
      showcaseApiService.listAuthors(source, {
        q: settledQuery.trim(),
        limit,
        offset,
      }),
    [settledQuery],
  );
  const fetchPacks = useCallback(async (source: ShowcaseSource) => {
    const packs = await showcaseApiService.listPacks(source);
    return { items: packs, total: packs.length };
  }, []);

  const storiesCompare = useMemo(() => compareStories(settled.sort), [settled.sort]);
  const stories = useAggregatedShowcase(
    sources,
    `stories|${JSON.stringify(settled)}`,
    fetchStories,
    storiesCompare,
    { enabled: tab === 'stories' },
  );
  const authors = useAggregatedShowcase(
    sources,
    `authors|${settledQuery}`,
    fetchAuthors,
    compareAuthors,
    { enabled: tab === 'authors' },
  );
  const packs = useAggregatedShowcase(sources, 'packs', fetchPacks, comparePacks, {
    enabled: tab === 'packs',
    whole: true,
  });

  const filterByServer = <T,>(items: AggregatedShowcaseItem<T>[]) =>
    selectedSources === null
      ? items
      : items.filter((entry) => selectedSources.includes(showcaseSourceKey(entry.source)));

  const shownStories = useMemo(
    () => filterByServer(stories.items),
    // filterByServer reads selectedSources and items; both are named here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stories.items, selectedSources],
  );
  const shownAuthors = useMemo(
    () => filterByServer(authors.items),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [authors.items, selectedSources],
  );
  const shownPacks = useMemo(
    () => filterByServer(packs.items).filter((entry) => packMatches(entry.item, settledQuery)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [packs.items, selectedSources, settledQuery],
  );

  const list =
    tab === 'stories'
      ? stories
      : tab === 'authors'
        ? authors
        : { ...packs, hasMore: false, loadMore: () => {} };

  const toggleSource = (key: string) => {
    setSelectedSources((current) => {
      const base = current ?? sources.map(showcaseSourceKey);
      return base.includes(key) ? base.filter((entry) => entry !== key) : [...base, key];
    });
  };

  const filtered = tab === 'stories' ? hasActiveShowcaseFilters(settled) : !!settledQuery.trim();
  const shownCount =
    tab === 'stories'
      ? shownStories.length
      : tab === 'authors'
        ? shownAuthors.length
        : shownPacks.length;
  const countText =
    tab === 'stories'
      ? t('showcase_story_count', { count: shownCount })
      : tab === 'authors'
        ? t('showcase_author_count', { count: shownCount })
        : t('showcase_pack_count', { count: shownCount });

  const activeChips: { key: string; label: string; clear: () => void }[] = [];
  if (tab === 'stories') {
    if (settled.genre)
      activeChips.push({
        key: 'genre',
        label: settled.genre,
        clear: () => setFilters((current) => ({ ...current, genre: null })),
      });
    if (settled.language)
      activeChips.push({
        key: 'language',
        label: settled.language,
        clear: () => setFilters((current) => ({ ...current, language: null })),
      });
    if (settled.type)
      activeChips.push({
        key: 'type',
        label: t(settled.type === 'branching' ? 'showcase_type_branching' : 'showcase_type_linear'),
        clear: () => setFilters((current) => ({ ...current, type: null })),
      });
    if (settled.medium)
      activeChips.push({
        key: 'medium',
        label: settled.medium,
        clear: () => setFilters((current) => ({ ...current, medium: null })),
      });
  }

  const header = (
    <View style={styles.header}>
      <ShowcaseTabs
        variant="underline"
        tabs={[
          { key: 'stories', label: t('showcase_tab_stories') },
          { key: 'authors', label: t('showcase_tab_authors') },
          { key: 'packs', label: t('showcase_tab_packs') },
        ]}
        value={tab}
        onChange={setTab}
      />
      <ShowcaseSearchBar
        withFilters={tab === 'stories'}
        placeholder={t(`showcase_search_${tab}`)}
        filters={filters}
        onChange={setFilters}
        facets={facets}
      />
      {activeChips.length > 0 ? (
        <View style={styles.chips} testID="showcase-active-filters">
          {activeChips.map((chip) => (
            <Pressable
              key={chip.key}
              accessibilityRole="button"
              accessibilityLabel={chip.label}
              testID={`showcase-active-filter-${chip.key}`}
              onPress={chip.clear}
              style={[
                styles.chip,
                { borderColor: colors.primary, backgroundColor: colors.primary },
              ]}
            >
              <Text style={[styles.chipText, { color: colors.onPrimary }]} numberOfLines={1}>
                {chip.label} ×
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {sources.length > 1 ? (
        <View style={styles.chips} testID="showcase-server-filters">
          {sources.map((source) => {
            const key = showcaseSourceKey(source);
            const selected = selectedSources === null || selectedSources.includes(key);
            return (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                testID={`showcase-server-filter-${key}`}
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
                  {source.kind === 'server' ? serverDisplayName(source.server, t) : source.origin}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {!list.loading && !list.failedAll ? (
        <Text style={styles.count} testID="showcase-count">
          {countText}
        </Text>
      ) : null}
    </View>
  );

  const footer = (
    <View style={styles.footer}>
      {list.loadingMore ? <LoadingIndicator testID="showcase-loading-more" /> : null}
      {list.hasMore && !list.loadingMore ? (
        <Button variant="secondary" onPress={list.loadMore} testID="showcase-more">
          {t('showcase_show_more')}
        </Button>
      ) : null}
    </View>
  );

  const empty = list.loading ? (
    <LoadingIndicator style={styles.state} testID="showcase-loading" />
  ) : list.failedAll ? (
    <View style={styles.state}>
      <Text style={styles.stateText}>{t('showcase_list_failed')}</Text>
      <Button
        variant="secondary"
        icon="refresh-outline"
        onPress={list.reload}
        testID="showcase-retry"
      >
        {t('showcase_retry')}
      </Button>
    </View>
  ) : (
    <Text style={[styles.state, styles.stateText]} testID="showcase-empty">
      {t(filtered ? 'showcase_empty_filtered' : `showcase_empty_${tab}`)}
    </Text>
  );

  if (tab === 'stories') {
    return (
      <FlatList
        style={styles.container}
        contentContainerStyle={styles.content}
        data={shownStories}
        keyExtractor={(entry) => `${showcaseSourceKey(entry.source)}|${entry.item.storyId}`}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={footer}
        stickyHeaderIndices={[0]}
        renderItem={({ item: entry }) => (
          <ShowcaseStoryRow
            story={entry.item}
            coverUrl={
              entry.item.hasCover ? showcaseCoverUrl(entry.source, entry.item.storyId) : null
            }
            onPress={() =>
              navigation.navigate('ShowcaseStory', {
                ...sourceParamsOf(entry.source),
                storyId: entry.item.storyId,
              })
            }
          />
        )}
      />
    );
  }
  if (tab === 'packs') {
    return (
      <FlatList
        style={styles.container}
        contentContainerStyle={styles.content}
        data={shownPacks}
        keyExtractor={(entry) => `${showcaseSourceKey(entry.source)}|${entry.item.id}`}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={footer}
        stickyHeaderIndices={[0]}
        renderItem={({ item: entry }) => (
          <ShowcasePackRow
            pack={entry.item}
            onPress={() =>
              navigation.navigate('ShowcasePack', {
                ...sourceParamsOf(entry.source),
                packId: entry.item.id,
              })
            }
          />
        )}
      />
    );
  }
  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.content}
      data={shownAuthors}
      keyExtractor={(entry) => `${showcaseSourceKey(entry.source)}|${entry.item.owner.username}`}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      ListFooterComponent={footer}
      stickyHeaderIndices={[0]}
      renderItem={({ item: entry }) => (
        <ShowcaseAuthorRow
          author={entry.item}
          onPress={() =>
            navigation.navigate('ShowcaseAuthor', {
              ...sourceParamsOf(entry.source),
              username: entry.item.owner.username,
            })
          }
        />
      )}
    />
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...commonScreenStyleDefs(colors),
    content: { padding: 20, paddingBottom: 60 },
    header: { marginBottom: 14, gap: 10 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    chipText: { fontSize: 13, fontWeight: '600' },
    count: { fontSize: 13, color: colors.textSecondary },
    footer: { alignItems: 'center', marginTop: 6 },
    state: { marginTop: 24, alignItems: 'center', gap: 12 },
    stateText: { fontSize: 14, color: colors.textSecondary, textAlign: 'center' },
  });

export default ShowcaseBrowseScreen;
