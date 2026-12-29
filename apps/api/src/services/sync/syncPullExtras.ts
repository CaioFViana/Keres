import type { PageVisibility, ScopeCapabilities, ServerPullExtrasPort } from '@keres/charon';
import {
  classifyStoryEntity,
  getStoryEntityVisibilityReferences,
  getStorySyncEntityTypes,
  resolveVisibleEntityIds,
  type StoryCapabilities,
} from '@keres/shared';
import { and, eq, ne } from 'drizzle-orm';
import { db } from '@/db';
import { favorites, stories, storyRoles } from '@/db/schema';
import { apiEntityRegistry } from '@/services/entity-sync-handlers/apiEntityRegistry';
import { eventManager } from '@/utils/EventManager';
import { logger } from '@/utils/logger';
import {
  ensurePublicFavoriteOperationLogs,
  getFavoritesFingerprint,
  type FavoritesFingerprint,
} from './publicFavoriteRepair';

/** What the pulling client sends about its favourites roster and its capability snapshot. */
export interface SyncPullExtrasInput {
  lastPublicFavoriteVersion?: number;
  clientFavorites?: FavoritesFingerprint | null;
  /** Protocol opt-in: >= 1 asks for the resolved capability snapshot in the extras. */
  capabilitiesVersion?: number;
  /** The epoch of the snapshot the client last applied, when it sends one. */
  lastCapabilityEpoch?: number;
  /** Types that snapshot hid from this client; an epoch change reveals their current rows. */
  hiddenTypes?: string[];
}

/** What the host adds to a pull page beyond the operations themselves. */
export interface SyncPullExtras {
  publicFavorites: (typeof favorites.$inferSelect)[];
  favoritesFingerprint: FavoritesFingerprint | undefined;
  /** The caller's grants, for clients that opted in; undefined for legacy clients. */
  capabilities?: StoryCapabilities;
  /** Current rows of types an epoch change newly exposes; the cursor already skipped them. */
  revealedRows?: Record<string, Record<string, unknown>[]>;
}

interface PullState {
  includeSnapshot: boolean;
  favoritesFingerprint: FavoritesFingerprint | undefined;
  capabilities: ScopeCapabilities | undefined;
  wantCapabilities: boolean;
  lastCapabilityEpoch?: number;
  hiddenTypes?: string[];
}

interface StoryVisibilityData {
  visible: Map<string, Set<string>>;
  rowsByType: Record<string, Record<string, unknown>[]>;
}

/**
 * Instance-level visibility for a restricted caller: loads the rows the derivation needs
 * (every non-root type, their fixed endpoints, and any allowlisted type — dynamic targets
 * are covered by loading every type once a dynamic-referencing type is in play) and resolves
 * the visible sets. Undefined when the grants restrict nothing beyond what the engine's
 * type-level narrowing already covers, so owner/legacy pulls pay nothing.
 */
async function loadStoryVisibility(
  scopeId: string,
  userId: string,
  capabilities: ScopeCapabilities | undefined,
): Promise<StoryVisibilityData | undefined> {
  const read = capabilities?.read;
  if (!read) return undefined;
  const grants = Object.values(read);
  if (!grants.some((grant) => grant === 'none' || Array.isArray(grant))) return undefined;

  const needed = new Set<string>();
  let needsEveryType = false;
  for (const type of Object.keys(read)) {
    if (Array.isArray(read[type])) needed.add(type);
  }
  for (const type of getStorySyncEntityTypes()) {
    const classification = classifyStoryEntity(type);
    if (classification.kind === 'root') continue;
    needed.add(type);
    for (const reference of getStoryEntityVisibilityReferences(type)) {
      if (reference.kind === 'fixed') needed.add(reference.entityType);
      else needsEveryType = true;
    }
  }
  const types = needsEveryType ? getStorySyncEntityTypes() : [...needed];
  const rowsByType: Record<string, Record<string, unknown>[]> = {};
  for (const type of types) {
    const handler = apiEntityRegistry.get(type)?.handler;
    rowsByType[type] = handler
      ? ((await handler.findAllForStory(scopeId)) as unknown as Record<string, unknown>[])
      : [];
  }
  const visible = resolveVisibleEntityIds({
    capabilities: { read },
    userId,
    rowsByType,
  });
  return { visible, rowsByType };
}

