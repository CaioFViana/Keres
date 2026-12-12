import { useTranslation } from 'react-i18next';
import { fetchTimeline } from '@/showcase/api/showcaseApi';
import { useShowcaseAuth } from '@/showcase/auth/ShowcaseAuthProvider';
import { PostCard } from '@/showcase/components/PostCard';
import { ThreadMark } from '@/showcase/components/ThreadMark';
import { ThreadPage } from '@/showcase/components/thread/ThreadPage';
import { usePostList } from '@/showcase/hooks/usePostList';

/** The global Timeline: every author's published user posts on this server, newest first. */
export function TimelinePage() {
  const { t } = useTranslation('showcase');
  const { seesNsfw } = useShowcaseAuth();
  const { posts, error, hasMore, showMore, react } = usePostList('timeline', (offset, limit) =>
    fetchTimeline(offset, limit),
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
        {error && <p className="error-text">{error}</p>}
        {!posts && !error && <p className="muted">{t('post.loading')}</p>}
        {!seesNsfw && posts !== null && <p className="muted">{t('post.adultHint')}</p>}
        {posts && posts.length === 0 && <p className="empty">{t('timeline.empty')}</p>}
        {posts && posts.length > 0 && (
          <div className="entry-list">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                detailPath={`/timeline/${encodeURIComponent(post.id)}`}
                onReact={react}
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
