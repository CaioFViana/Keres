import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StoryRole, StoryRoleGrants } from '@keres/shared';
import { useDrizzle } from '@/src/db';
import type { ServerSelect } from '@/src/db/schema';
import { createServerService } from '@/src/services/servers/ServerService';
import {
  storyPermissionApi,
  type StoryCollaborator,
} from '@/src/services/social/StoryPermissionService';
import { useStoryStore } from '@/src/state/story/storyStore';
import { logger } from '@/src/utils/logging/logger';

/**
 * The story's custom roles and who carries them, read from the server the story is linked to
 * (role definitions are never stored locally). Resolves the linked server from the story's
 * `serverId`, then loads roles and collaborators together: the list screen needs the counts,
 * the detail screen the membership. Mutations go through the same API and reload.
 */
export function useStoryRoles(storyId: string | undefined) {
  const drizzleDb = useDrizzle();
  const serverService = useMemo(() => createServerService(drizzleDb), [drizzleDb]);
  const selectedStory = useStoryStore((state) => state.selectedStory);
  const linkedServerId = selectedStory?.serverId ?? null;

  const [server, setServer] = useState<ServerSelect | null>(null);
  const [roles, setRoles] = useState<StoryRole[] | null>(null);
  const [collaborators, setCollaborators] = useState<StoryCollaborator[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const mountedRef = useRef(true);
  const hasLoadedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const servers = await serverService.getAllServers();
        const linked = servers.find((candidate) => candidate.id === linkedServerId) ?? null;
        if (cancelled) return;
        setServer(linked);
        setLoadFailed(false);
        if (!linked || !storyId) {
          setRoles([]);
          setCollaborators([]);
          setLoading(false);
          hasLoadedRef.current = true;
          return;
        }
        const [roleList, collaboratorList] = await Promise.all([
          storyPermissionApi.listRoles(linked, storyId),
          storyPermissionApi.getCollaborators(linked, storyId),
        ]);
        if (cancelled) return;
        setLoadFailed(false);
        setRoles(roleList);
        setCollaborators(collaboratorList);
        setLoading(false);
        hasLoadedRef.current = true;
      } catch (err) {
        if (cancelled) return;
        logger.error('Failed to load story roles:', err);
        setLoadFailed(true);
        setLoading(false);
        hasLoadedRef.current = true;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storyId, linkedServerId, serverService, refreshTick]);

  const refresh = useCallback(() => {
    setLoading(true);
    setLoadFailed(false);
    setRefreshTick((tick) => tick + 1);
  }, []);

  // Stack screens stay mounted: returning from the form after a save must show the change
  // without leaving and re-entering. Refocus reloads silently once a load has completed - no
  // spinner over the list the person is looking at, and no double load on first mount.
  useFocusEffect(
    useCallback(() => {
      if (hasLoadedRef.current) setRefreshTick((tick) => tick + 1);
    }, []),
  );

  const createRole = useCallback(
    async (name: string, grants: StoryRoleGrants): Promise<StoryRole> => {
      if (!server || !storyId) throw new Error('Story is not linked to a server.');
      const created = await storyPermissionApi.createRole(server, storyId, name, grants);
      if (mountedRef.current) refresh();
      return created;
    },
    [server, storyId, refresh],
  );

  const updateRole = useCallback(
    async (
      roleId: string,
      changes: { name?: string; grants?: StoryRoleGrants; version?: number },
    ): Promise<StoryRole> => {
      if (!server || !storyId) throw new Error('Story is not linked to a server.');
      const updated = await storyPermissionApi.updateRole(server, storyId, roleId, changes);
      if (mountedRef.current) refresh();
      return updated;
    },
    [server, storyId, refresh],
  );

  const deleteRole = useCallback(
    async (roleId: string): Promise<void> => {
      if (!server || !storyId) throw new Error('Story is not linked to a server.');
      await storyPermissionApi.deleteRole(server, storyId, roleId);
      if (mountedRef.current) refresh();
    },
    [server, storyId, refresh],
  );

  /** Collaborators carrying `roleId` (everybody, when omitted). */
  const membersOfRole = useCallback(
    (roleId?: string) =>
      (collaborators ?? []).filter((collaborator) =>
        roleId === undefined ? true : collaborator.roleId === roleId,
      ),
    [collaborators],
  );

  return {
    server,
    linked: server !== null,
    roles: roles ?? [],
    collaborators: collaborators ?? [],
    loading,
    loadFailed,
    refresh,
    createRole,
    updateRole,
    deleteRole,
    membersOfRole,
  };
}
