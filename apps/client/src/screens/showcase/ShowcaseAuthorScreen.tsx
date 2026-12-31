import type { NewsPostSummary, PostReaction, ProfileLink } from '@keres/shared';
import { profileLinkPlatformById, profileLinkPlatformForUrl } from '@keres/shared';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Avatar from '@/src/components/common/display/Avatar/Avatar';
import Button from '@/src/components/common/controls/Button/Button';
import {
  ScreenError,
  ScreenLoading,
} from '@/src/components/common/feedback/ScreenState/ScreenState';
import NewsPostRow, { FavoriteStar } from '@/src/components/features/showcase/NewsPostRow';
import ShowcaseGuestBanner from '@/src/components/features/showcase/ShowcaseGuestBanner';
import ShowcaseStoryRow from '@/src/components/features/showcase/ShowcaseStoryRow';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import type { ShowcaseStackParamList } from '@/src/navigation/stacks/ShowcaseStack';
import { getServerAccessToken } from '@/src/services/api/apiClient';
import {
  showcaseApiService,
  showcaseCoverUrl,
  showcaseSourceUrl,
  type ShowcaseSource,
} from '@/src/services/api/ShowcaseApiService';
import { type ThemeColors, useTheme } from '@/src/theme';
import { commonScreenStyleDefs } from '@/src/theme/commonStyles';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { buildAuthorPublicUrl } from '@/src/utils/format/showcaseUrls';
import {
  favoriteOriginKey,
  useTimelineFavoritesStore,
} from '@/src/state/ui/timelineFavoritesStore';
import { useNewsPostCoverUrl } from './useNewsPostCoverUrl';
import { usePagedShowcase } from './usePagedShowcase';
import { useShowcaseAuthor } from './useShowcaseAuthor';
import { useShowcaseEnabled } from './useShowcaseEnabled';
import { useShowcaseSource } from './useShowcaseSource';
import {
  reconcileTimelineFavorites,
  setAuthorFavorite,
  setPostFavorite,
  timelineSourceSignedIn,
  timelineSourceUrl,
} from '@/src/services/showcase/timelineFavoritesService';
import { usePostsLoginRequired } from './usePostsLoginRequired';

type Route = RouteProp<ShowcaseStackParamList, 'ShowcaseAuthor'>;
type Navigation = NativeStackNavigationProp<ShowcaseStackParamList, 'ShowcaseAuthor'>;

/** Where a link goes, for the person to see before they follow it. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const isWebLink = (link: ProfileLink) => /^https?:\/\//i.test(link.url);

/**
 * An author's page of a server's public site, inside the app: their biography and links, written for this
 * page, and the stories they have on show.
 */
