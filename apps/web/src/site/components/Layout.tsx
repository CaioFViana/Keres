import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import keresLogoUrl from 'virtual:keres-logo';
import { LANDING_NAV_SECTIONS, NAV_SECTIONS } from '@/site/content/catalog';
import { LEGAL_PAGES, legalPath } from '@/site/content/legalPages';
import { GITHUB_README_URL, GITHUB_REPO_URL, HOSTED_SHOWCASE_URL } from '@/site/content/links';
import { useShowcaseAvailable } from './ShowcaseAvailability';
import { isLandingBuild } from '@/site/variant';
import {
  LANGUAGE_LABELS,
  SITE_LANGUAGE_KEY,
  SUPPORTED_LANGUAGES,
  storeLanguage,
  type SupportedLanguage,
} from '@/site/i18n';
import { useSiteTheme } from '@/site/theme/SiteThemeProvider';

function KeresMark({ size = 28 }: { size?: number }) {
  return (
    <img src={keresLogoUrl} width={size} height={size} alt="" className="mark" aria-hidden="true" />
  );
}

function ThemeToggle() {
  const { preference, cyclePreference } = useSiteTheme();
  const { t } = useTranslation();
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
 * The language choice as the showcase presents it: one globe button in the header, and the
 * languages in a small modal - instead of a native select taking a pill's worth of header.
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
    storeLanguage(SITE_LANGUAGE_KEY, language);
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
 * The server's two legal documents, one entry of the menu: each is a page of its own, and the page it opens has a link
 * to the other. Closes when the reader goes elsewhere or presses Escape.
 */
function LegalMenu({ onNavigate }: { onNavigate: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div className="nav-menu" ref={box}>
      <button
        type="button"
        className="nav-menu-button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((current) => !current)}
      >
        {t('nav.legal')}
      </button>
      {open && (
        <div className="nav-menu-list">
          {LEGAL_PAGES.map((page) => (
            <a
              key={page}
              href={legalPath(page)}
              data-testid={`nav-${page}`}
              onClick={() => {
                setOpen(false);
                onNavigate();
              }}
            >
              {t(`legal.tabs.${page}`)}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The header and the footer of every page. `home` is whether this page is the landing itself: on any other page of the
 * server (the legal documents) the sections of the landing are addresses on its root, not on this page.
 */
export function Layout({ children, home = true }: { children: ReactNode; home?: boolean }) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const showcaseAvailable = useShowcaseAvailable();

  return (
    <div className="site">
      <header className="site-header">
        <div className="site-header-inner">
          <a href={home ? '#top' : '/'} className="brand">
            <KeresMark />
            <span className="brand-name">Keres</span>
          </a>
          <nav className="site-nav" aria-label={t('nav.menu')}>
            <button
              type="button"
              className="nav-toggle"
              aria-expanded={menuOpen}
              aria-controls="site-nav-links"
              onClick={() => setMenuOpen((open) => !open)}
            >
              {t('nav.menu')}
            </button>
            <div id="site-nav-links" className={menuOpen ? 'nav-links is-open' : 'nav-links'}>
              {(isLandingBuild ? LANDING_NAV_SECTIONS : NAV_SECTIONS).map((section) => (
                <a
                  key={section}
                  href={`${home ? '' : '/'}#${section}`}
                  onClick={() => setMenuOpen(false)}
                >
                  {t(`nav.${section}`)}
                </a>
              ))}
              {isLandingBuild && (
                <a href="/news" data-testid="nav-news" onClick={() => setMenuOpen(false)}>
                  {t('nav.news')}
                </a>
              )}
              {isLandingBuild && <LegalMenu onNavigate={() => setMenuOpen(false)} />}
              {showcaseAvailable && (
                <a href={HOSTED_SHOWCASE_URL} data-testid="nav-showcase">
                  {t('nav.showcase')}
                </a>
              )}
              <a href={GITHUB_REPO_URL} rel="noreferrer" target="_blank">
                {t('nav.github')}
              </a>
            </div>
            <LanguageButton />
            <ThemeToggle />
          </nav>
        </div>
      </header>

      <main className="site-main">{children}</main>

      <footer className="site-footer">
        <div className="site-footer-inner">
          <div className="footer-brand">
            <KeresMark size={22} />
            <span className="brand-name">Keres</span>
          </div>
          <p className="disclaimer">{t('footer.tagline')}</p>
          <p className="footer-links">
            <a href={GITHUB_REPO_URL} rel="noreferrer" target="_blank">
              {t('footer.source')}
            </a>
            <span aria-hidden="true"> · </span>
            <a href={GITHUB_README_URL} rel="noreferrer" target="_blank">
              {t('footer.docs')}
            </a>
            {/* The legal page exists only on the landing: the project site presents
                no server's policy as its own. */}
            {isLandingBuild && (
              <>
                {showcaseAvailable && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <a href={HOSTED_SHOWCASE_URL}>{t('footer.showcase')}</a>
                  </>
                )}
                <span aria-hidden="true"> · </span>
                <a href={legalPath('terms')}>{t('footer.terms')}</a>
                <span aria-hidden="true"> · </span>
                <a href={legalPath('privacy')}>{t('footer.privacy')}</a>
              </>
            )}
          </p>
        </div>
      </footer>
    </div>
  );
}