/** The page filter for resolved instance visibility: allowlists where a type narrowed, hidden where empty. */
function instanceVisibilityPage(data: StoryVisibilityData): PageVisibility | undefined {
  const restricted: NonNullable<PageVisibility['restricted']>[number][] = [];
  const hiddenEntityTypes: string[] = [];
  for (const [entityType, ids] of data.visible) {
    const total = data.rowsByType[entityType]?.length ?? 0;
    if (ids.size === total) continue;
    if (ids.size === 0) hiddenEntityTypes.push(entityType);
    else restricted.push({ entityType, includeIds: [...ids] });
  }
  return hiddenEntityTypes.length === 0 && restricted.length === 0
    ? undefined
    : { hiddenEntityTypes, restricted };
}

function mergeIntoVisibility(
  base: PageVisibility | undefined,
  extra: PageVisibility | undefined,
): PageVisibility | undefined {
  if (!extra) return base;
  return {
    ...base,
    hiddenEntityTypes: [
      ...new Set([...(base?.hiddenEntityTypes ?? []), ...(extra.hiddenEntityTypes ?? [])]),
    ],
    restricted: [...(base?.restricted ?? []), ...(extra.restricted ?? [])],
    rules: [...(base?.rules ?? []), ...(extra.rules ?? [])],
  };
}

/**
 * The API's pull extras: public favourites. A story keeping favourites private filters them to
 * the caller's own in the main page; a public story instead sends a second cursor over the
 * historical favourites, and its roster rides along as a snapshot only when the client's
 * fingerprint says it does not already mirror it. The repair that materializes missing
 * favourite history runs in `prepare`, before paging, so the pages below include its rows.
 */
export function createSyncPullExtrasPort(): ServerPullExtrasPort<
  SyncPullExtras,
  SyncPullExtrasInput
