import type { PostReaction } from '@keres/shared';
import NewsPostRow from '@/src/components/features/showcase/NewsPostRow';
import {
  favoriteOriginKey,
  useTimelineFavoritesStore,
} from '@/src/state/ui/timelineFavoritesStore';
import {
  setPostFavorite,
  timelineSourceUrl,
} from '@/src/services/showcase/timelineFavoritesService';
import type { AggregatedNewsItem } from './useAggregatedNews';
import { useNewsPostCoverUrl } from './useNewsPostCoverUrl';

/**
 * One feed row: the cover's address is fetched here, in the screen layer, never in the row.
 * On the Timeline it also reads this origin's favourites and offers this post's own star -
 * the author is favourited from their own page, the marked story from its page.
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
  onOpenAuthor,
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
  onOpenAuthor: (item: AggregatedNewsItem) => void;
}) {
  const coverUrl = useNewsPostCoverUrl(item.source, item.post);
  const originKey = favoriteOriginKey(timelineSourceUrl(item.source));
  const posts = useTimelineFavoritesStore((state) => state.byOrigin[originKey]?.posts);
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
      onAuthorPress={() => onOpenAuthor(item)}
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
