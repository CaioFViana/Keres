import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import keresLogoUrl from 'virtual:keres-logo';
import { fetchLandingNews, landingPostMediaUrl, type LandingNewsPost } from '../api/landing';
import { NewsReactionCounts } from '../components/NewsReactionCounts';
import { ThreadPage } from '../components/thread/ThreadPage';
import { newsPath } from '../content/newsPages';

const PAGE_SIZE = 12;

function formatNewsDate(isoDate: string, language: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(language.split('-')[0] === 'pt' ? 'pt-BR' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * The server's blog list: its administrators' official posts, newest first, on a page of their
 * own - the home stays a home, and the posts keep an address of their own. Only the landing
 * build has this page; the project site never asks the news route for.
 */
export function NewsPage() {
  const { t, i18n } = useTranslation();
  const [posts, setPosts] = useState<LandingNewsPost[] | null>(null);
  const [total, setTotal] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setPosts(null);
    setFailed(false);
    fetchLandingNews(0, PAGE_SIZE)
      .then((page) => {
        if (current) {
          setPosts(page.items);
          setTotal(page.total);
        }
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [attempt]);

  const showMore = () => {
    if (!posts) return;
    const offset = posts.length;
    fetchLandingNews(offset, PAGE_SIZE)
      .then((page) => {
        setPosts((current) => {
          if (!current) return page.items;
          const seen = new Set(current.map((post) => post.id));
          return [...current, ...page.items.filter((post) => !seen.has(post.id))];
        });
        setTotal(page.total);
      })
      .catch(() => setFailed(true));
  };

  return (
    <ThreadPage>
      <div className="thread-origin" data-thread-origin data-ox="0.569" data-oy="0.98">
        <img src={keresLogoUrl} alt="" aria-hidden="true" />
      </div>

      <section className="hero thread-col" id="news">
        <div className="hero-inner">
          <p className="hero-eyebrow">{t('news.eyebrow')}</p>
          <h1 className="hero-title" data-thread-knot>
            {t('news.title')}
          </h1>
          <p className="hero-text">{t('news.intro')}</p>
        </div>
      </section>

      <section className="band">
        <div className="section-inner news-list">
          {failed && (
            <div className="news-state">
              <p>{t('news.loadFailed')}</p>
              <button
                type="button"
                className="button button-ghost"
                onClick={() => setAttempt((n) => n + 1)}
              >
                {t('news.retry')}
              </button>
            </div>
          )}
          {!failed && posts === null && <p className="muted">{t('news.loading')}</p>}
          {!failed && posts !== null && posts.length === 0 && (
            <p className="muted">{t('news.empty')}</p>
          )}
          {posts?.map((post) => (
            <article key={post.id} className="card news-card">
              {post.cover && (
                <a href={newsPath(post.id)} className="news-card-cover">
                  <img src={landingPostMediaUrl(post.id, post.cover.hash)} alt="" loading="lazy" />
                </a>
              )}
              <p className="card-number">{formatNewsDate(post.publishedAt, i18n.language)}</p>
              <h3 data-thread-knot>
                <a href={newsPath(post.id)}>{post.title}</a>
              </h3>
              <p>{post.excerpt}</p>
              <p className="news-meta">
                <span>
                  {post.author.username}#{post.author.tag}
                </span>
                <span className="badge-admin">{t('news.adminBadge')}</span>
                {post.isEdited && <span className="muted">{t('news.edited')}</span>}
                <NewsReactionCounts post={post} />
              </p>
            </article>
          ))}
          {posts !== null && posts.length < total && (
            <div className="news-more">
              <button type="button" className="button button-ghost" onClick={showMore}>
                {t('news.showMore')}
              </button>
            </div>
          )}
        </div>
      </section>
    </ThreadPage>
  );
}
