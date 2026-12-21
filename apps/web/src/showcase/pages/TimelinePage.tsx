import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  ShowcaseAuthorCard,
  ShowcaseStoryCard,
  TimelineFavoriteAuthor,
  TimelineFavoritePost,
  TimelineFavoriteStory,
} from '@keres/shared';
import {
  fetchAuthors,
  fetchStories,
  fetchTimeline,
  type TimelineFilter,
} from '@/showcase/api/showcaseApi';
import { useShowcaseAuth } from '@/showcase/auth/ShowcaseAuthProvider';
import { PostCard } from '@/showcase/components/PostCard';
import { ThreadMark } from '@/showcase/components/ThreadMark';
import { ThreadPage } from '@/showcase/components/thread/ThreadPage';
import { usePostList } from '@/showcase/hooks/usePostList';
import { useTimelineFavorites } from '@/showcase/hooks/useTimelineFavorites';
import { NO_FILTERS } from '@/showcase/storyFilters';

/** How many suggestions a picker offers while searching. */
const SUGGESTION_LIMIT = 8;

/** One picked author shown as a removable chip. */
function PickChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="filter-chip">
      {label}
      <button type="button" className="filter-chip-remove" aria-label={label} onClick={onRemove}>
        ×
      </button>
    </span>
  );
}

/**
 * The global Timeline: every author's published user posts on this server, newest first, narrowed
 * by the reader - to the authors and marked stories they pick, and (signed in) to their favourites
 * on this server. Anonymous visitors pick authors and stories too; favouriting itself is an
 * account's, so its stars and switch appear only once signed in.
 */
