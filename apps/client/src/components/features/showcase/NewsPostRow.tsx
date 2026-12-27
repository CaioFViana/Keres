import type { NewsPostSummary, PostReaction } from '@keres/shared';
import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/src/theme';
import ReactionBar from './ReactionBar';

interface NewsPostRowProps {
  post: NewsPostSummary;
  /** The cover's address, resolved by the screen (`useNewsPostCoverUrl`); null draws no banner. */
  coverUrl: string | null;
  /** Whether this viewer may react (a signed-in account on a registered server). */
  canReact: boolean;
  /** The server this post came from, in the byline, when the feed mixes servers. */
  serverName?: string;
  /**
   * Called when the cover itself is tapped, to view it in full screen. Absent: the cover is
   * part of the row's own press and opens the post like the rest of the row does.
   */
  onCoverPress?: () => void;
  /**
   * Called when the marked story is tapped, to open it in the showcase. Only ever called when the
   * story is linkable for this viewer (publicly published); otherwise the mark stays plain text.
   */
  onStoryPress?: () => void;
  /**
   * Called when the author's name is tapped, to open their page like the marked story's. Only
   * ever offered where that page is reachable (the feed); the author's own page passes none.
   */
  onAuthorPress?: () => void;
  /**
   * This post's own favourite star, at the right of the byline. Absent: no star is drawn -
   * official News posts and surfaces outside the Timeline offer none. Each thing is favourited
   * from its own page - the author from theirs, the marked story from its page - so a row
   * carries only the post it shows.
   */
  postFavorite?: boolean;
  /**
   * Resolves true only when the server holds the new state now. A guest's device favourite and
   * a write the server never answered resolve false: the star (drawn from the device set) still
   * fills, but the favourites total - server favourites only - must not move for either.
   */
  onPostFavoritePress?: () => void | Promise<boolean>;
  onPress: () => void;
  onReact?: (reaction: PostReaction) => void;
}

/** One favourite star: filled in the primary colour when its target is favourited, an outline otherwise. */
export function FavoriteStar({
  favorited,
  label,
  onPress,
  testID,
  activeColor,
  idleColor,
  size = 18,
}: {
  favorited: boolean;
  label: string;
  onPress: () => void;
  testID: string;
  activeColor: string;
  idleColor: string;
  /** Profile stars stand alone beside a name, so their pages ask for a larger one. */
  size?: number;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: favorited }}
      testID={testID}
      hitSlop={8}
      style={styles.favoriteStar}
    >
      <Ionicons
        name={favorited ? 'star' : 'star-outline'}
        size={size}
        color={favorited ? activeColor : idleColor}
      />
    </Pressable>
  );
}

