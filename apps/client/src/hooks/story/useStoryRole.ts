import type { EffectiveStoryRole, StoryCapabilities } from '@keres/shared';
import { useCallback, useEffect, useState } from 'react';
import { useDrizzle } from '@/src/db';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import { useEntityInitialLoad } from '@/src/hooks/lists/useEntityRefreshLifecycle';
import { logger } from '@/src/utils/logging/logger';

/**
 * The current user's effective role on a story, kept fresh from `stories.myRole` (set the
 * moment a server-linked local row is created - see `StoryService.importFullStory` and
 * `SyncEngineService.uploadNewStoryToServer` - and refreshed on every sync pull thereafter).
 * A story with no `serverId` has never been linked to a server and can't have collaborators,
 * so it's always treated as owned.
 *
 * `canEdit` only allows a *positively known* `'owner'`/`'writer'` role - a server-linked story
 * whose role hasn't resolved yet (`myRole` still null) is treated as NOT editable rather than
 * defaulting to owner. The old fail-open default let a reader edit for as long as their local
 * copy hadn't completed a sync cycle, since "unknown" was silently treated as "owner".
 *
 * `canManageStoryPolicy` is stricter: only the owner may change story identity/policy (`type`,
 * `favoriteBehavior`, `allowReaderComments`) or delete/unlink the story. Writers keep content
 * editing; those fields are locked both here and in `StoryService`.
 */
export function useStoryRole(storyId: string | undefined | null): {
  role: EffectiveStoryRole | null;
  canEdit: boolean;
  canManageStoryPolicy: boolean;
  loading: boolean;
  /** The last capability snapshot a pull carried; null on a pre-7 server or local story. */
  capabilities: StoryCapabilities | null;
  /** Per-type gate mirroring the server's grants; falls back to `canEdit` without a snapshot. */
  canEditEntity: (entityType: string) => boolean;
  /** Per-type read gate (instance allowlists need the id); falls back to having any role. */
  canReadEntity: (entityType: string, entityId?: string) => boolean;
} {
  const drizzleDb = useDrizzle();
  const [role, setRole] = useState<EffectiveStoryRole | null>(null);
  const [capabilities, setCapabilities] = useState<StoryCapabilities | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchRole = useCallback(async () => {
    if (!storyId) {
      setRole(null);
      setCapabilities(null);
      setLoading(false);
      return;
    }
    try {
      const story = await drizzleDb.query.stories.findFirst({
        where: (stories, { eq }) => eq(stories.id, storyId),
        columns: { myRole: true, serverId: true, capabilities: true },
      });
      setRole(!story?.serverId ? 'owner' : (story.myRole ?? null));
      setCapabilities(!story?.serverId ? null : (story.capabilities ?? null));
    } catch (error) {
      logger.error(`Failed to load story role for ${storyId}:`, error);
      setRole(null);
    } finally {
      setLoading(false);
    }
  }, [drizzleDb, storyId]);

  useEntityInitialLoad(fetchRole);

  useEffect(() => {
    entityEventEmitter.on('scope_role_changed', fetchRole);
    return () => {
      entityEventEmitter.off('scope_role_changed', fetchRole);
    };
  }, [fetchRole]);

  // A custom role degrades to `reader` in the legacy word, so the tier alone would hide every
  // create affordance from someone the snapshot lets write. Any writable grant reopens the
  // generic affordances; per-entity gates (`canEditEntity`, the service guards) stay precise.
  const canEdit =
    role === 'owner' ||
    role === 'writer' ||
    (capabilities !== null &&
      Object.entries(capabilities.write).some(
        ([entityType, allowed]) => allowed && entityType !== 'Favorite' && entityType !== 'Comment',
      ));
  const canEditEntity = useCallback(
    (entityType: string) => {
      if (!capabilities) return canEdit;
      const grant = capabilities.write[entityType];
      return grant !== undefined ? grant : canEdit;
    },
    [capabilities, canEdit],
  );
  const canReadEntity = useCallback(
    (entityType: string, entityId?: string) => {
      if (!capabilities) return role !== null;
      const grant = capabilities.read[entityType];
      if (grant === undefined || grant === 'all' || grant === 'own') return role !== null;
      if (grant === 'none') return false;
      return entityId !== undefined && grant.includes(entityId);
    },
    [capabilities, role],
  );

  return {
    role,
    canEdit,
    canManageStoryPolicy: role === 'owner',
    loading,
    capabilities,
    canEditEntity,
    canReadEntity,
  };
}
