import type { TFunction } from 'i18next';
import { KERES_OFFICIAL_URL } from './content/links';

const OFFICIAL_HOST = new URL(KERES_OFFICIAL_URL).hostname;

/** The official server's own host, with or without `www`. Anything else is a server somebody else runs. */
export const isOfficialHost = (hostname: string): boolean =>
  hostname === OFFICIAL_HOST || hostname === `www.${OFFICIAL_HOST}`;

/**
 * Whether this page is the official Keres service itself: served from keres.me. Any other
 * landing build is the front of whichever server its operator runs, and says "this server";
 * here the same words say "Keres". Read once, at module load.
 */
export const isOfficialSite = typeof location !== 'undefined' && isOfficialHost(location.hostname);

/**
 * i18next context for the texts that speak of the server hosting the page: with it, `key_official`
 * is read where it exists and the plain `key` everywhere else.
 */
export const SITE_TEXT_CONTEXT: string | undefined = isOfficialSite ? 'official' : undefined;

/**
 * A text that speaks of the server hosting the page, read with the site's text context. The context is added only
 * where there is one: i18next's types refuse `{ context: undefined }` under `exactOptionalPropertyTypes`, and
 * without a context the plain key is what is wanted anyway.
 */
export function siteText(t: TFunction, key: string): string {
  return SITE_TEXT_CONTEXT === undefined ? t(key) : t(key, { context: SITE_TEXT_CONTEXT });
}
