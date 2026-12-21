import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import type { NewsPostDetail, NewsPostKind, PostReaction } from '@keres/shared';
import { fetchPostDetail, reactToPost } from '@/showcase/api/showcaseApi';
import { useShowcaseAuth } from '@/showcase/auth/ShowcaseAuthProvider';
import { useLiveReactionCounts } from '@/showcase/hooks/useLiveReactionCounts';
import { useTimelineFavorites } from '@/showcase/hooks/useTimelineFavorites';
import { FavoriteStar } from '@/showcase/components/FavoriteStar';
import { OwnerAvatar } from '@/showcase/components/OwnerAvatar';
import { PostImage } from '@/showcase/components/PostCard';
import { ReactionBar } from '@/showcase/components/ReactionBar';
import { ThreadMark } from '@/showcase/components/ThreadMark';
import { ThreadPage } from '@/showcase/components/thread/ThreadPage';
import { authorPath, formatDate } from '@/showcase/format';

/**
 * One post opened: its whole body as the author typed it (plain text, never markup), its images in
 * order, the story it marks, and its reactions. The same page serves the official News and a
 * Timeline post; only the collection it asks for and the way back differ.
 */
export function PostDetailPage({ kind }: { kind: NewsPostKind }) {
  const { postId = '' } = useParams();
  const { t, i18n } = useTranslation('showcase');
  const { status: authStatus } = useShowcaseAuth();
  const favorites = useTimelineFavorites();
  const [post, setPost] = useState<NewsPostDetail | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // What a post shows depends on who is looking (the adults-only shelf): a viewer change asks again.
    if (authStatus === 'loading') return;
    let alive = true;
    setPost(null);
    setFailed(false);
    fetchPostDetail(kind, postId)
      .then((loaded) => alive && setPost(loaded))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [kind, postId, authStatus]);

  const react = useCallback(async (id: string, reaction: PostReaction) => {
    const summary = await reactToPost(id, reaction);
    setPost((current) => (current ? { ...current, reactions: summary } : current));
  }, []);

  // Somebody else's reaction patches this post's counts in place, keeping this viewer's own `mine`.
  useLiveReactionCounts(
    useCallback(
      (change) => {
        if (change.postId !== postId) return;
        setPost((current) =>
          current
            ? {
                ...current,
                reactions: {
                  counts: change.counts,
                  total: change.total,
                  mine: current.reactions.mine,
                },
              }
            : current,
        );
      },
      [postId],
    ),
  );

  const backTo = kind === 'official' ? '/news' : '/timeline';
  const backLabel = kind === 'official' ? t('post.backToNews') : t('post.backToTimeline');

  if (failed) {
    return (
      <section className="post-detail-page">
        <p className="error-text">{t('post.notFound')}</p>
        <Link to={backTo} className="back-link">
          {backLabel}
        </Link>
      </section>
    );
  }
  if (!post) {
    return <p className="muted post-detail-page">{t('post.loading')}</p>;
  }

  return (
    <ThreadPage className="post-detail-page">
      <ThreadMark />
      <section className="thread-col">
        <Link to={backTo} className="back-link">
          {backLabel}
        </Link>
        <h1 className="hero-title" data-thread-knot>
          {post.title}
        </h1>
        <div className="post-meta">
          {post.kind === 'official' && (
            <span className="badge badge-admin">{t('post.adminBadge')}</span>
          )}
          <Link to={authorPath(post.author.username)} className="owner post-owner">
            <OwnerAvatar owner={post.author} size={26} />
            <span className="post-author-name">{post.author.username}</span>
            <span className="post-author-tag">#{post.author.tag}</span>
          </Link>
          {kind === 'user' && favorites.available && (
            <FavoriteStar
              favorited={favorites.isPostFavorite(post.id)}
              label={t(
                favorites.isPostFavorite(post.id) ? 'post.unfavoritePost' : 'post.favoritePost',
                { title: post.title },
              )}
              onToggle={() => void favorites.togglePost({ postId: post.id, title: post.title })}
            />
          )}
          {kind === 'user' && favorites.available && (
            <FavoriteStar
              favorited={favorites.isAuthorFavorite(post.author.username)}
              label={t(
                favorites.isAuthorFavorite(post.author.username)
                  ? 'post.unfavoriteAuthor'
                  : 'post.favoriteAuthor',
                { name: post.author.username },
              )}
              onToggle={() =>
                void favorites.toggleAuthor({
                  username: post.author.username,
                  tag: post.author.tag,
                })
              }
            />
          )}
          <span className="post-meta-right">
            {post.isNsfw && <span className="badge badge-adult">+18</span>}
            {post.isEdited && (
              <span className="muted">
                {t('post.editedOn', { date: formatDate(post.updatedAt, i18n.language) })}
              </span>
            )}
            <span className="muted">{formatDate(post.publishedAt, i18n.language)}</span>
          </span>
        </div>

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
            {kind === 'user' && favorites.available && (
              <FavoriteStar
                favorited={favorites.isStoryFavorite(post.referencedStory.storyId)}
                label={t(
                  favorites.isStoryFavorite(post.referencedStory.storyId)
                    ? 'post.unfavoriteStory'
                    : 'post.favoriteStory',
                  { title: post.referencedStory.title },
                )}
                onToggle={() =>
                  void favorites.toggleStory({
                    storyId: post.referencedStory!.storyId,
                    title: post.referencedStory!.title,
                  })
                }
              />
            )}
          </p>
        )}

        <div className="post-body">{post.body}</div>

        {post.attachments.length > 0 && (
          <div className="post-gallery">
            {post.attachments.map((attachment) => (
              <figure key={attachment.hash}>
                <PostImage
                  postId={post.id}
                  attachment={attachment}
                  isNsfw={post.isNsfw}
                  alt={attachment.caption ?? post.title}
                />
                {attachment.caption && <figcaption>{attachment.caption}</figcaption>}
              </figure>
            ))}
          </div>
        )}

        <ReactionBar postId={post.id} summary={post.reactions} onReact={react} />
      </section>
    </ThreadPage>
  );
}
