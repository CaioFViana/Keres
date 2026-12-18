import { useState } from 'react';
import type { ReactNode } from 'react';
import { KERES_OFFICIAL_URL } from '@keres/shared/metadata/AppRelease';
import { useTranslation } from 'react-i18next';
import { Link, useMatch } from 'react-router-dom';
import { LanguageSelect } from '@/i18n/LanguageSelect';
import { SHOWCASE_LANGUAGE_KEY } from '@/i18n';
import keresLogoUrl from 'virtual:keres-logo';
import { useShowcaseConfig } from '@/showcase/config/ShowcaseConfigProvider';
import { useShowcaseTheme } from '@/showcase/theme/ShowcaseThemeProvider';
import { AuthButton, LoginDialog } from './LoginDialog';

/**
 * The Keres icon - the same artwork as the desktop app and the favicon, scaled down at build time
 * from `apps/client/assets/images/desktop_icon.png` (see vite.keresIcon.ts).
 */
function KeresMark({ size = 28 }: { size?: number }) {
  return (
    <img
      src={keresLogoUrl}
      width={size}
      height={size}
      alt=""
      className="mark"
      // Decorative: the name "Keres" appears written next to it in every use, so announcing the image
      // too would only make the screen reader repeat the same word twice.
      aria-hidden="true"
    />
  );
}

function ThemeToggle() {
  const { preference, cyclePreference } = useShowcaseTheme();
  const { t } = useTranslation('showcase');
  // The label comes from the dictionary, not from the theme provider: only the preference is state,
  // its text changes with the language.
  const label = t(`theme.${preference}`);

  return (
    <button type="button" className="theme-toggle" onClick={cyclePreference} title={label}>
      <span aria-hidden="true">
        {preference === 'dark' ? '🌙' : preference === 'light' ? '☀️' : '🖥️'}
      </span>
      <span className="theme-toggle-text">{label}</span>
    </button>
  );
}

/**
 * Whether a hostname is the official Keres server's own (a `www.` in front changes nothing).
 * There, Keres plainly is the host, so the footer's no-affiliation sentence would be false.
 */
export function isOfficialShowcaseHost(hostname: string): boolean {
  const official = new URL(KERES_OFFICIAL_URL).hostname.replace(/^www\./i, '').toLowerCase();
  return hostname.toLowerCase().replace(/^www\./i, '') === official;
}

/**
 * The same header and the same footer on every page.
 *
 * Nothing here points at `/admin`, on purpose: this is the server's public face, and the
 * administration panel is neither part of it nor to be advertised by it.
 */
export function Layout({ children }: { children: ReactNode }) {
  const { t } = useTranslation('showcase');
  const config = useShowcaseConfig();
  const siteName = config?.siteName || 'Keres';
  const [loginOpen, setLoginOpen] = useState(false);
  const officialHost =
    typeof window !== 'undefined' && isOfficialShowcaseHost(window.location.hostname);
  // Reading takes the whole window below the header: one scroll (the reader's), no footer.
  const reading = useMatch('/story/:storyId/read/:publicationId') !== null;

  return (
    <div className={reading ? 'site site--reading' : 'site'}>
      {loginOpen && <LoginDialog onClose={() => setLoginOpen(false)} />}
      <header className="site-header">
        <div className="site-header-inner">
          <Link to="/" className="brand">
            {config?.logoUrl ? (
              <img
                src={config.logoUrl}
                height={28}
                alt=""
                aria-hidden="true"
                className="mark site-logo"
              />
            ) : (
              <KeresMark />
            )}
            <span className="brand-name">{siteName}</span>
          </Link>
          <nav className="site-nav">
            {/* The landing is another app, at the root of the server: a plain link, and only when there is one. */}
            {config?.landingEnabled && (
              <a href="/" data-testid="nav-landing">
                {t('nav.home')}
              </a>
            )}
            <Link to="/">{t('nav.stories')}</Link>
            <Link to="/news">{t('nav.news')}</Link>
            <Link to="/timeline">{t('nav.timeline')}</Link>
            <Link to="/authors">{t('nav.authors')}</Link>
            <Link to="/packs">{t('nav.packs')}</Link>
            <Link to="/about">{t('nav.about')}</Link>
            <LanguageSelect storageKey={SHOWCASE_LANGUAGE_KEY} className="language-select" />
            <ThemeToggle />
            <AuthButton onSignIn={() => setLoginOpen(true)} />
          </nav>
        </div>
      </header>

      <main className="site-main">{children}</main>

      {!reading && (
        <footer className="site-footer">
          <div className="site-footer-inner">
            <div className="footer-brand">
              <KeresMark size={22} />
              <span className="brand-name">Keres</span>
            </div>
            <p className="disclaimer">
              {t('footer.disclaimerCompanion')}{' '}
              {!officialHost && `${t('footer.disclaimerNoAffiliation')} `}
              {t('footer.disclaimerOwnership')}
            </p>
          </div>
        </footer>
      )}
    </div>
  );
}
