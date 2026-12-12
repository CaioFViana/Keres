import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { NewsPostAttachment, NewsPostSummary, PostReaction } from '@keres/shared';
import { fetchPostMediaObjectUrl, postMediaUrl } from '@/showcase/api/showcaseApi';
import { authorPath, formatDate } from '@/showcase/format';
import { OwnerAvatar } from './OwnerAvatar';
import { ReactionBar } from './ReactionBar';

/**
 * One image of a post. A safe post's image loads straight from its address; an adults-only post's
 * needs the viewer's credentials, which an image tag cannot send, so it is fetched and drawn from
 * a local object URL instead - the same dance as a story cover.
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
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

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
  return (
    <img
      className={className}
      src={isNsfw ? objectUrl! : postMediaUrl(postId, attachment.hash)}
      alt={alt}
      loading="lazy"
    />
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
}: {
  post: NewsPostSummary;
  detailPath: string;
  onReact?: (postId: string, reaction: PostReaction) => Promise<void>;
}) {
  const { t, i18n } = useTranslation('showcase');
  const date = formatDate(post.publishedAt, i18n.language);

  return (
    <article className="entry post-card">
      {post.cover && (
        <Link to={detailPath} className="post-card-cover" aria-label={post.title}>
          <PostImage
            postId={post.id}
            attachment={post.cover}
            isNsfw={post.isNsfw}
            alt={post.title}
          />
        </Link>
      )}
      <div className="entry-body">
        <h3 className="entry-title">
          <Link to={detailPath}>{post.title}</Link>
          {post.isNsfw && <span className="badge badge-adult">+18</span>}
          {post.kind === 'official' && (
            <span className="badge badge-admin">{t('post.adminBadge')}</span>
          )}
          {post.isEdited && <span className="badge">{t('post.edited')}</span>}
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
            )}
          </p>
        )}
        <div className="entry-badges">
          <Link to={authorPath(post.author.username)} className="owner">
            <OwnerAvatar owner={post.author} size={24} />
            <span className="owner-name">{post.author.username}</span>
            <span className="owner-tag">#{post.author.tag}</span>
          </Link>
          <span className="muted">{date}</span>
        </div>
        <ReactionBar postId={post.id} summary={post.reactions} onReact={onReact} />
      </div>
    </article>
  );
}
