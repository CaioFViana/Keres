import { SHOWCASE_PAGE_MAX } from '@keres/shared';
import { newsPostReadService } from '@/services/news/NewsPostReadService';
import { packService } from '@/services/story-packages/PackService';
import { showcaseAuthorService } from './ShowcaseAuthorService';
import { showcaseService } from './ShowcaseService';
import { showcaseSettingsService } from './ShowcaseSettingsService';
import type { SitemapEntry } from './sitemapXml';

/**
 * The URLs a crawler may discover on this server (see docs/structure/seo.md): built from the
 * same public listings the showcase itself serves, so what is advertised is exactly what an
 * anonymous visitor may already read - password-protected and adults-only stories never
 * appear, and neither do reader URLs (they duplicate the story page).
 *
 * Nothing is advertised while search-engine discovery is off (the default), and timeline
 * posts only while they answer anonymous readers: a login-walled feed has no public page to
 * offer a crawler.
 */
export class SitemapService {
  async entries(): Promise<SitemapEntry[]> {
    const settings = await showcaseSettingsService.getOrCreate();
    if (!settings.isSearchEngineDiscoverable) {
      return [];
    }

    const entries: SitemapEntry[] = [];
    if (settings.isLandingEnabled) {
      entries.push({ path: '/' }, { path: '/terms' }, { path: '/privacy' }, { path: '/news' });
    }
    if (!settings.isShowcaseEnabled) {
      return entries;
    }

    entries.push({ path: '/showcase' }, { path: '/showcase/authors' }, { path: '/showcase/packs' });

    for (const card of await showcaseService.listPublicStories(false, null)) {
      entries.push({
        path: `/showcase/story/${encodeURIComponent(card.storyId)}`,
        lastmod: card.updatedAt,
      });
    }

    for (let offset = 0; ; offset += SHOWCASE_PAGE_MAX) {
      const page = await showcaseAuthorService.listAuthors(false, {
        offset,
        limit: SHOWCASE_PAGE_MAX,
      });
      for (const card of page.items) {
        entries.push({
          path: `/showcase/author/${encodeURIComponent(card.owner.username)}`,
          lastmod: card.updatedAt,
        });
      }
      if (page.items.length < SHOWCASE_PAGE_MAX) break;
    }

    for (const pack of await packService.listPublic()) {
      entries.push({
        path: `/showcase/pack/${encodeURIComponent(pack.id)}`,
        lastmod: pack.updatedAt,
      });
    }

    for (let offset = 0; ; offset += SHOWCASE_PAGE_MAX) {
      const { items } = await newsPostReadService.listOfficial(
        false,
        { offset, limit: SHOWCASE_PAGE_MAX },
        null,
      );
      for (const post of items) {
        entries.push({
          path: `/showcase/news/${encodeURIComponent(post.id)}`,
          lastmod: post.updatedAt,
        });
      }
      if (items.length < SHOWCASE_PAGE_MAX) break;
    }

    if (!settings.isNewsTimelineLoginRequired) {
      for (let offset = 0; ; offset += SHOWCASE_PAGE_MAX) {
        const { items } = await newsPostReadService.listTimeline(
          false,
          { offset, limit: SHOWCASE_PAGE_MAX },
          null,
        );
        for (const post of items) {
          entries.push({
            path: `/showcase/timeline/${encodeURIComponent(post.id)}`,
            lastmod: post.updatedAt,
          });
        }
        if (items.length < SHOWCASE_PAGE_MAX) break;
      }
    }

    return entries;
  }
}

export const sitemapService = new SitemapService();
