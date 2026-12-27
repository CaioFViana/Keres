import type { ShowcaseAuthorCard, ShowcaseAuthorPage, ShowcaseAuthorQuery } from '@keres/shared';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { users } from '@/db/schema';
import { newsPostReadService } from '@/services/news/NewsPostReadService';
import { favoriteCountsService } from './FavoriteCountsService';
import { showcaseService } from './ShowcaseService';
import { loadCatalog } from './showcaseCatalog';
import { showcaseSettingsService } from './ShowcaseSettingsService';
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
  async listAuthors(
    includeNsfw: boolean,
    query: ShowcaseAuthorQuery,
    viewerId: string | null = null,
  ): Promise<AuthorPage> {
    // Story-bearing accounts first, then the post-only ones; an account on both lists keeps one
    // card, with the newest activity of either.
    const catalog = await loadCatalog(includeNsfw);
    const storyAuthors = authorsOf(catalog, {
      ...query,
      limit: undefined,
      offset: 0,
    }).items;
    const merged = new Map<string, ShowcaseAuthorCard>();
    const accountOf = new Map<string, string>();
    for (const entry of catalog) {
      accountOf.set(entry.card.owner.username.toLowerCase(), entry.ownerUserId);
    }
    for (const card of storyAuthors) {
      merged.set(card.owner.username.toLowerCase(), card);
    }
    for (const { authorUserId, card } of await newsPostReadService.listAuthorCards(includeNsfw)) {
      const key = card.owner.username.toLowerCase();
      accountOf.set(key, authorUserId);
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, card);
        continue;
      }
      if (card.updatedAt > existing.updatedAt) existing.updatedAt = card.updatedAt;
    }
    await this.attachAuthorCounts([...merged.values()], accountOf, viewerId);
    return pageAuthors([...merged.values()], query);
  }

  /**
   * Each author's favourites total, attached only where this viewer may see one: the author
   * themself always, everyone when the host opened the counts up.
   */
  private async attachAuthorCounts(
    cards: ShowcaseAuthorCard[],
    accountOf: Map<string, string>,
    viewerId: string | null,
  ): Promise<void> {
    if (cards.length === 0) {
      return;
    }
    const countsPublic = (await showcaseSettingsService.getOrCreate()).isFavoriteCountsPublic;
    const visible = cards.filter((card) => {
      const account = accountOf.get(card.owner.username.toLowerCase());
      return account !== undefined && (countsPublic || viewerId === account);
    });
    if (visible.length === 0) {
      return;
    }
    const totals = await favoriteCountsService.forAuthors(
      visible.map((card) => accountOf.get(card.owner.username.toLowerCase())!),
    );
    for (const card of visible) {
      card.favoritesCount = totals.get(accountOf.get(card.owner.username.toLowerCase())!) ?? 0;
    }
  }

  async getAuthorPage(
    username: string,
    includeNsfw: boolean,
    viewerId: string | null = null,
  ): Promise<ShowcaseAuthorPage | null> {
    const catalog = await loadCatalog(includeNsfw, { ownerUsername: username });
    const [first] = catalog;
    if (!first) {
      // No visible story: a published user post still gives the account a page.
      return newsPostReadService.authorPageFor(username, includeNsfw, viewerId);
    }
    const profile = await db.query.users.findFirst({
      where: eq(users.id, first.ownerUserId),
      columns: { profileBiography: true, profileLinks: true, profileTheme: true },
    });
    await showcaseService.attachStoryCounts(catalog, viewerId);
    const maySeeCount = await showcaseSettingsService.canViewFavoriteCount(
      viewerId,
      first.ownerUserId,
    );
    const favorites = maySeeCount
      ? await favoriteCountsService.forAuthors([first.ownerUserId])
      : new Map<string, number>();
    return {
      owner: first.card.owner,
      biography: profile?.profileBiography ?? null,
      links: profile?.profileLinks ?? [],
      theme: profile?.profileTheme ?? null,
      ...(favorites.has(first.ownerUserId)
        ? { favoritesCount: favorites.get(first.ownerUserId) }
        : {}),
      stories: catalog.map((entry) => entry.card),
      updatedAt: first.card.updatedAt,
    };
  }
}

export const showcaseAuthorService = new ShowcaseAuthorService();
