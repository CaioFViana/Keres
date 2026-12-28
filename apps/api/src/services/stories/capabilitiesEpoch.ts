import { eq, sql } from 'drizzle-orm';
import { db, type CompatibleDb } from '@/db';
import { stories } from '@/db/schema';

/**
 * Bumps a story's capabilities epoch — the monotonic counter the sync policy port resolves
 * as every member's snapshot `epoch`. Clients compare it by equality: a new value means
 * "your grants may have changed", which is what makes them purge newly hidden rows and ask
 * the server to reveal newly visible ones. Call it inside (or right after) every mutation
 * that can change a member's effective grants: role definitions, assignments, revocations.
 * Bumping when nothing actually changed for a given member is harmless — the reveal and
 * purge paths both re-check the snapshot content they already hold.
 */
export async function bumpCapabilitiesEpoch(
  storyId: string,
  executor: CompatibleDb = db,
): Promise<void> {
  await executor
    .update(stories)
    .set({ capabilitiesEpoch: sql`${stories.capabilitiesEpoch} + 1` })
    .where(eq(stories.id, storyId));
}
