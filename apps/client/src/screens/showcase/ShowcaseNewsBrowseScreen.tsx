import type { NewsPostReactionSummary, NewsPostSummary, PostReaction } from '@keres/shared';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import Button from '@/src/components/common/controls/Button/Button';
import {
  ScreenError,
  ScreenLoading,
} from '@/src/components/common/feedback/ScreenState/ScreenState';
import NewsPostRow from '@/src/components/features/showcase/NewsPostRow';
import ShowcaseGuestBanner from '@/src/components/features/showcase/ShowcaseGuestBanner';
import ShowcaseTabs from '@/src/components/features/showcase/ShowcaseTabs';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import type { NewsStackParamList } from '@/src/navigation/stacks/NewsStack';
import { getServerAccessToken } from '@/src/services/api/apiClient';
import { showcaseApiService } from '@/src/services/api/ShowcaseApiService';
import { type ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { commonScreenStyleDefs } from '@/src/theme/commonStyles';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';
import type { ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import { useNewsPostCoverUrl } from './useNewsPostCoverUrl';
import { usePagedShowcase } from './usePagedShowcase';
import { useShowcaseSource } from './useShowcaseSource';

type Route = RouteProp<NewsStackParamList, 'NewsBrowse'>;
type Navigation = NativeStackNavigationProp<NewsStackParamList, 'NewsBrowse'>;

type NewsTab = 'news' | 'timeline';

/**
 * One server's News and Timeline, in the app: the administrators' official posts on one tab, every
 * author's user posts on the other. The two collections never mix - an official post is the
 * server's, a timeline post is a person's. A registered server is read as the signed-in account;
 * a guest origin as any visitor would.
 */
const ShowcaseNewsBrowseScreen = () => {
  const { t } = useTranslation();
  useBackButtonHandler({ showWebBackButton: true });
  const navigation = useNavigation<Navigation>();
  const route = useRoute<Route>();
  const { serverId, guestOrigin } = route.params;
  const { source, loading: sourceLoading, missing } = useShowcaseSource({ serverId, guestOrigin });
  const styles = useThemedStyles(createStyles);
  const [tab, setTab] = useState<NewsTab>('news');
  const [overrides, setOverrides] = useState<Record<string, NewsPostReactionSummary>>({});

  const title =
    source?.kind === 'server'
      ? serverDisplayName(source.server, t)
      : (guestOrigin ?? '') || t('news_title');
  useScreenHeader({ target: 'parent', title });

  const sourceKey = source
    ? JSON.stringify(source.kind === 'server' ? source.server.id : source.origin)
    : '';
  const news = usePagedShowcase<NewsPostSummary>(
    `news|${sourceKey}`,
    (offset, limit) => showcaseApiService.listNews(source!, { offset, limit }),
    !!source && tab === 'news',
  );
  const timeline = usePagedShowcase<NewsPostSummary>(
    `timeline|${sourceKey}`,
    (offset, limit) => showcaseApiService.listTimeline(source!, { offset, limit }),
    !!source && tab === 'timeline',
  );
  const list = tab === 'news' ? news : timeline;

  const canReact = source?.kind === 'server' && !!getServerAccessToken(source.server.id);

  const react = async (postId: string, reaction: PostReaction) => {
    if (!source || !canReact) return;
    const summary = await showcaseApiService.reactToPost(source, postId, reaction);
    setOverrides((current) => ({ ...current, [postId]: summary }));
  };

  const header = useMemo(
    () => (
      <View style={styles.header}>
        {source?.kind === 'guest' ? (
          <ShowcaseGuestBanner
            origin={source.origin}
            onRegister={() =>
              navigation.getParent()?.navigate('ServerManagementDrawer', {
                screen: 'ServerRegistration',
                params: { address: source.origin },
              })
            }
          />
        ) : null}
        <ShowcaseTabs
          variant="underline"
          tabs={[
            { key: 'news', label: t('news_tab_news') },
            { key: 'timeline', label: t('news_tab_timeline') },
          ]}
          value={tab}
          onChange={setTab}
        />
        {list.total !== null && !list.loading && !list.failed ? (
          <Text style={styles.count} testID="news-count">
            {t('news_post_count', { count: list.total })}
          </Text>
        ) : null}
      </View>
    ),
    [source, tab, list.total, list.loading, list.failed, navigation, styles, t],
  );

  const footer = (
    <View style={styles.footer}>
      {list.loadingMore ? <ActivityIndicator testID="news-loading-more" /> : null}
      {list.hasMore && !list.loadingMore ? (
        <Button variant="secondary" onPress={list.loadMore} testID="news-more">
          {t('showcase_show_more')}
        </Button>
      ) : null}
    </View>
  );

  const empty = list.loading ? (
    <ActivityIndicator style={styles.state} testID="news-loading" />
  ) : list.failed ? (
    <View style={styles.state}>
      <Text style={styles.stateText}>{t('news_list_failed')}</Text>
      <Button variant="secondary" icon="refresh-outline" onPress={list.reload} testID="news-retry">
        {t('showcase_retry')}
      </Button>
    </View>
  ) : (
    <Text style={[styles.state, styles.stateText]} testID="news-empty">
      {t(tab === 'news' ? 'news_empty_news' : 'news_empty_timeline')}
    </Text>
  );

  if (missing) {
    return <ScreenError message={t('server_not_found')} onGoBack={() => navigation.goBack()} />;
  }
  if (sourceLoading || !source) {
    return <ScreenLoading message={t('loading')} />;
  }

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.content}
      data={list.items}
      keyExtractor={(post) => post.id}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      ListFooterComponent={footer}
      renderItem={({ item }) => (
        <NewsBrowseRow
          source={source}
          post={overrides[item.id] ? { ...item, reactions: overrides[item.id] } : item}
          canReact={canReact}
          onPress={() =>
            navigation.navigate('ShowcasePostDetail', {
              serverId,
              guestOrigin,
              kind: item.kind,
              postId: item.id,
            })
          }
          onReact={(reaction) => void react(item.id, reaction)}
        />
      )}
    />
  );
};

/** One feed row: the cover's address is fetched here, in the screen layer, never in the row. */
function NewsBrowseRow({
  source,
  post,
  canReact,
  onPress,
  onReact,
}: {
  source: ShowcaseSource;
  post: NewsPostSummary;
  canReact: boolean;
  onPress: () => void;
  onReact: (reaction: PostReaction) => void;
}) {
  const coverUrl = useNewsPostCoverUrl(source, post);
  return (
    <NewsPostRow
      post={post}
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
    count: { fontSize: 13, color: colors.textSecondary },
    footer: { alignItems: 'flex-start', marginTop: 10 },
    state: { marginTop: 40, alignSelf: 'center' },
    stateText: { fontSize: 15, color: colors.textSecondary, textAlign: 'center', marginBottom: 12 },
  });

export default ShowcaseNewsBrowseScreen;
