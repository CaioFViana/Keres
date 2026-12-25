import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import keresLogoUrl from 'virtual:keres-logo';
import {
  fetchLandingNewsDetail,
  fetchNewsTimelineLoginRequired,
  landingPostMediaUrl,
  type LandingNewsDetail,
} from '@/site/api/landing';
import { NewsReactionCounts } from '@/site/components/NewsReactionCounts';
import { ThreadPage } from '@/site/components/thread/ThreadPage';
import { HOSTED_SHOWCASE_URL } from '@/site/content/links';
import { NEWS_PATH } from '@/site/content/newsPages';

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
 * One official post opened: the whole body as the administrator typed it (plain text, never
 * markup), its images in order, and the story it marks when there is one. The address is the
 * post's own, so it can be shared and reloaded.
 */
export function NewsDetailPage({ postId }: { postId: string }) {
  const { t, i18n } = useTranslation();
  const [post, setPost] = useState<LandingNewsDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loginRequired, setLoginRequired] = useState<boolean | null>(null);

  useEffect(() => {
    let current = true;
    fetchNewsTimelineLoginRequired().then((required) => {
      if (current) setLoginRequired(required);
    });
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    if (loginRequired !== false) return;
    let current = true;
    setPost(null);
    setFailed(false);
    fetchLandingNewsDetail(postId)
      .then((loaded) => {
        if (current) setPost(loaded);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [postId, attempt, loginRequired]);

  useEffect(() => {
    document.title = post ? `${post.title} · Keres` : t('news.title');
  }, [post, t]);

  return (
    <ThreadPage>
      <div className="thread-origin" data-thread-origin data-ox="0.569" data-oy="0.98">
        <img src={keresLogoUrl} alt="" aria-hidden="true" />
      </div>

      <section className="hero thread-col">
        <div className="hero-inner">
          <p className="hero-eyebrow">
            <a href={NEWS_PATH}>{t('news.back')}</a>
          </p>
          {post && (
            <>
              <h1 className="hero-title" data-thread-knot>
                {post.title}
              </h1>
              <p className="hero-text">
                {post.author.username}#{post.author.tag} ·{' '}
                {formatNewsDate(post.publishedAt, i18n.language)}
                {post.isEdited &&
                  ` · ${t('news.editedOn', { date: formatNewsDate(post.updatedAt, i18n.language) })}`}
              </p>
            </>
          )}
        </div>
      </section>

      <section className="band">
        <div className="section-inner news-detail">
          {loginRequired === true && <p className="muted">{t('news.loginRequired')}</p>}
          {failed && loginRequired !== true && (
            <div className="news-state">
              <p>{t('news.notFound')}</p>
              <p>
                <a href={NEWS_PATH}>{t('news.back')}</a>
              </p>
              <button
                type="button"
                className="button button-ghost"
                onClick={() => setAttempt((n) => n + 1)}
              >
                {t('news.retry')}
              </button>
            </div>
          )}
          {!failed && post === null && loginRequired !== true && (
            <p className="muted">{t('news.loading')}</p>
          )}
          {post && (
            <>
              {post.referencedStory && (
                <p className="news-reference">
                  {t('news.referencedStory')}:{' '}
                  {post.referencedStory.linkable ? (
                    <a
                      href={`${HOSTED_SHOWCASE_URL}/story/${encodeURIComponent(post.referencedStory.storyId)}`}
                    >
                      {post.referencedStory.title}
                    </a>
                  ) : (
                    <span>{post.referencedStory.title}</span>
                  )}
                </p>
              )}
              <div className="news-body">{post.body}</div>
              {post.attachments.length > 0 && (
                <div className="news-gallery">
                  {post.attachments.map((attachment) => (
                    <figure key={attachment.hash}>
                      <img
                        src={landingPostMediaUrl(post.id, attachment.hash)}
                        alt={attachment.caption ?? post.title}
                        loading="lazy"
                      />
                      {attachment.caption && <figcaption>{attachment.caption}</figcaption>}
                    </figure>
                  ))}
                </div>
              )}
              <p className="news-meta">
                <NewsReactionCounts post={post} />
                {post.favoritesCount !== undefined && (
                  <span
                    className="news-favorites-count"
                    aria-label={t('news.favoritesCount', { count: post.favoritesCount })}
                    title={t('news.favoritesCount', { count: post.favoritesCount })}
                  >
                    ★ {post.favoritesCount}
                  </span>
                )}
              </p>
            </>
          )}
        </div>
      </section>
    </ThreadPage>
  );
}
