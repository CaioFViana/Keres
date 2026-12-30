import {
  createContext,
  useContext,
  useEffect,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { useTranslation } from 'react-i18next';
import { fetchConfig, type ShowcaseConfig } from '@/showcase/api/showcaseApi';
import { useShowcaseTheme } from '@/showcase/theme/ShowcaseThemeProvider';
import { applyShowcasePalette } from '@/showcase/theme/showcasePalette';

const ShowcaseConfigContext = createContext<ShowcaseConfig | null>(null);

/** The title the current page claimed for the document (see `useDocumentTitle`), or nobody's claim. */
const PageTitleContext = createContext<Dispatch<SetStateAction<string | null>> | null>(null);

/**
 * The public config, loaded once for the whole site.
 *
 * One fetch instead of one per page: the header, the home eyebrow, the document title, the
 * palette and the about page all read from here. A failure leaves the config null and the site
 * falls back to the Keres defaults, rather than showing nothing.
 */
export function ShowcaseConfigProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<ShowcaseConfig | null>(null);
  const [pageTitle, setPageTitle] = useState<string | null>(null);
  const { resolved } = useShowcaseTheme();
  const { t } = useTranslation('showcase');

  useEffect(() => {
    let cancelled = false;
    fetchConfig().then(
      (loaded) => {
        if (!cancelled) setConfig(loaded);
      },
      () => {
        if (!cancelled) setConfig(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const sitePalette = config?.sitePalette;
  useEffect(() => {
    applyShowcasePalette(sitePalette, resolved);
  }, [sitePalette, resolved]);

  const siteName = config?.siteName;
  // The one writer of the document title: the current page's own name when it claimed one (an
  // author, a story, a post), the site's home title otherwise.
  useEffect(() => {
    if (pageTitle) {
      document.title = siteName ? `${siteName} — ${pageTitle}` : pageTitle;
    } else if (siteName) {
      document.title = t('home.document_title', { siteName });
    }
  }, [pageTitle, siteName, t]);

  return (
    <ShowcaseConfigContext.Provider value={config}>
      <PageTitleContext.Provider value={setPageTitle}>{children}</PageTitleContext.Provider>
    </ShowcaseConfigContext.Provider>
  );
}

/**
 * Claims the document title for this page while it is up: `null` (still loading) claims nothing and
 * the home title stands. Leaving the page hands the title back.
 */
export function useDocumentTitle(title: string | null) {
  const setPageTitle = useContext(PageTitleContext);
  useEffect(() => {
    setPageTitle?.(title);
    return () => setPageTitle?.(null);
  }, [title, setPageTitle]);
}

/** Null until loaded, on error, or outside the provider - callers fall back to Keres. */
export function useShowcaseConfig(): ShowcaseConfig | null {
  return useContext(ShowcaseConfigContext);
}
