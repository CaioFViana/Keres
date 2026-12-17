import type { NewsPostSummary, PostReaction } from '@keres/shared';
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
  onPress: () => void;
  onReact?: (reaction: PostReaction) => void;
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
  onPress,
  onReact,
}) => {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [coverFailed, setCoverFailed] = useState(false);
  const date = usePostDate(post.publishedAt);
  const showCover = !!coverUrl && !coverFailed;

  return (
    <Pressable
      testID={`news-post-${post.id}`}
      accessibilityRole="button"
      accessibilityLabel={post.title}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.byline}>
        {post.kind === 'official' ? (
          <Text style={[styles.badge, { color: colors.primary, borderColor: colors.primary }]}>
            {t('news_admin_badge')}
          </Text>
        ) : null}
        <Text style={[styles.bylineText, { color: colors.textSecondary }]} numberOfLines={1}>
          {`${post.author.username}#${post.author.tag} · ${date}${serverName ? ` · ${serverName}` : ''}`}
        </Text>
        {post.isEdited ? (
          <Text style={[styles.bylineText, { color: colors.textSecondary }]}>
            {t('news_edited')}
          </Text>
        ) : null}
        {post.isNsfw ? (
          <Text style={[styles.badge, { color: colors.error, borderColor: colors.error }]}>
            {t('showcase_adults_only')}
          </Text>
        ) : null}
      </View>
      <Text style={[styles.title, { color: colors.text }]} numberOfLines={3}>
        {post.title}
      </Text>
      <Text style={[styles.excerpt, { color: colors.textSecondary }]} numberOfLines={3}>
        {post.excerpt}
      </Text>
      {showCover ? (
        <Image
          source={{ uri: coverUrl }}
          style={[styles.cover, { backgroundColor: colors.surface }]}
          resizeMode="cover"
          onError={() => setCoverFailed(true)}
          testID={`news-cover-${post.id}`}
        />
      ) : null}
      {post.referencedStory ? (
        <Text style={[styles.detail, { color: colors.textSecondary }]} numberOfLines={1}>
          {`${t('news_story')}: ${post.referencedStory.title}`}
        </Text>
      ) : null}
      <ReactionBar
        summary={post.reactions}
        canReact={canReact}
        onReact={(reaction) => onReact?.(reaction)}
      />
      <View style={[styles.divider, { backgroundColor: colors.border }]} />
    </Pressable>
  );
};

const styles = StyleSheet.create({
  // The showcase cards carry 10 of padding inside the screens' 20-wide container margin, so
  // their text sits 30 from the edge; articles take the same 10 here instead of sitting flush
  // at the container's, divider included.
  row: {
    paddingTop: 16,
    paddingHorizontal: 10,
    gap: 6,
  },
  divider: { height: StyleSheet.hairlineWidth, marginTop: 10 },
  pressed: { opacity: 0.7 },
  byline: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  bylineText: { fontSize: 13 },
  title: { fontSize: 20, fontWeight: 'bold', lineHeight: 26 },
  excerpt: { fontSize: 14, lineHeight: 20 },
  cover: { width: '100%', height: 150, borderRadius: 8, marginTop: 6 },
  detail: { fontSize: 13 },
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
