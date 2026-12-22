import { useTranslation } from 'react-i18next';
import { fetchNews } from '@/showcase/api/showcaseApi';
import { useShowcaseAuth } from '@/showcase/auth/ShowcaseAuthProvider';
import { useDocumentTitle } from '@/showcase/config/ShowcaseConfigProvider';
import { PostCard } from '@/showcase/components/PostCard';
import { ThreadMark } from '@/showcase/components/ThreadMark';
import { ThreadPage } from '@/showcase/components/thread/ThreadPage';
import { usePostList } from '@/showcase/hooks/usePostList';

/** The administrators' News: official posts of this server, newest first. */
export function NewsPage() {
  const { t } = useTranslation('showcase');
  useDocumentTitle(t('news.title'));
  const { seesNsfw } = useShowcaseAuth();
  const { posts, error, hasMore, showMore, react } = usePostList('news', (offset, limit) =>
    fetchNews(offset, limit),
  );

  return (
    <ThreadPage>
      <ThreadMark />
      <section className="hero thread-col">
        <div className="hero-inner">
          <p className="hero-eyebrow">{t('news.eyebrow')}</p>
          <h1 className="hero-title" data-thread-knot>
            {t('news.title')}
          </h1>
          <p className="hero-text">{t('news.intro')}</p>
        </div>
      </section>

      <section className="stories thread-col">
        {error && <p className="error-text">{error}</p>}
        {!posts && !error && <p className="muted">{t('post.loading')}</p>}
        {!seesNsfw && posts !== null && posts.length >= 0 && (
          <p className="muted">{t('post.adultHint')}</p>
        )}
        {posts && posts.length === 0 && <p className="empty">{t('news.empty')}</p>}
        {posts && posts.length > 0 && (
          <div className="entry-list">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                detailPath={`/news/${encodeURIComponent(post.id)}`}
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
