import { Ionicons } from '@expo/vector-icons';
import type { NewsPostSummary, PostReaction } from '@keres/shared';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  showcaseApiService,
  showcasePostMediaUrl,
  type ShowcaseSource,
} from '@/src/services/api/ShowcaseApiService';
import { useTheme } from '@/src/theme';
import ReactionBar from './ReactionBar';

interface NewsPostRowProps {
  post: NewsPostSummary;
  source: ShowcaseSource;
  /** Whether this viewer may react (a signed-in account on a registered server). */
  canReact: boolean;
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
 * A post of the public site in a list: its cover, title, excerpt, who wrote it and when, the story
 * it marks, and its reactions. An official post carries the Admin badge beside its admin author.
 */
const NewsPostRow: React.FC<NewsPostRowProps> = ({ post, source, canReact, onPress, onReact }) => {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [coverFailed, setCoverFailed] = useState(false);
  const [nsfwCoverUrl, setNsfwCoverUrl] = useState<string | null>(null);
  const date = usePostDate(post.publishedAt);

  const cover = post.cover;
  useEffect(() => {
    if (!cover || !post.isNsfw || Platform.OS !== 'web') return undefined;
    let alive = true;
    let created: string | null = null;
    void showcaseApiService.fetchPostImageObjectUrl(source, post.id, cover.hash).then((url) => {
      if (!alive) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      created = url;
      setNsfwCoverUrl(url);
    });
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [source, post.id, post.isNsfw, cover]);

  const coverUrl = !cover
    ? null
    : post.isNsfw
      ? nsfwCoverUrl
      : showcasePostMediaUrl(source, post.id, cover.hash);

  return (
    <Pressable
      testID={`news-post-${post.id}`}
      accessibilityRole="button"
      accessibilityLabel={post.title}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { borderColor: colors.border, backgroundColor: colors.surface },
        pressed && styles.pressed,
      ]}
    >
      <View
        style={[styles.cover, { backgroundColor: colors.background, borderColor: colors.border }]}
      >
        {coverUrl && !coverFailed ? (
          <Image
            source={{ uri: coverUrl }}
            style={styles.coverImage}
            resizeMode="cover"
            onError={() => setCoverFailed(true)}
            testID={`news-cover-${post.id}`}
          />
        ) : (
          <Ionicons
            name={post.kind === 'official' ? 'megaphone-outline' : 'create-outline'}
            size={26}
            color={colors.textSecondary}
          />
        )}
      </View>
      <View style={styles.texts}>
        <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>
          {post.title}
        </Text>
        <Text style={[styles.detail, { color: colors.textSecondary }]} numberOfLines={2}>
          {post.excerpt}
        </Text>
        <Text style={[styles.detail, { color: colors.textSecondary }]} numberOfLines={1}>
          {`${post.author.username}#${post.author.tag} · ${date}`}
        </Text>
        {post.kind === 'official' ? (
          <Text style={[styles.badge, { color: colors.primary, borderColor: colors.primary }]}>
            {t('news_admin_badge')}
          </Text>
        ) : null}
        {post.isNsfw ? (
          <Text style={[styles.badge, { color: colors.error, borderColor: colors.error }]}>
            {t('showcase_adults_only')}
          </Text>
        ) : null}
        {post.isEdited ? (
          <Text style={[styles.detail, { color: colors.textSecondary }]}>{t('news_edited')}</Text>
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
      </View>
      <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
    </Pressable>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
  },
  pressed: { opacity: 0.7 },
  cover: {
    width: 64,
    height: 64,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  coverImage: { width: '100%', height: '100%' },
  texts: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 16, fontWeight: '600' },
  detail: { fontSize: 13 },
  badge: {
    alignSelf: 'flex-start',
    fontSize: 11,
    fontWeight: '600',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 6,
    marginTop: 2,
  },
});

export default NewsPostRow;
