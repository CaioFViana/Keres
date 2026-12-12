import type { ShowcaseAuthorCard, ShowcaseAuthorPage, ShowcaseAuthorQuery } from '@keres/shared';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { users } from '@/db/schema';
import { newsPostReadService } from '@/services/news/NewsPostReadService';
import { loadCatalog } from './showcaseCatalog';
import { type AuthorPage, authorsOf, pageAuthors } from './showcaseSearch';

/**
 * The authors of the public site: the accounts behind the published stories or the published user
 * posts, and the page each one wrote for itself.
 *
 * An account is an author only while something of theirs is on show to this viewer: no stories and
 * no user posts, or only adults-only ones for someone who may not see them, and the page answers
 * like an account that does not exist. The page's texts (biography, links, theme) are the ones
 * written for it - never the short bio friends see.
 */
export class ShowcaseAuthorService {
  async listAuthors(includeNsfw: boolean, query: ShowcaseAuthorQuery): Promise<AuthorPage> {
    // Story-bearing accounts first, then the post-only ones; an account on both lists keeps one
    // card, with the newest activity of either.
    const storyAuthors = authorsOf(await loadCatalog(includeNsfw), {
      ...query,
      limit: undefined,
      offset: 0,
    }).items;
    const merged = new Map<string, ShowcaseAuthorCard>();
    for (const card of storyAuthors) {
      merged.set(card.owner.username.toLowerCase(), card);
    }
    for (const card of await newsPostReadService.listAuthorCards(includeNsfw)) {
      const key = card.owner.username.toLowerCase();
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, card);
        continue;
      }
      if (card.updatedAt > existing.updatedAt) existing.updatedAt = card.updatedAt;
    }
    return pageAuthors([...merged.values()], query);
  }

  async getAuthorPage(username: string, includeNsfw: boolean): Promise<ShowcaseAuthorPage | null> {
    const catalog = await loadCatalog(includeNsfw, { ownerUsername: username });
    const [first] = catalog;
    if (!first) {
      // No visible story: a published user post still gives the account a page.
      return newsPostReadService.authorPageFor(username, includeNsfw);
    }
    const profile = await db.query.users.findFirst({
      where: eq(users.id, first.ownerUserId),
      columns: { profileBiography: true, profileLinks: true, profileTheme: true },
    });
    return {
      owner: first.card.owner,
      biography: profile?.profileBiography ?? null,
      links: profile?.profileLinks ?? [],
      theme: profile?.profileTheme ?? null,
      stories: catalog.map((entry) => entry.card),
      updatedAt: first.card.updatedAt,
    };
  }
}

export const showcaseAuthorService = new ShowcaseAuthorService();
