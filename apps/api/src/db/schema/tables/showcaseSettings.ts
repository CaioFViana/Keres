import { boolean, table, text, timestamp, timestampNow } from '@/db/schema/columns';

/**
 * Global Showcase configuration. A single-row table, the same pattern as `registration_settings`:
 * `id` is always the literal 'singleton', and `ShowcaseSettingsService` creates the row on demand at
 * the first read - no migration has to insert data.
 *
 * Off by default on purpose: bringing the API up must not, on its own, put a public site on the air.
 * Whoever hosts it decides whether that server has a public face.
 */
export const SHOWCASE_SETTINGS_SINGLETON_ID = 'singleton';

export const showcaseSettings = table('showcase_settings', {
  id: text('id').primaryKey(),
  isShowcaseEnabled: boolean('is_showcase_enabled').notNull().default(false),
  /** The Expo client hosted at `/client`; when off, the root skips it for the next page. */
  isHostedClientEnabled: boolean('is_hosted_client_enabled').notNull().default(true),
  /** Serves the landing page bundle at `/` instead of redirecting; off by default. */
  isLandingEnabled: boolean('is_landing_enabled').notNull().default(false),
  /**
   * Whether a Timeline favourites total is public. Off by default: only the favourite's owner
   * (the story's owner, the post's author, the author themself) sees their own total; on, every
   * viewer does. A self-hosted server is somebody's home, so totals start private.
   */
  isFavoriteCountsPublic: boolean('is_favorite_counts_public').notNull().default(false),
  /**
   * Whether News and Timeline posts require a sign-in. On by default, for the same self-hosted
   * reason: a home server's newsroom is for its household until the host opens it to visitors.
   */
  isNewsTimelineLoginRequired: boolean('is_news_timeline_login_required').notNull().default(true),
  /**
   * Whether search engines (and AI answer engines) may discover this server's public pages:
   * robots.txt, the sitemap and the per-page head tags all derive from it. Off by default -
   * a fresh install is deny-all until the host opts in; publishing to readers (the switches
   * above) and being findable are separate consent.
   */
  isSearchEngineDiscoverable: boolean('is_search_engine_discoverable').notNull().default(false),
  /** Branding of the public site. Must stay in sync with the admin panel's defaults. */
  siteName: text('site_name').notNull().default('Keres'),
  /** Key into `themes` from `@keres/shared`; validated by `ShowcaseSettingsService`. */
  sitePalette: text('site_palette').notNull().default('default'),
  /** Null when no logo was uploaded; the bytes live in blob storage under `showcase/logo`. */
  logoContentType: text('logo_content_type'),
  logoUpdatedAt: timestamp('logo_updated_at'),
  updatedAt: timestampNow('updated_at'),
});
