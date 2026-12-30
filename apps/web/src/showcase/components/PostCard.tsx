import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { NewsPostAttachment, NewsPostSummary, PostReaction } from '@keres/shared';
import { fetchPostMediaObjectUrl, postMediaUrl } from '@/showcase/api/showcaseApi';
import { authorPath, formatDate } from '@/showcase/format';
import { useShowcaseConfig } from '@/showcase/config/ShowcaseConfigProvider';
import { FavoriteCount, FavoriteStar } from './FavoriteStar';
import { ImageLightbox } from './ImageLightbox';
import { OwnerAvatar } from './OwnerAvatar';
import { ReactionBar } from './ReactionBar';

/**
 * One image of a post, tappable to view it in full screen (zoom and pan). A safe post's image
 * loads straight from its address; an adults-only post's needs the viewer's credentials, which
 * an image tag cannot send, so it is fetched and drawn from a local object URL instead - the
 * same dance as a story cover. A login-gated server's posts need those credentials too, so
 * every image of theirs takes the fetched path while the gate stands.
 */
export function PostImage({
  postId,
  attachment,
  isNsfw,
  alt = '',
  className,
}: {
  postId: string;
  attachment: NewsPostAttachment;
  isNsfw: boolean;
  alt?: string;
  className?: string;
}) {
  const { t } = useTranslation('showcase');
  const config = useShowcaseConfig();
  const needsSession = isNsfw || config?.newsTimelineLoginRequired === true;
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);

  useEffect(() => {
    if (!needsSession) {
      return;
    }
    let alive = true;
    let created: string | null = null;
    fetchPostMediaObjectUrl(postId, attachment.hash).then((url) => {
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
  }, [postId, attachment.hash, needsSession]);

  if (needsSession && !objectUrl) {
    return null;
  }
  const src = needsSession ? objectUrl! : postMediaUrl(postId, attachment.hash);
  return (
    <>
      <button
        type="button"
        className="post-image-trigger"
        onClick={() => setViewing(true)}
        aria-label={t('post.view_image')}
      >
        <img className={className} src={src} alt={alt} loading="lazy" />
      </button>
      {viewing && <ImageLightbox src={src} alt={alt} onClose={() => setViewing(false)} />}
    </>
  );
}

/**
 * A post as a feed card: a node on the thread, like a story, with its cover, title, excerpt, who
 * wrote it and when, the story it marks when there is one, and its reactions. Official posts carry
 * the Admin badge beside the author.
 */
export function PostCard({
  post,
  detailPath,
  onReact,
  postFavorite,
  onTogglePostFavorite,
}: {
  post: NewsPostSummary;
  detailPath: string;
  onReact?: (postId: string, reaction: PostReaction) => Promise<void>;
  /**
   * This post's own favourite star, at the right of the byline; absent (News, anonymous) draws
   * none. Each thing is favourited from its own page - the author from theirs, the marked story
   * from its page - so a card carries only the post it shows.
   */
  postFavorite?: boolean;
  onTogglePostFavorite?: () => void;
}) {
  const { t, i18n } = useTranslation('showcase');
  const date = formatDate(post.publishedAt, i18n.language);
  // The total shown follows the star: a press moves it by one at once, and a fresh payload (a
  // refetch that already counted the press) replaces it instead of moving it twice.
  const [shownCount, setShownCount] = useState(post.favoritesCount);
  const seen = useRef({ favorite: postFavorite, count: post.favoritesCount });
  useEffect(() => {
    const previous = seen.current;
    seen.current = { favorite: postFavorite, count: post.favoritesCount };
    if (post.favoritesCount !== previous.count) {
      setShownCount(post.favoritesCount);
    } else if (
      previous.favorite !== undefined &&
      postFavorite !== undefined &&
      previous.favorite !== postFavorite
    ) {
      setShownCount((current) =>
        current === undefined ? current : Math.max(0, current + (postFavorite ? 1 : -1)),
      );
    }
  }, [post.favoritesCount, postFavorite]);

  return (
    <article className="entry post-card">
      {post.cover && (
        <div className="post-card-cover">
          <PostImage
            postId={post.id}
            attachment={post.cover}
            isNsfw={post.isNsfw}
            alt={post.title}
          />
        </div>
      )}
      <div className="entry-body">
        <div className="post-meta">
          {post.kind === 'official' && (
            <span className="badge badge-admin">{t('post.admin_badge')}</span>
          )}
          <Link to={authorPath(post.author.username)} className="owner post-owner">
            <OwnerAvatar owner={post.author} size={24} />
            <span className="post-author-name">{post.author.username}</span>
            <span className="post-author-tag">#{post.author.tag}</span>
          </Link>
          <span className="post-meta-right">
            {post.isNsfw && <span className="badge badge-adult">+18</span>}
            {post.isEdited && <span className="muted">{t('post.edited')}</span>}
            {/* Date and star are one unbreakable unit, star right after the date, so the star
                sits in the same place on every card and never wraps away from the date. */}
            <span className="post-date-star">
              <span className="muted">{date}</span>
              {onTogglePostFavorite && (
                <FavoriteStar
                  favorited={postFavorite === true}
                  label={t(postFavorite ? 'post.unfavorite_post' : 'post.favorite_post', {
                    title: post.title,
                  })}
                  onToggle={onTogglePostFavorite}
                />
              )}
              <FavoriteCount
                count={shownCount}
                label={t('post.favorites_count', { count: shownCount ?? 0 })}
              />
            </span>
          </span>
        </div>
        <h3 className="entry-title" data-thread-knot>
          <Link to={detailPath}>{post.title}</Link>
        </h3>
        <p className="story-card-desc">{post.excerpt}</p>
        {post.referencedStory && (
          <p className="post-reference">
            {t('post.referenced_story')}:{' '}
            {post.referencedStory.linkable ? (
              <Link to={`/story/${encodeURIComponent(post.referencedStory.storyId)}`}>
                {post.referencedStory.title}
              </Link>
            ) : (
              <span>{post.referencedStory.title}</span>
            )}
          </p>
        )}
        <ReactionBar postId={post.id} summary={post.reactions} onReact={onReact} />
      </div>
    </article>
  );
}
