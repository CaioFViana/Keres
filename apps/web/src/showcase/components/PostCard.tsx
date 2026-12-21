import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { NewsPostAttachment, NewsPostSummary, PostReaction } from '@keres/shared';
import { fetchPostMediaObjectUrl, postMediaUrl } from '@/showcase/api/showcaseApi';
import { authorPath, formatDate } from '@/showcase/format';
import { FavoriteStar } from './FavoriteStar';
import { ImageLightbox } from './ImageLightbox';
import { OwnerAvatar } from './OwnerAvatar';
import { ReactionBar } from './ReactionBar';

/**
 * One image of a post, tappable to view it in full screen (zoom and pan). A safe post's image
 * loads straight from its address; an adults-only post's needs the viewer's credentials, which
 * an image tag cannot send, so it is fetched and drawn from a local object URL instead - the
 * same dance as a story cover.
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
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);

  useEffect(() => {
    if (!isNsfw) {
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
  }, [postId, attachment.hash, isNsfw]);

  if (isNsfw && !objectUrl) {
    return null;
  }
  const src = isNsfw ? objectUrl! : postMediaUrl(postId, attachment.hash);
  return (
    <>
      <button
        type="button"
        className="post-image-trigger"
        onClick={() => setViewing(true)}
        aria-label={t('post.viewImage')}
      >
        <img className={className} src={src} alt={alt} loading="lazy" />
      </button>
      {viewing && <ImageLightbox src={src} alt={alt} onClose={() => setViewing(false)} />}
    </>
  );
}

/**
 * A post as a feed card: cover, title, excerpt, who wrote it and when, the story it marks when
 * there is one, and its reactions. Official posts carry the Admin badge beside the author.
 */
export function PostCard({
  post,
  detailPath,
  onReact,
  authorFavorite,
  onToggleAuthorFavorite,
  storyFavorite,
  onToggleStoryFavorite,
  postFavorite,
  onTogglePostFavorite,
}: {
  post: NewsPostSummary;
  detailPath: string;
  onReact?: (postId: string, reaction: PostReaction) => Promise<void>;
  /** The Timeline favourite stars; absent (News, anonymous) draws none. */
  authorFavorite?: boolean;
  onToggleAuthorFavorite?: () => void;
  storyFavorite?: boolean;
  onToggleStoryFavorite?: () => void;
  postFavorite?: boolean;
  onTogglePostFavorite?: () => void;
}) {
  const { t, i18n } = useTranslation('showcase');
  const date = formatDate(post.publishedAt, i18n.language);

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
            <span className="badge badge-admin">{t('post.adminBadge')}</span>
          )}
          <Link to={authorPath(post.author.username)} className="owner post-owner">
            <OwnerAvatar owner={post.author} size={24} />
            <span className="post-author-name">{post.author.username}</span>
            <span className="post-author-tag">#{post.author.tag}</span>
          </Link>
          {onToggleAuthorFavorite && (
            <FavoriteStar
              favorited={authorFavorite === true}
              label={t(authorFavorite ? 'post.unfavoriteAuthor' : 'post.favoriteAuthor', {
                name: post.author.username,
              })}
              onToggle={onToggleAuthorFavorite}
            />
          )}
          <span className="post-meta-right">
            {onTogglePostFavorite && (
              <FavoriteStar
                favorited={postFavorite === true}
                label={t(postFavorite ? 'post.unfavoritePost' : 'post.favoritePost', {
                  title: post.title,
                })}
                onToggle={onTogglePostFavorite}
              />
            )}
            {post.isNsfw && <span className="badge badge-adult">+18</span>}
            {post.isEdited && <span className="muted">{t('post.edited')}</span>}
            <span className="muted">{date}</span>
          </span>
        </div>
        <h3 className="entry-title">
          <Link to={detailPath}>{post.title}</Link>
        </h3>
        <p className="story-card-desc">{post.excerpt}</p>
        {post.referencedStory && (
          <p className="post-reference">
            {t('post.referencedStory')}:{' '}
            {post.referencedStory.linkable ? (
              <Link to={`/story/${encodeURIComponent(post.referencedStory.storyId)}`}>
                {post.referencedStory.title}
              </Link>
            ) : (
              <span>{post.referencedStory.title}</span>
            )}{' '}
            {onToggleStoryFavorite && (
              <FavoriteStar
                favorited={storyFavorite === true}
                label={t(storyFavorite ? 'post.unfavoriteStory' : 'post.favoriteStory', {
                  title: post.referencedStory.title,
                })}
                onToggle={onToggleStoryFavorite}
              />
            )}
          </p>
        )}
        <ReactionBar postId={post.id} summary={post.reactions} onReact={onReact} />
      </div>
    </article>
  );
}