> {
  return {
    async prepare({ scopeId, userId, capabilities, input }) {
      const story = await db.query.stories.findFirst({ where: eq(stories.id, scopeId) });
      const publishesFavorites = story?.favoriteBehavior === 'individual_public';
      const wantCapabilities = (input?.capabilitiesVersion ?? 0) >= 1;
      // Instance-level narrowing (allowlisted types, links whose endpoints narrowed) rides
      // beside the engine's type-level filter; undefined for unrestrictive grants.
      const visibilityData = await loadStoryVisibility(scopeId, userId, capabilities);
      const instanceVisibility = visibilityData
        ? instanceVisibilityPage(visibilityData)
        : undefined;
      if (!publishesFavorites) {
        return {
          visibility: mergeIntoVisibility(
            { rules: [{ entityType: 'Favorite', onlyUserId: userId }] },
            instanceVisibility,
          ),
          state: {
            includeSnapshot: false,
            favoritesFingerprint: undefined,
            capabilities,
            wantCapabilities,
            lastCapabilityEpoch: input?.lastCapabilityEpoch,
            hiddenTypes: input?.hiddenTypes,
          } satisfies PullState,
        };
      }

      // The full roster used to be re-sent (and the repair re-run) on every pull of every public
      // story - O(roster) rows per client every 30s to almost always deliver nothing new. Now a
      // one-row fingerprint decides: a match means the client's table already mirrors this one,
      // so both the repair and the snapshot are skipped. A mismatch (or a client too old to send
      // one) falls back to the old behaviour - repair first so the cursors also carry the newly
      // materialised history, then the full roster once.
      const favoritesFingerprint = await getFavoritesFingerprint(scopeId);
      const clientFavorites = input?.clientFavorites;
      const includeSnapshot =
        !clientFavorites ||
        clientFavorites.count !== favoritesFingerprint.count ||
        clientFavorites.maxVersion !== favoritesFingerprint.maxVersion;
      if (includeSnapshot) {
        const repairedFavorites = await ensurePublicFavoriteOperationLogs(scopeId);
        if (repairedFavorites.count > 0) {
          logger.info('Created missing operation logs for public favorites', {
            storyId: scopeId,
            count: repairedFavorites.count,
          });
          eventManager.emit(`storyUpdate:${scopeId}`, {
            type: 'story_update',
            storyId: scopeId,
            updates: repairedFavorites.count,
            maxOperationVersion: repairedFavorites.maxOperationVersion,
          });
        }
      }
      return {
        visibility: instanceVisibility,
        // A separate cursor exposes favourites which predate a change to public visibility.
        // It carries the same batch ceiling as the main query: when history exceeds it, the
        // client's cursor simply continues on the next cycle instead of one pull loading the
        // whole favourite history at once.
        extraPages: [
          { entityType: 'Favorite', afterVersion: input?.lastPublicFavoriteVersion ?? 0 },
        ],
        state: {
          includeSnapshot,
          favoritesFingerprint,
          capabilities,
          wantCapabilities,
          lastCapabilityEpoch: input?.lastCapabilityEpoch,
          hiddenTypes: input?.hiddenTypes,
        } satisfies PullState,
      };
    },

    async apply({ scopeId, userId, capabilities, state }) {
      const { includeSnapshot, favoritesFingerprint, wantCapabilities } = (state ?? {
        includeSnapshot: false,
        favoritesFingerprint: undefined,
        capabilities,
        wantCapabilities: false,
      }) as PullState;
      // A role that hides Favorite entirely gets no public roster either — the snapshot rows
      // are Favorite payloads like any other, and the capability narrowing only covered the
      // operation pages.
      const favoritesHidden = capabilities?.read?.Favorite === 'none';
      const publicFavorites =
        includeSnapshot && !favoritesHidden
          ? await db.query.favorites.findMany({
              where: and(eq(favorites.storyId, scopeId), ne(favorites.userId, userId)),
            })
          : [];
      const { capabilities: stateCapabilities } = (state ?? {}) as PullState;
      const resolved = stateCapabilities ?? capabilities;
      // A custom role's name rides along for display only: definitions are owner-only to list,
      // so this snapshot (already delivered to exactly its holder) is the collaborator's copy.
      let roleName: string | undefined;
      const resolvedRole = String(resolved?.role ?? '');
      if (wantCapabilities && resolvedRole.startsWith('custom:')) {
        const roleId = resolvedRole.slice('custom:'.length);
        const role = await db.query.storyRoles.findFirst({
          where: and(
            eq(storyRoles.id, roleId),
            eq(storyRoles.storyId, scopeId),
            eq(storyRoles.isDeleted, false),
          ),
          columns: { name: true },
        });
        roleName = role?.name;
      }
      const snapshot: StoryCapabilities | undefined =
        wantCapabilities && resolved
          ? {
              role: String(resolved.role),
              ...(roleName ? { roleName } : {}),
              epoch: resolved.epoch ?? 0,
              read: Object.fromEntries(
                Object.entries(resolved.read ?? {}).map(([entityType, grant]) => [
                  entityType,
                  Array.isArray(grant) ? [...grant] : grant,
                ]),
              ) as StoryCapabilities['read'],
              write: { ...(resolved.write ?? {}) },
            }
          : undefined;
      // Reveal: the client's cursor skipped these types while they were hidden, so a grant
      // change that exposes them again can only arrive as current rows beside the page.
      const { lastCapabilityEpoch, hiddenTypes } = (state ?? {}) as PullState;
      let revealedRows: Record<string, Record<string, unknown>[]> | undefined;
      if (
        wantCapabilities &&
        resolved &&
        lastCapabilityEpoch !== (resolved.epoch ?? 0) &&
        hiddenTypes &&
        hiddenTypes.length > 0
      ) {
        revealedRows = {};
        const visibilityData = await loadStoryVisibility(scopeId, userId, resolved);
        for (const entityType of hiddenTypes) {
          if (resolved.read?.[entityType] === 'none') continue;
          const handler = apiEntityRegistry.get(entityType)?.handler;
          if (!handler) continue;
          const allRows = await handler.findAllForStory(scopeId);
          const visibleIds = visibilityData?.visible.get(entityType);
          const rows = visibleIds
            ? allRows.filter((row) => visibleIds.has(String(row.id)))
            : allRows;
          if (rows.length > 0) {
            revealedRows[entityType] = rows as unknown as Record<string, unknown>[];
          }
        }
        if (Object.keys(revealedRows).length === 0) revealedRows = undefined;
      }
      return {
        publicFavorites,
        favoritesFingerprint,
        capabilities: snapshot,
        revealedRows,
      };
    },
  };
}
