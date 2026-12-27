import { useEffect, useMemo, useState } from 'react';
import { useDrizzle } from '@/src/db';
import { createUserProfileService } from '@/src/services/social/UserProfileService';
import type { ResolvedUserProfile } from './useUserProfileResolver';
import { useUserProfileResolver } from './useUserProfileResolver';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';

/** Resolves author profiles for a story's comments, using that story's server when needed. */
export function useAuthorProfiles(
  storyId: string | undefined,
  userIds: readonly string[],
  enabled = true,
): Record<string, ResolvedUserProfile> {
  const db = useDrizzle();
  const userProfileService = useMemo(() => createUserProfileService(db), [db]);
  const resolveProfile = useUserProfileResolver();
  const [profiles, setProfiles] = useState<Record<string, ResolvedUserProfile>>({});
  const idsKey = [...userIds].sort().join(',');

  const [prevEnabled, setPrevEnabled] = useState(enabled);
  const [prevStoryId, setPrevStoryId] = useState(storyId);
  const [prevIdsKey, setPrevIdsKey] = useState(idsKey);
  if (enabled !== prevEnabled || storyId !== prevStoryId || idsKey !== prevIdsKey) {
    setPrevEnabled(enabled);
    setPrevStoryId(storyId);
    setPrevIdsKey(idsKey);
    if (enabled && (!storyId || !idsKey)) {
      setProfiles({});
    }
  }

  useEffect(() => {
    if (!enabled || !storyId || !idsKey) {
      return;
    }
    let cancelled = false;
    fireAndLog(
      (async () => {
        const storyServer = await userProfileService.getServerForStory(storyId);
        const uniqueIds = idsKey ? idsKey.split(',') : [];
        const resolved = await Promise.all(
          uniqueIds.map((userId) => resolveProfile(userId, storyServer)),
        );
        if (!cancelled) {
          setProfiles(Object.fromEntries(resolved.map((profile) => [profile.id, profile])));
        }
      })(),
      'useAuthorProfiles',
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, idsKey, resolveProfile, storyId, userProfileService]);

  return profiles;
}