/** The YYYY-MM-DD of an ISO instant, in the reader's own locale form. */
function usePostDate(isoDate: string): string {
  const { i18n } = useTranslation();
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(i18n.language.startsWith('pt') ? 'pt-BR' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * A post as an article in a feed, not a catalogue entry: the byline first (who wrote it and
 * when, with the Admin badge on an official post), then the title, the excerpt, the cover as a
 * wide banner when there is one, and the reactions. Articles are separated by a rule - no card,
 * no thumbnail, no chevron - so a server's News reads as something to read, where the showcase
 * lists stories as works to pick up.
 */
const NewsPostRow: React.FC<NewsPostRowProps> = ({
  post,
  coverUrl,
  canReact,
  serverName,
  onCoverPress,
  onStoryPress,
  onAuthorPress,
  postFavorite,
  onPostFavoritePress,
  onPress,
  onReact,
}) => {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [coverFailed, setCoverFailed] = useState(false);
  // The total shown follows the server-confirmed star only: a press moves it by one when the
  // write landed (see onPostFavoritePress), and a fresh payload replaces it when it arrives.
  // The device favourite alone never moves it - a guest's star is gathered on this device and
  // counted nowhere, and an unanswered write counted nothing either.
  const [shownCount, setShownCount] = useState(post.favoritesCount);
  const [baseCount, setBaseCount] = useState(post.favoritesCount);
  if (post.favoritesCount !== baseCount) {
    setBaseCount(post.favoritesCount);
    setShownCount(post.favoritesCount);
  }
  const pressFavorite = async () => {
    if (!onPostFavoritePress) return;
    const was = postFavorite === true;
    if ((await onPostFavoritePress()) === true) {
      setShownCount((current) =>
        current === undefined ? current : Math.max(0, current + (was ? -1 : 1)),
      );
    }
  };
  const date = usePostDate(post.publishedAt);
  const showCover = !!coverUrl && !coverFailed;
  const coverImage = showCover ? (
    <Image
      source={{ uri: coverUrl }}
      style={[styles.cover, { backgroundColor: colors.surface }]}
      resizeMode="cover"
      onError={() => setCoverFailed(true)}
      testID={`news-cover-${post.id}`}
    />
  ) : null;

  return (
    <Pressable
      testID={`news-post-${post.id}`}
      accessibilityRole="button"
      accessibilityLabel={post.title}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { borderBottomColor: colors.border },
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.byline}>
        <View style={styles.bylineLeft}>
          {post.kind === 'official' ? (
            <Text style={[styles.badge, { color: colors.primary, borderColor: colors.primary }]}>
              {t('news_admin_badge')}
            </Text>
          ) : null}
          {onAuthorPress ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={post.author.username}
              testID={`news-author-${post.id}`}
              onPress={onAuthorPress}
              hitSlop={4}
            >
              <Text style={[styles.authorName, { color: colors.text }]} numberOfLines={1}>
                {post.author.username}
              </Text>
            </Pressable>
          ) : (
            <Text style={[styles.authorName, { color: colors.text }]} numberOfLines={1}>
              {post.author.username}
            </Text>
          )}
          <Text style={[styles.bylineText, { color: colors.textSecondary }]} numberOfLines={1}>
            {`#${post.author.tag}`}
          </Text>
          {serverName ? (
            <Text style={[styles.bylineText, { color: colors.textSecondary }]} numberOfLines={1}>
              {serverName}
            </Text>
          ) : null}
        </View>
        <View style={styles.bylineRight}>
          {post.isNsfw ? (
            <Text style={[styles.badge, { color: colors.error, borderColor: colors.error }]}>
              {t('showcase_adults_only')}
            </Text>
          ) : null}
          {post.isEdited ? (
            <Text style={[styles.bylineText, { color: colors.textSecondary }]}>
              {t('news_edited')}
            </Text>
          ) : null}
          <Text style={[styles.bylineText, { color: colors.textSecondary }]}>{date}</Text>
          {/* After the date, so the star sits in the same place on every row - badges before it change, it does not. */}
          {onPostFavoritePress ? (
            <FavoriteStar
              favorited={postFavorite === true}
              label={t(postFavorite ? 'news_unfavorite_post' : 'news_favorite_post', {
                title: post.title,
              })}
              onPress={() => void pressFavorite()}
              testID={`news-favorite-post-${post.id}`}
              activeColor={colors.primary}
              idleColor={colors.textSecondary}
            />
          ) : null}
          {shownCount !== undefined ? (
            <Text
              style={[styles.bylineText, styles.favoritesCount, { color: colors.primary }]}
              accessibilityLabel={t('news_favorites_count', { count: shownCount })}
            >
              {`★ ${shownCount}`}
            </Text>
          ) : null}
        </View>
      </View>
      <Text style={[styles.title, { color: colors.text }]} numberOfLines={3}>
        {post.title}
      </Text>
      <Text style={[styles.excerpt, { color: colors.textSecondary }]} numberOfLines={3}>
        {post.excerpt}
      </Text>
      {coverImage && onCoverPress ? (
        <Pressable
          onPress={onCoverPress}
          accessibilityRole="button"
          accessibilityLabel={t('news_view_image')}
          testID={`news-cover-press-${post.id}`}
        >
          {coverImage}
        </Pressable>
      ) : (
        coverImage
      )}
      {post.referencedStory ? (
        <View style={styles.storyRow}>
          {post.referencedStory.linkable && onStoryPress ? (
            <Pressable
              onPress={onStoryPress}
              accessibilityRole="button"
              accessibilityLabel={`${t('news_story')}: ${post.referencedStory.title}`}
              testID={`news-story-press-${post.id}`}
              style={styles.storyText}
            >
              <Text style={[styles.detail, { color: colors.primary }]} numberOfLines={1}>
                {`${t('news_story')}: ${post.referencedStory.title}`}
              </Text>
            </Pressable>
          ) : (
            <Text
              style={[styles.detail, styles.storyText, { color: colors.textSecondary }]}
              numberOfLines={1}
            >
              {`${t('news_story')}: ${post.referencedStory.title}`}
            </Text>
          )}
        </View>
      ) : null}
      <ReactionBar
        summary={post.reactions}
        canReact={canReact}
        onReact={(reaction) => onReact?.(reaction)}
      />
    </Pressable>
  );
};

const styles = StyleSheet.create({
  row: {
    paddingVertical: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  pressed: { opacity: 0.7 },
  byline: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  bylineLeft: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  bylineRight: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginLeft: 'auto',
  },
  bylineText: { fontSize: 13 },
  authorName: { fontSize: 14, fontWeight: '600' },
  title: { fontSize: 20, fontWeight: 'bold', lineHeight: 26 },
  excerpt: { fontSize: 14, lineHeight: 20 },
  cover: { width: '100%', height: 150, borderRadius: 8, marginTop: 6 },
  detail: { fontSize: 13 },
  storyRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  storyText: { flexShrink: 1 },
  favoriteStar: { padding: 2 },
  favoritesCount: { fontWeight: '700' },
  badge: {
    fontSize: 11,
    fontWeight: '600',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
});

export default NewsPostRow;