export function TimelinePage() {
  const { t } = useTranslation('showcase');
  const { seesNsfw } = useShowcaseAuth();
  const favorites = useTimelineFavorites();

  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [pickedAuthors, setPickedAuthors] = useState<TimelineFavoriteAuthor[]>([]);
  const [pickedStories, setPickedStories] = useState<TimelineFavoriteStory[]>([]);
  const [pickedPosts, setPickedPosts] = useState<TimelineFavoritePost[]>([]);
  const [authorQuery, setAuthorQuery] = useState('');
  const [storyQuery, setStoryQuery] = useState('');
  const [authorSuggestions, setAuthorSuggestions] = useState<ShowcaseAuthorCard[]>([]);
  const [storySuggestions, setStorySuggestions] = useState<ShowcaseStoryCard[]>([]);

  useEffect(() => {
    const query = authorQuery.trim();
    if (!query) {
      setAuthorSuggestions([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      fetchAuthors(query, SUGGESTION_LIMIT)
        .then((result) => {
          if (alive) setAuthorSuggestions(result.authors);
        })
        .catch(() => {
          if (alive) setAuthorSuggestions([]);
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [authorQuery]);

  useEffect(() => {
    const query = storyQuery.trim();
    if (!query) {
      setStorySuggestions([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      fetchStories(null, { ...NO_FILTERS, q: query }, SUGGESTION_LIMIT)
        .then((result) => {
          if (alive) setStorySuggestions(result.stories ?? []);
        })
        .catch(() => {
          if (alive) setStorySuggestions([]);
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [storyQuery]);

  const filter: TimelineFilter = useMemo(
    () => ({
      authors: pickedAuthors.map((author) => author.username),
      stories: pickedStories.map((story) => story.storyId),
      posts: pickedPosts.map((post) => post.postId),
      favoritesOnly: onlyFavorites && favorites.available,
    }),
    [pickedAuthors, pickedStories, pickedPosts, onlyFavorites, favorites.available],
  );
  const filterActive =
    onlyFavorites || pickedAuthors.length > 0 || pickedStories.length > 0 || pickedPosts.length > 0;
  const filterSignature = JSON.stringify(filter);

  const { posts, error, hasMore, showMore, react } = usePostList(
    `timeline|${filterSignature}`,
    (offset, limit) => fetchTimeline(offset, limit, filter),
  );

  const pickAuthor = (author: TimelineFavoriteAuthor) =>
    setPickedAuthors((current) =>
      current.some((entry) => entry.username.toLowerCase() === author.username.toLowerCase())
        ? current
        : [...current, author],
    );
  const pickStory = (story: TimelineFavoriteStory) =>
    setPickedStories((current) =>
      current.some((entry) => entry.storyId === story.storyId) ? current : [...current, story],
    );
  const pickPost = (post: TimelineFavoritePost) =>
    setPickedPosts((current) =>
      current.some((entry) => entry.postId === post.postId) ? current : [...current, post],
    );

  return (
    <ThreadPage>
      <ThreadMark />
      <section className="hero thread-col">
        <div className="hero-inner">
          <p className="hero-eyebrow">{t('timeline.eyebrow')}</p>
          <h1 className="hero-title" data-thread-knot>
            {t('timeline.title')}
          </h1>
          <p className="hero-text">{t('timeline.intro')}</p>
        </div>
      </section>

      <section className="stories thread-col">
        <div className="timeline-filters">
          {favorites.available && (
            <label className="timeline-favorites-toggle">
              <input
                type="checkbox"
                checked={onlyFavorites}
                onChange={(event) => setOnlyFavorites(event.target.checked)}
                data-testid="timeline-favorites-only"
              />
              {t('timeline.favoritesOnly')}
            </label>
          )}

          <div className="timeline-picker">
            <label className="timeline-picker-label" htmlFor="timeline-author-search">
              {t('timeline.filterAuthors')}
            </label>
            <input
              id="timeline-author-search"
              type="search"
              value={authorQuery}
              placeholder={t('timeline.searchAuthor')}
              onChange={(event) => setAuthorQuery(event.target.value)}
            />
            {authorQuery.trim() && authorSuggestions.length > 0 && (
              <div className="timeline-suggestions">
                {authorSuggestions.map((author) => (
                  <button
                    key={author.owner.username}
                    type="button"
                    className="timeline-suggestion"
                    onClick={() =>
                      pickAuthor({ username: author.owner.username, tag: author.owner.tag })
                    }
                  >
                    @{author.owner.username}#{author.owner.tag}
                  </button>
                ))}
              </div>
            )}
            {favorites.available &&
              favorites.favorites &&
              favorites.favorites.authors.length > 0 && (
                <div className="timeline-quick-picks">
                  {favorites.favorites.authors.map((author) => (
                    <button
                      key={author.username}
                      type="button"
                      className="filter-chip"
                      onClick={() => pickAuthor(author)}
                    >
                      ★ @{author.username}#{author.tag}
                    </button>
                  ))}
                </div>
              )}
            {pickedAuthors.length > 0 && (
              <div className="filter-chips">
                {pickedAuthors.map((author) => (
                  <PickChip
                    key={author.username}
                    label={`@${author.username}#${author.tag}`}
                    onRemove={() =>
                      setPickedAuthors((current) =>
                        current.filter((entry) => entry.username !== author.username),
                      )
                    }
                  />
                ))}
              </div>
            )}
          </div>

          <div className="timeline-picker">
            <label className="timeline-picker-label" htmlFor="timeline-story-search">
              {t('timeline.filterStories')}
            </label>
            <input
              id="timeline-story-search"
              type="search"
              value={storyQuery}
              placeholder={t('timeline.searchStory')}
              onChange={(event) => setStoryQuery(event.target.value)}
            />
            {storyQuery.trim() && storySuggestions.length > 0 && (
              <div className="timeline-suggestions">
                {storySuggestions.map((story) => (
                  <button
                    key={story.storyId}
                    type="button"
                    className="timeline-suggestion"
                    onClick={() =>
                      pickStory({ storyId: story.storyId, title: story.snapshot.title })
                    }
                  >
                    {story.snapshot.title}
                  </button>
                ))}
              </div>
            )}
            {favorites.available &&
              favorites.favorites &&
              favorites.favorites.stories.length > 0 && (
                <div className="timeline-quick-picks">
                  {favorites.favorites.stories.map((story) => (
                    <button
                      key={story.storyId}
                      type="button"
                      className="filter-chip"
                      onClick={() => pickStory(story)}
                    >
                      ★ {story.title ?? story.storyId}
                    </button>
                  ))}
                </div>
              )}
            {pickedStories.length > 0 && (
              <div className="filter-chips">
                {pickedStories.map((story) => (
                  <PickChip
                    key={story.storyId}
                    label={story.title ?? story.storyId}
                    onRemove={() =>
                      setPickedStories((current) =>
                        current.filter((entry) => entry.storyId !== story.storyId),
                      )
                    }
                  />
                ))}
              </div>
            )}
          </div>

          {favorites.available && favorites.favorites && favorites.favorites.posts.length > 0 && (
            <div className="timeline-picker">
              <span className="timeline-picker-label">{t('timeline.filterPosts')}</span>
              <div className="timeline-quick-picks">
                {favorites.favorites.posts.map((post) => (
                  <button
                    key={post.postId}
                    type="button"
                    className="filter-chip"
                    onClick={() => pickPost(post)}
                  >
                    ★ {post.title ?? post.postId}
                  </button>
                ))}
              </div>
              {pickedPosts.length > 0 && (
                <div className="filter-chips">
                  {pickedPosts.map((post) => (
                    <PickChip
                      key={post.postId}
                      label={post.title ?? post.postId}
                      onRemove={() =>
                        setPickedPosts((current) =>
                          current.filter((entry) => entry.postId !== post.postId),
                        )
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {filterActive && (
            <button
              type="button"
              className="button-secondary"
              data-testid="timeline-clear-filters"
              onClick={() => {
                setOnlyFavorites(false);
                setPickedAuthors([]);
                setPickedStories([]);
                setPickedPosts([]);
              }}
            >
              {t('timeline.clearFilters')}
            </button>
          )}
        </div>

        {error && <p className="error-text">{error}</p>}
        {!posts && !error && <p className="muted">{t('post.loading')}</p>}
        {!seesNsfw && posts !== null && <p className="muted">{t('post.adultHint')}</p>}
        {posts && posts.length === 0 && (
          <p className="empty">
            {filterActive ? t('timeline.emptyFiltered') : t('timeline.empty')}
          </p>
        )}
        {posts && posts.length > 0 && (
          <div className="entry-list">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                detailPath={`/timeline/${encodeURIComponent(post.id)}`}
                onReact={react}
                authorFavorite={
                  favorites.available ? favorites.isAuthorFavorite(post.author.username) : undefined
                }
                onToggleAuthorFavorite={
                  favorites.available
                    ? () =>
                        void favorites.toggleAuthor({
                          username: post.author.username,
                          tag: post.author.tag,
                        })
                    : undefined
                }
                storyFavorite={
                  favorites.available && post.referencedStory
                    ? favorites.isStoryFavorite(post.referencedStory.storyId)
                    : undefined
                }
                onToggleStoryFavorite={
                  favorites.available && post.referencedStory
                    ? () =>
                        void favorites.toggleStory({
                          storyId: post.referencedStory!.storyId,
                          title: post.referencedStory!.title,
                        })
                    : undefined
                }
                postFavorite={favorites.available ? favorites.isPostFavorite(post.id) : undefined}
                onTogglePostFavorite={
                  favorites.available
                    ? () => void favorites.togglePost({ postId: post.id, title: post.title })
                    : undefined
                }
              />
            ))}
          </div>
        )}
        {hasMore && (
          <div className="show-more">
            <button type="button" className="button-secondary" onClick={showMore}>
              {t('post.showMore')}
            </button>
          </div>
        )}
      </section>
    </ThreadPage>
  );
}
