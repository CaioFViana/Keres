import type { HeadInjection } from '@/services/showcase/headInjection';
import { ogCardService } from '@/services/showcase/ogCardService';
import { showcaseSettingsService } from '@/services/showcase/ShowcaseSettingsService';
import { logger } from '@/utils/logger';

/**
 * Whether this server wants to be found (docs/structure/seo.md): the single gate behind
 * robots.txt allowances, the sitemap and every injected head tag. A database that cannot
 * answer reads as off - discovery is opt-in, never accidental.
 */
export async function isDiscoverable(): Promise<boolean> {
  return showcaseSettingsService.isSearchEngineDiscoverable().catch(() => false);
}

/**
 * The head tags of one public showcase route, or null to serve the static shell unchanged:
 * discovery off, an unknown entity, or a failed lookup all fall back to the generic tags
 * the bundle shipped - injection is progressive enhancement, never a reason to fail a page.
 */
export async function showcaseHead(request: Request): Promise<HeadInjection | null> {
  if (!(await isDiscoverable())) return null;
  const url = new URL(request.url);
  const segments = url.pathname.split('/').filter(Boolean);
  const rest = segments.slice(1); // after `showcase`
  try {
    if (rest[0] === 'story' && rest[1]) {
      const storyId = decodeURIComponent(rest[1]);
      const canonical =
        rest[2] === 'read'
          ? `${url.origin}/showcase/story/${encodeURIComponent(storyId)}`
          : undefined;
      return await ogCardService.headFor(
        'story',
        storyId,
        url.href,
        url.origin,
        undefined,
        canonical,
      );
    }
    if (rest[0] === 'author' && rest[1]) {
      return await ogCardService.headFor(
        'author',
        decodeURIComponent(rest[1]),
        url.href,
        url.origin,
      );
    }
    if (rest[0] === 'news' && rest[1]) {
      return await ogCardService.headFor(
        'post',
        decodeURIComponent(rest[1]),
        url.href,
        url.origin,
        'official',
      );
    }
    if (rest[0] === 'timeline' && rest[1]) {
      return await ogCardService.headFor(
        'post',
        decodeURIComponent(rest[1]),
        url.href,
        url.origin,
        'user',
      );
    }
    if (rest[0] === 'pack' && rest[1]) {
      return await ogCardService.headFor('pack', decodeURIComponent(rest[1]), url.href, url.origin);
    }
    return await ogCardService.headFor('generic', '', url.href, url.origin);
  } catch (error) {
    logger.error('[web] head injection lookup failed; serving the static shell:', error);
    return null;
  }
}

/** The landing's own head: a news detail gets its post's tags, the index pages the generic card. */
export async function landingHead(request: Request): Promise<HeadInjection | null> {
  if (!(await isDiscoverable())) return null;
  const url = new URL(request.url);
  const segments = url.pathname.split('/').filter(Boolean);
  try {
    if (segments[0] === 'news' && segments[1]) {
      return await ogCardService.headFor(
        'post',
        decodeURIComponent(segments[1]),
        url.href,
        url.origin,
        'official',
      );
    }
    if (segments.length === 0 || (segments[0] === 'news' && segments.length === 1)) {
      return await ogCardService.headFor('generic', '', url.href, url.origin);
    }
    return null;
  } catch (error) {
    logger.error('[web] landing head injection lookup failed; serving the static shell:', error);
    return null;
  }
}