const ShowcaseAuthorScreen = () => {
  useBackButtonHandler({ showWebBackButton: true });
  const { t } = useTranslation();
  const { colors } = useTheme();
  const navigation = useNavigation<Navigation>();
  const route = useRoute<Route>();
  const { serverId, guestOrigin, username } = route.params;
  const { source, loading, missing } = useShowcaseSource({ serverId, guestOrigin });
  const showcaseEnabled = useShowcaseEnabled(source);
  const state = useShowcaseAuthor(source, username);
  const styles = useThemedStyles(createStyles);
  // The author's timeline: their published user posts only (official posts never land here).
  // A server that requires sign-in for its posts gets the explanation instead of the list.
  const postsGated = usePostsLoginRequired(source) && !!source && !timelineSourceSignedIn(source);
  const authorPosts = usePagedShowcase<NewsPostSummary>(
    `author-posts:${source?.kind === 'server' ? source.server.id : (source?.origin ?? '')}:${username}`,
    (offset, limit) => showcaseApiService.listAuthorPosts(source!, username, { offset, limit }),
    !!source && !postsGated,
  );
  // Opening an author's timeline reconciles this server's favourites like the feed does.
  const hydrateFavorites = useTimelineFavoritesStore((state) => state.hydrate);
  useEffect(() => {
    void hydrateFavorites();
    if (source) void reconcileTimelineFavorites(source);
  }, [hydrateFavorites, source]);
  const originKey = source ? favoriteOriginKey(timelineSourceUrl(source)) : null;
  const favoriteAuthors = useTimelineFavoritesStore((state) =>
    originKey ? state.byOrigin[originKey]?.authors : undefined,
  );
  const canReactPosts = source?.kind === 'server' && !!getServerAccessToken(source.server.id);
  const [postReactions, setPostReactions] = useState<
    Record<string, import('@keres/shared').NewsPostReactionSummary>
  >({});

  const openInBrowser =
    source && showcaseEnabled
      ? () => void Linking.openURL(buildAuthorPublicUrl(showcaseSourceUrl(source), username))
      : undefined;
  const ownServerId =
    source?.kind === 'server' &&
    !!source.server.userName &&
    source.server.userName.toLowerCase() === username.toLowerCase()
      ? source.server.id
      : null;
  useScreenHeader({
    target: 'parent',
    // The header carries the author's own name once their page is read; until then the route's username.
    title: state.status === 'ready' ? state.page.owner.username : username,
    actions: [
      {
        id: 'open-in-browser',
        icon: 'open-outline',
        label: t('showcase_open_in_browser'),
        onPress: () => openInBrowser?.(),
        visible: !!openInBrowser,
      },
      {
        id: 'edit-author-page',
        icon: 'pencil-outline',
        label: t('server_action_author_page'),
        onPress: () =>
          navigation.getParent()?.navigate('ServerManagementDrawer', {
            screen: 'PublicProfile',
            params: { serverId: ownServerId! },
          }),
        visible: ownServerId !== null,
      },
    ],
  });

  if (missing) {
    return <ScreenError message={t('server_not_found')} onGoBack={() => navigation.goBack()} />;
  }
  if (loading || state.status === 'loading') {
    return <ScreenLoading message={t('loading')} />;
  }
  if (state.status !== 'ready') {
    return (
      <ScreenError
        message={t(`showcase_author_${state.status}`)}
        onGoBack={() => navigation.goBack()}
      />
    );
  }

  const { page } = state;
  const { owner } = page;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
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

      <View style={styles.profile}>
        <Avatar color={owner.avatarColor} icon={owner.avatarIcon} seed={owner.username} size={72} />
        <View style={styles.names}>
          <Text style={styles.name} accessibilityRole="header">
            {owner.username}
          </Text>
          <Text style={styles.tag}>
            {`@${owner.tag} · ${t('showcase_story_count', { count: page.stories.length })}${page.favoritesCount !== undefined ? ` · ★ ${page.favoritesCount}` : ''}`}
          </Text>
        </View>
        {source &&
        !(
          source.kind === 'server' &&
          source.server.userName?.toLowerCase() === owner.username.toLowerCase()
        ) ? (
          <FavoriteStar
            favorited={
              favoriteAuthors?.some(
                (author) => author.username.toLowerCase() === owner.username.toLowerCase(),
              ) ?? false
            }
            label={t(
              favoriteAuthors?.some(
                (author) => author.username.toLowerCase() === owner.username.toLowerCase(),
              )
                ? 'news_unfavorite_author'
                : 'news_favorite_author',
              { name: owner.username },
            )}
            onPress={() =>
              setAuthorFavorite(
                source,
                { username: owner.username, tag: owner.tag },
                !(
                  favoriteAuthors?.some(
                    (author) => author.username.toLowerCase() === owner.username.toLowerCase(),
                  ) ?? false
                ),
              )
            }
            testID={`showcase-author-favorite-${owner.username}`}
            activeColor={colors.primary}
            idleColor={colors.textSecondary}
            size={26}
          />
        ) : null}
      </View>

      {page.biography ? <Text style={styles.biography}>{page.biography}</Text> : null}

      {page.links.filter(isWebLink).length > 0 ? (
        <View style={styles.links} testID="showcase-author-links">
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('showcase_author_links')}
          </Text>
          {page.links.filter(isWebLink).map((link) => {
            const platform =
              profileLinkPlatformById(link.platform) ?? profileLinkPlatformForUrl(link.url);
            return (
              <TouchableOpacity
                key={`${link.label}|${link.url}`}
                accessibilityRole="link"
                onPress={() => void Linking.openURL(link.url)}
                style={[
                  styles.link,
                  { borderColor: colors.border, backgroundColor: colors.surface },
                ]}
                testID={`showcase-author-link-${link.label}`}
              >
                {platform ? (
                  <View
                    style={[styles.linkChip, { backgroundColor: platform.color }]}
                    accessibilityElementsHidden
                  >
                    <Text style={styles.linkChipText}>{platform.initials}</Text>
                  </View>
                ) : null}
                <View style={styles.linkTexts}>
                  <Text style={styles.linkLabel} numberOfLines={1}>
                    {link.label}
                  </Text>
                  <Text style={styles.linkHost} numberOfLines={1}>
                    {platform ? platform.label : hostOf(link.url)}
                  </Text>
                </View>
                <Ionicons name="open-outline" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('showcase_author_stories')}
      </Text>
      {page.stories.length === 0 ? (
        <Text style={{ color: colors.textSecondary }}>{t('showcase_author_stories_empty')}</Text>
      ) : null}
      {page.stories.map((story) => (
        <ShowcaseStoryRow
          key={story.storyId}
          story={story}
          showOwner={false}
          coverUrl={story.hasCover && source ? showcaseCoverUrl(source, story.storyId) : null}
          onPress={() =>
            navigation.navigate('ShowcaseStory', { serverId, guestOrigin, storyId: story.storyId })
          }
        />
      ))}

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('news_author_posts_title')}
      </Text>
      {postsGated ? (
        <Text style={{ color: colors.textSecondary }}>{t('news_login_required')}</Text>
      ) : authorPosts.failed ? (
        <Text style={{ color: colors.textSecondary }}>{t('news_list_failed')}</Text>
      ) : authorPosts.items.length === 0 && !authorPosts.loading ? (
        <Text style={{ color: colors.textSecondary }}>{t('news_author_posts_empty')}</Text>
      ) : null}
      {authorPosts.items.map((item) => {
        const post = postReactions[item.id] ? { ...item, reactions: postReactions[item.id] } : item;
        const referencedStoryId = post.referencedStory?.storyId;
        return (
          <AuthorNewsPostRow
            key={post.id}
            source={source!}
            post={post}
            canReact={canReactPosts}
            onPress={() =>
              navigation.navigate('ShowcasePostDetail', {
                serverId,
                guestOrigin,
                kind: 'user',
                postId: post.id,
              })
            }
            onReact={(reaction) => {
              void showcaseApiService
                .reactToPost(source!, post.id, reaction)
                .then((fresh) => setPostReactions((current) => ({ ...current, [post.id]: fresh })))
                .catch(() => undefined);
            }}
            onStoryPress={
              referencedStoryId
                ? () =>
                    navigation.navigate('ShowcaseStory', {
                      serverId,
                      guestOrigin,
                      storyId: referencedStoryId,
                    })
                : undefined
            }
          />
        );
      })}
      {authorPosts.hasMore ? (
        <View style={styles.footer}>
          <Button
            variant="secondary"
            onPress={authorPosts.loadMore}
            testID="showcase-author-posts-more"
          >
            {t('showcase_show_more')}
          </Button>
        </View>
      ) : null}
    </ScrollView>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...commonScreenStyleDefs(colors),
    content: { padding: 20, paddingBottom: 60 },
    profile: { flexDirection: 'row', alignItems: 'center', gap: 14 },
    names: { flex: 1, minWidth: 0 },
    name: { fontSize: 24, fontWeight: 'bold', color: colors.text },
    tag: { fontSize: 14, color: colors.textSecondary, marginTop: 2 },
    biography: { fontSize: 15, lineHeight: 22, color: colors.text, marginTop: 16 },
    sectionTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      color: colors.text,
      marginTop: 24,
      marginBottom: 10,
    },
    links: { marginTop: 4 },
    link: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      borderWidth: 1,
      borderRadius: 10,
      padding: 12,
      marginBottom: 8,
    },
    linkTexts: { flex: 1, minWidth: 0 },
    linkChip: {
      width: 26,
      height: 26,
      borderRadius: 7,
      alignItems: 'center',
      justifyContent: 'center',
    },
    linkChipText: { color: '#fff', fontSize: 11, fontWeight: '700' },
    linkLabel: { fontSize: 15, fontWeight: '600', color: colors.text },
    linkHost: { fontSize: 13, color: colors.textSecondary },
    footer: { marginTop: 18, alignItems: 'flex-start' },
  });

/** One of the author's posts: the cover's address is fetched here, in the screen layer. */
function AuthorNewsPostRow({
  source,
  post,
  canReact,
  onPress,
  onReact,
  onStoryPress,
}: {
  source: ShowcaseSource;
  post: NewsPostSummary;
  canReact: boolean;
  onPress: () => void;
  onReact: (reaction: PostReaction) => void;
  onStoryPress?: () => void;
}) {
  const coverUrl = useNewsPostCoverUrl(source, post);
  const originKey = favoriteOriginKey(timelineSourceUrl(source));
  const posts = useTimelineFavoritesStore((state) => state.byOrigin[originKey]?.posts);
  const postFavorite = posts?.some((entry) => entry.postId === post.id) ?? false;
  return (
    <NewsPostRow
      post={post}
      coverUrl={coverUrl}
      canReact={canReact}
      onPress={onPress}
      onReact={onReact}
      onStoryPress={post.referencedStory?.linkable ? onStoryPress : undefined}
      postFavorite={postFavorite}
      onPostFavoritePress={() =>
        setPostFavorite(source, { postId: post.id, title: post.title }, !postFavorite)
      }
    />
  );
}

export default ShowcaseAuthorScreen;
