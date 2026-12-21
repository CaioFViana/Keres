import type { PostReaction } from '@keres/shared';
import NewsPostRow from '@/src/components/features/showcase/NewsPostRow';
import {
  favoriteOriginKey,
  useTimelineFavoritesStore,
} from '@/src/state/ui/timelineFavoritesStore';
import {
  setAuthorFavorite,
  setPostFavorite,
  setStoryFavorite,
  timelineSourceUrl,
} from './timelineFavorites';
import type { AggregatedNewsItem } from './useAggregatedNews';
import { useNewsPostCoverUrl } from './useNewsPostCoverUrl';

/**
 * One feed row: the cover's address is fetched here, in the screen layer, never in the row.
 * On the Timeline it also reads this origin's favourites and offers their stars - the author's,
 * the marked story's, and this post's own.
 */
export function NewsFeedRow({
  item,
  serverName,
  post,
  canReact,
  favoritesEnabled,
  onPress,
  onReact,
  onZoomImage,
  onOpenStory,
}: {
  item: AggregatedNewsItem;
  serverName: string;
  post: AggregatedNewsItem['post'];
  canReact: boolean;
  /** The Timeline tab: offer the favourite stars. The News tab never does. */
  favoritesEnabled: boolean;
  onPress: () => void;
  onReact: (reaction: PostReaction) => void;
  onZoomImage: (uri: string) => void;
  onOpenStory: (item: AggregatedNewsItem) => void;
}) {
  const coverUrl = useNewsPostCoverUrl(item.source, item.post);
  const originKey = favoriteOriginKey(timelineSourceUrl(item.source));
  const authors = useTimelineFavoritesStore((state) => state.byOrigin[originKey]?.authors);
  const stories = useTimelineFavoritesStore((state) => state.byOrigin[originKey]?.stories);
  const posts = useTimelineFavoritesStore((state) => state.byOrigin[originKey]?.posts);
  const authorFavorite = favoritesEnabled
    ? (authors?.some(
        (author) => author.username.toLowerCase() === item.post.author.username.toLowerCase(),
      ) ?? false)
    : undefined;
  const story = item.post.referencedStory;
  const storyFavorite =
    favoritesEnabled && story
      ? (stories?.some((entry) => entry.storyId === story.storyId) ?? false)
      : undefined;
  const postFavorite = favoritesEnabled
    ? (posts?.some((entry) => entry.postId === item.post.id) ?? false)
    : undefined;
  return (
    <NewsPostRow
      post={post}
      serverName={serverName}
      coverUrl={coverUrl}
      canReact={canReact}
      onPress={onPress}
      onReact={onReact}
      onCoverPress={coverUrl ? () => onZoomImage(coverUrl) : undefined}
      onStoryPress={item.post.referencedStory?.linkable ? () => onOpenStory(item) : undefined}
      authorFavorite={authorFavorite}
      onAuthorFavoritePress={
        favoritesEnabled
          ? () =>
              setAuthorFavorite(
                item.source,
                { username: item.post.author.username, tag: item.post.author.tag },
                authorFavorite !== true,
              )
          : undefined
      }
      storyFavorite={storyFavorite}
      onStoryFavoritePress={
        favoritesEnabled && story
          ? () =>
              setStoryFavorite(
                item.source,
                { storyId: story.storyId, title: story.title },
                storyFavorite !== true,
              )
          : undefined
      }
      postFavorite={postFavorite}
      onPostFavoritePress={
        favoritesEnabled
          ? () =>
              setPostFavorite(
                item.source,
                { postId: item.post.id, title: item.post.title },
                postFavorite !== true,
              )
          : undefined
      }
    />
  );
}
