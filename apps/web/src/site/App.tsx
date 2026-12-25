import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Layout } from './components/Layout';
import { legalPageOfHash, legalPageOfPath, legalPath } from './content/legalPages';
import { LegalPage } from './pages/LegalPage';
import { ShowcaseAvailabilityProvider } from './components/ShowcaseAvailability';
import { newsRouteOfPath } from './content/newsPages';
import { HomePage } from './pages/HomePage';
import { NewsDetailPage } from './pages/NewsDetailPage';
import { NewsPage } from './pages/NewsPage';
import { SiteThemeProvider } from './theme/SiteThemeProvider';
import { isLandingBuild, siteText } from './variant';

export function SiteApp() {
  const { t, i18n } = useTranslation();
  // The legal documents have pages of their own, on the landing only: the project site presents no server's policy.
  const legal = isLandingBuild ? legalPageOfPath(window.location.pathname) : null;
  // The blog has a page of its own, on the landing only too: its posts are this server's, and the
  // project site has no server behind it to ask for them.
  const news = isLandingBuild ? newsRouteOfPath(window.location.pathname) : null;

  // The old addresses, `/#privacy` and `/#terms` (the Play listing's among them), go to the page of their document.
  useEffect(() => {
    if (!isLandingBuild || legal !== null) return;
    const page = legalPageOfHash(window.location.hash);
    if (page !== null) window.location.replace(legalPath(page));
  }, [legal]);

  // One static index.html serves both languages: title, document language, and description
  // follow the active language instead.
  useEffect(() => {
    document.title = legal
      ? `${t(`legal.tabs.${legal}`)} · Keres`
      : news?.kind === 'list'
        ? `${t('news.pageTitle')} · Keres`
        : t('meta.title');
    document.documentElement.lang = i18n.language;
    const description = siteText(t, 'meta.description');
    let meta = document.querySelector('meta[name="description"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'description');
      document.head.append(meta);
    }
    meta.setAttribute('content', description);
    // The detail page sets its own title from the post once it loads; this effect owns the list's.
  }, [t, i18n.language, legal, news?.kind]);

  const page = legal ? (
    <LegalPage kind={legal} />
  ) : news?.kind === 'list' ? (
    <NewsPage />
  ) : news?.kind === 'detail' ? (
    <NewsDetailPage postId={news.postId} />
  ) : (
    <HomePage />
  );

  return (
    <SiteThemeProvider>
      <ShowcaseAvailabilityProvider>
        <Layout home={legal === null && news === null}>{page}</Layout>
      </ShowcaseAvailabilityProvider>
    </SiteThemeProvider>
  );
}
