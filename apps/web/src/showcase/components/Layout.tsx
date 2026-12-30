import { useState } from 'react';
import type { ReactNode } from 'react';
import { KERES_OFFICIAL_URL } from '@keres/shared/metadata/AppRelease';
import { useTranslation } from 'react-i18next';
import { Link, useMatch } from 'react-router-dom';
import {
  LANGUAGE_LABELS,
  SHOWCASE_LANGUAGE_KEY,
  SUPPORTED_LANGUAGES,
  storeLanguage,
  type SupportedLanguage,
} from '@/i18n';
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
    <button
      type="button"
      className="theme-toggle"
      data-testid="theme-toggle"
      onClick={cyclePreference}
      title={label}
      aria-label={label}
    >
      <span aria-hidden="true">
        {preference === 'dark' ? '🌙' : preference === 'light' ? '☀️' : '🖥️'}
      </span>
    </button>
  );
}

/**
 * The language choice as the app presents it: one globe button in the header, and the languages
 * in a small modal - instead of a native select taking a pill's worth of header on every page.
 */
function LanguageButton() {
  const { i18n, t } = useTranslation();
  const [open, setOpen] = useState(false);
  const current = (SUPPORTED_LANGUAGES as readonly string[]).includes(i18n.language)
    ? (i18n.language as SupportedLanguage)
    : 'en';
  const label = t('language.label');

  const pick = (language: SupportedLanguage) => {
    void i18n.changeLanguage(language);
    storeLanguage(SHOWCASE_LANGUAGE_KEY, language);
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        className="theme-toggle"
        data-testid="language-button"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
      >
        <span aria-hidden="true">🌐</span>
      </button>
      {open && (
        <div className="language-modal-backdrop" onClick={() => setOpen(false)}>
          <div
            className="language-modal"
            role="dialog"
            aria-modal="true"
            aria-label={label}
            onClick={(event) => event.stopPropagation()}
          >
            {SUPPORTED_LANGUAGES.map((language) => (
              <button
                key={language}
                type="button"
                className="language-option"
                aria-current={language === current || undefined}
                onClick={() => pick(language)}
              >
                <span>{LANGUAGE_LABELS[language]}</span>
                {language === current && <span aria-hidden="true">✓</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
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
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);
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
          {/* The menu entry: plain larger text, centred in the space between the brand and
              the controls on small screens; the links fold into a panel below the header. */}
          <button
            type="button"
            className="nav-toggle"
            data-testid="nav-toggle"
            aria-expanded={menuOpen}
            aria-controls="site-nav-links"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {t('nav.menu')}
          </button>
          <nav
            id="site-nav-links"
            className={menuOpen ? 'site-nav is-open' : 'site-nav'}
            aria-label={t('nav.menu')}
          >
            <Link to="/" onClick={closeMenu}>
              {t('nav.stories')}
            </Link>
            <Link to="/news" onClick={closeMenu}>
              {t('nav.news')}
            </Link>
            <Link to="/timeline" onClick={closeMenu}>
              {t('nav.timeline')}
            </Link>
            <Link to="/authors" onClick={closeMenu}>
              {t('nav.authors')}
            </Link>
            <Link to="/packs" onClick={closeMenu}>
              {t('nav.packs')}
            </Link>
            <Link to="/about" onClick={closeMenu}>
              {t('nav.about')}
            </Link>
          </nav>
          {/* The controls never shrink or scroll away: the nav scrolls, they stay put. */}
          <div className="site-header-actions">
            <LanguageButton />
            <ThemeToggle />
            <AuthButton onSignIn={() => setLoginOpen(true)} />
          </div>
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
              {t('footer.disclaimer_companion')}{' '}
              {!officialHost && `${t('footer.disclaimer_no_affiliation')} `}
              {t('footer.disclaimer_ownership')}
            </p>
          </div>
        </footer>
      )}
    </div>
  );
}
