import type { NewsPostReactionSummary } from '@keres/shared';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { isWebPlatform } from '@/src/utils/platform/clientFlavor';
import Avatar from '@/src/components/common/display/Avatar/Avatar';
import {
  ScreenError,
  ScreenLoading,
} from '@/src/components/common/feedback/ScreenState/ScreenState';
import ImageZoomViewer from '@/src/components/features/media/MediaPlayer/ImageZoomViewer';
import { FavoriteStar } from '@/src/components/features/showcase/NewsPostRow';
import ReactionBar from '@/src/components/features/showcase/ReactionBar';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import type { ShowcaseStackParamList } from '@/src/navigation/stacks/ShowcaseStack';
import { getServerAccessToken } from '@/src/services/api/apiClient';
import {
  showcaseApiService,
  showcasePostMediaUrl,
  showcaseSourceUrl,
} from '@/src/services/api/ShowcaseApiService';
import { buildPostPublicUrl } from '@/src/utils/format/showcaseUrls';
import { useTheme, type ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { commonScreenStyleDefs } from '@/src/theme/commonStyles';
import {
  useEntityEventSubscriptions,
  type EntityEventSubscription,
} from '@/src/hooks/lists/useEntityRefreshLifecycle';
import { useLoadedResource } from '@/src/hooks/lists/useLoadedResource';
import { NEWS_REACTION_CHANGED } from '@/src/state/events/entityEvents';
import {
  favoriteOriginKey,
  useTimelineFavoritesStore,
} from '@/src/state/ui/timelineFavoritesStore';
import { useShowcaseEnabled } from './useShowcaseEnabled';
import { useShowcaseSource } from './useShowcaseSource';
import {
  reconcileTimelineFavorites,
  setPostFavorite,
  timelineSourceSignedIn,
  timelineSourceUrl,
} from '@/src/services/showcase/timelineFavoritesService';
import { usePostsLoginRequired } from './usePostsLoginRequired';

type Route = RouteProp<ShowcaseStackParamList, 'ShowcasePostDetail'>;

/**
 * One post opened inside the app: the whole body as written (plain text), its images in order, the
 * story it marks, and its reactions. The same screen serves an official News post and a Timeline
 * post - only the collection it asks for differs.
 */
const ShowcasePostScreen = () => {
  const { t, i18n } = useTranslation();
  useBackButtonHandler({ showWebBackButton: true });
  const route = useRoute<Route>();
  const navigation =
    useNavigation<NativeStackNavigationProp<ShowcaseStackParamList, 'ShowcasePostDetail'>>();
  const { colors } = useTheme();
  const { serverId, guestOrigin, kind, postId } = route.params;
  const { source, loading: sourceLoading, missing } = useShowcaseSource({ serverId, guestOrigin });
  const showcaseEnabled = useShowcaseEnabled(source);
  const styles = useThemedStyles(createStyles);

  const load = useMemo(
    () => (source ? () => showcaseApiService.getPostDetail(source, kind, postId) : null),
    [source, kind, postId],
  );
  const { data: post, failed } = useLoadedResource({
    load,
    initial: null,
    label: 'the post',
    quiet: true,
  });

  const canReact = source?.kind === 'server' && !!getServerAccessToken(source.server.id);
  const postsGated = usePostsLoginRequired(source) && !!source && !timelineSourceSignedIn(source);

  // Opening a timeline post reconciles this server's favourites like the feed does.
  const hydrateFavorites = useTimelineFavoritesStore((state) => state.hydrate);
  useEffect(() => {
    void hydrateFavorites();
    if (source) void reconcileTimelineFavorites(source);
  }, [hydrateFavorites, source]);
  const originKey = source ? favoriteOriginKey(timelineSourceUrl(source)) : null;
  const favoritePosts = useTimelineFavoritesStore((state) =>
    originKey ? state.byOrigin[originKey]?.posts : undefined,
  );
  const [reacted, setReacted] = useState<{
    postId: string;
    summary: NewsPostReactionSummary;
  } | null>(null);
  const summary = reacted && reacted.postId === postId ? reacted.summary : post?.reactions;

  const openInBrowser =
    source && showcaseEnabled
      ? () => void Linking.openURL(buildPostPublicUrl(showcaseSourceUrl(source), kind, postId))
      : undefined;
  useScreenHeader({
    target: 'parent',
    // The header carries the post's own title once it is read; until then the generic one.
    title: post ? post.title : t('news_post_title'),
    actions: [
      {
        id: 'open-in-browser',
        icon: 'open-outline',
        label: t('showcase_open_in_browser'),
        onPress: () => openInBrowser?.(),
        visible: !!openInBrowser,
      },
    ],
  });

  // Somebody else's reaction on this post patches its counts in place; this viewer's own `mine`
  // (kept in `reacted` from the answer to their tap) survives the patch.
  const sourceServerId = source?.kind === 'server' ? source.server.id : null;
  const subscriptions = useMemo<EntityEventSubscription[]>(
    () => [
      {
        event: NEWS_REACTION_CHANGED,
        listener: (
          changedServerId: string,
          changedPostId: string,
          changedSummary: NewsPostReactionSummary,
        ) => {
          if (changedServerId !== sourceServerId || changedPostId !== postId || !summary) return;
          setReacted({
            postId,
            summary: { ...changedSummary, mine: changedSummary.mine ?? summary.mine },
          });
        },
      },
    ],
    [postId, sourceServerId, summary],
  );
  useEntityEventSubscriptions(subscriptions);

  // The marked story, when this viewer may open it, goes to its showcase page on its own server.
  const openReferencedStory = useCallback(() => {
    if (!post?.referencedStory?.linkable) return;
    navigation.getParent()?.navigate('ShowcaseDrawer', {
      screen: 'ShowcaseStory',
      params: { serverId, guestOrigin, storyId: post.referencedStory.storyId },
      initial: false,
    });
  }, [guestOrigin, navigation, post?.referencedStory, serverId]);

  if (missing) {
    return <ScreenError message={t('server_not_found')} onGoBack={() => navigation.goBack()} />;
  }
  if (sourceLoading || !source || (!post && !failed)) {
    return <ScreenLoading message={t('loading')} />;
  }
  if (postsGated) {
    // The server requires a sign-in for its posts: say so instead of the not-found the 401
    // behind it would otherwise be dressed as.
    return <ScreenError message={t('news_login_required')} onGoBack={() => navigation.goBack()} />;
  }
  if (failed || !post || !summary) {
    return <ScreenError message={t('news_post_not_found')} onGoBack={() => navigation.goBack()} />;
  }

  const date = new Date(post.publishedAt);
  const dateText = Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString(i18n.language.startsWith('pt') ? 'pt-BR' : 'en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      testID="showcase-post"
    >
      <Text style={styles.title} accessibilityRole="header">
        {post.title}
      </Text>
      <View style={styles.meta}>
        {post.kind === 'official' ? (
          <Text style={styles.adminBadge}>{t('news_admin_badge')}</Text>
        ) : null}
        <Avatar
          color={post.author.avatarColor}
          icon={post.author.avatarIcon}
          seed={post.author.username}
          size={28}
        />
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={post.author.username}
          testID={`news-author-${post.id}`}
          onPress={() =>
            navigation.getParent()?.navigate('ShowcaseDrawer', {
              screen: 'ShowcaseAuthor',
              params: {
                ...(source.kind === 'server'
                  ? { serverId: source.server.id }
                  : { guestOrigin: source.origin }),
                username: post.author.username,
              },
              initial: false,
            })
          }
          hitSlop={4}
        >
          <Text style={[styles.authorName, { color: colors.text }]} numberOfLines={1}>
            {post.author.username}
          </Text>
        </Pressable>
        <Text style={[styles.metaText, { color: colors.textSecondary }]} numberOfLines={1}>
          {`#${post.author.tag}`}
        </Text>
        <View style={styles.metaRight}>
          {post.kind === 'user' ? (
            <FavoriteStar
              favorited={favoritePosts?.some((entry) => entry.postId === post.id) ?? false}
              label={t(
                favoritePosts?.some((entry) => entry.postId === post.id)
                  ? 'news_unfavorite_post'
                  : 'news_favorite_post',
                { title: post.title },
              )}
              onPress={() =>
                setPostFavorite(
                  source,
                  { postId: post.id, title: post.title },
                  !(favoritePosts?.some((entry) => entry.postId === post.id) ?? false),
                )
              }
              testID={`news-favorite-post-${post.id}`}
              activeColor={colors.primary}
              idleColor={colors.textSecondary}
            />
          ) : null}
          {post.favoritesCount !== undefined ? (
            <Text
              style={[styles.metaText, styles.favoritesCount, { color: colors.primary }]}
              accessibilityLabel={t('news_favorites_count', { count: post.favoritesCount })}
            >
              {`★ ${post.favoritesCount}`}
            </Text>
          ) : null}
          {post.isNsfw ? <Text style={styles.adultBadge}>{t('showcase_adults_only')}</Text> : null}
          {post.isEdited ? (
            <Text style={[styles.metaText, { color: colors.textSecondary }]}>
              {t('news_edited')}
            </Text>
          ) : null}
          <Text style={[styles.metaText, { color: colors.textSecondary }]}>{dateText}</Text>
        </View>
      </View>

      {post.referencedStory ? (
        <View style={styles.referenceRow}>
          {post.referencedStory.linkable ? (
            <Pressable
              onPress={openReferencedStory}
              accessibilityRole="button"
              accessibilityLabel={`${t('news_story')}: ${post.referencedStory.title}`}
              style={styles.referenceText}
            >
              <Text style={[styles.reference, { color: colors.primary }]}>
                {`${t('news_story')}: ${post.referencedStory.title}`}
              </Text>
            </Pressable>
          ) : (
            <Text style={[styles.reference, styles.referenceText, { color: colors.textSecondary }]}>
              {`${t('news_story')}: ${post.referencedStory.title}`}
            </Text>
          )}
        </View>
      ) : null}

      <Text style={styles.body}>{post.body}</Text>

      {post.attachments.map((attachment) => (
        <PostDetailImage
          key={attachment.hash}
          postId={post.id}
          hash={attachment.hash}
          isNsfw={post.isNsfw}
          source={source}
          caption={attachment.caption}
        />
      ))}

      <ReactionBar
        summary={summary}
        canReact={canReact}
        onReact={(reaction) => {
          void showcaseApiService
            .reactToPost(source, post.id, reaction)
            .then((fresh) => setReacted({ postId: post.id, summary: fresh }))
            .catch(() => undefined);
        }}
      />
    </ScrollView>
  );
};

/** One image of the opened post. Adults-only images load through the session on the web only;
 * so do a login-gated server's, whose every image needs the session. */
function PostDetailImage({
  postId,
  hash,
  isNsfw,
  source,
  caption,
}: {
  postId: string;
  hash: string;
  isNsfw: boolean;
  source: NonNullable<ReturnType<typeof useShowcaseSource>['source']>;
  caption: string | null;
}) {
  const styles = useThemedStyles(createStyles);
  const { t } = useTranslation();
  const loginRequired = usePostsLoginRequired(source);
  const needsSession = isNsfw || loginRequired;
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [zoomVisible, setZoomVisible] = useState(false);

  useEffect(() => {
    if (!needsSession || !isWebPlatform()) return undefined;
    let alive = true;
    let created: string | null = null;
    void showcaseApiService.fetchPostImageObjectUrl(source, postId, hash).then((url) => {
      if (!alive) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      created = url;
      setObjectUrl(url);
    });
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [source, postId, hash, needsSession]);

  const uri = needsSession ? objectUrl : showcasePostMediaUrl(source, postId, hash);
  if (!uri) return null;
  return (
    <View style={styles.attachment}>
      <Pressable
        onPress={() => setZoomVisible(true)}
        accessibilityRole="button"
        accessibilityLabel={t('news_view_image')}
      >
        <Image
          source={{ uri }}
          style={styles.attachmentImage}
          resizeMode="cover"
          accessibilityLabel={caption ?? undefined}
        />
      </Pressable>
      {caption ? <Text style={styles.caption}>{caption}</Text> : null}
      <ImageZoomViewer visible={zoomVisible} uri={uri} onClose={() => setZoomVisible(false)} />
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...commonScreenStyleDefs(colors),
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 20, paddingBottom: 60 },
    title: { fontSize: 26, fontWeight: 'bold', color: colors.text, marginBottom: 12 },
    meta: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 14,
    },
    metaText: { fontSize: 13, color: colors.textSecondary },
    favoritesCount: { fontWeight: '700' },
    authorName: { fontSize: 14, fontWeight: '600' },
    metaRight: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
      marginLeft: 'auto',
    },
    adminBadge: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.primary,
      borderWidth: 1,
      borderColor: colors.primary,
      borderRadius: 8,
      paddingHorizontal: 6,
      paddingVertical: 1,
    },
    adultBadge: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.error,
      borderWidth: 1,
      borderColor: colors.error,
      borderRadius: 8,
      paddingHorizontal: 6,
      paddingVertical: 1,
    },
    reference: { fontSize: 14, marginBottom: 10 },
    referenceRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 4 },
    referenceText: { flexShrink: 1 },
    body: { fontSize: 16, lineHeight: 24, color: colors.text, marginBottom: 18 },
    attachment: { marginBottom: 16 },
    attachmentImage: { width: '100%', height: 260, borderRadius: 10 },
    caption: { fontSize: 13, color: colors.textSecondary, marginTop: 6 },
  });

export default ShowcasePostScreen;
