import type { CompatibleDb } from '@/db';
import type { SyncEntityHandler } from '@/services/entity-sync-handlers/BaseSyncEntityHandler';
import { tierEnforcementService } from '@/services/tiers/TierEnforcementService';

/**
 * Refuses a row that a create, or a restore of a deleted row, would bring into a plan's count: a story against
 * the story ceiling, an entity against the entity ceilings (a type no plan counts is never refused there), a
 * comment against its own cap on the story. `none` is held to nothing. `database`, when the push gives its
 * transaction, is where the entity ceilings count (and lock the payer) - inside the creation itself.
 */
export async function assertPlanRoomFor(
  handler: Pick<SyncEntityHandler, 'tierLimitScope'>,
  entity: string,
  userId: string,
  storyId: string,
  database?: CompatibleDb,
): Promise<void> {
  if (handler.tierLimitScope === 'story') {
    await tierEnforcementService.assertCanCreateStory(userId);
  } else if (handler.tierLimitScope === 'entity') {
    await tierEnforcementService.assertCanCreateEntity(userId, storyId, entity, database);
  } else if (handler.tierLimitScope === 'comment') {
    await tierEnforcementService.assertCanCreateComment(userId, storyId);
  }
}
