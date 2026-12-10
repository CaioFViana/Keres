import type { CreateStoryUpdate, DeleteStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import type { AppDrizzleClient, AppDrizzleTransaction } from '@/src/db';

/**
 * Contract every entity's pull-path handler implements (see `registerClientSyncHandlers`).
 *
 * The sync engine calls `applyCreate`/`applyUpdate`/`applyDelete` with remote operations
 * already stripped of local bookkeeping (`protectRemoteUpdate`); handlers translate them
 * into Drizzle writes via `toEntityColumns`. The database handle arrives later through
 * `setDb`, because the engine is constructed before the database is bound.
 */
export interface ClientSyncEntityHandler {
  entityName: string;
  /**
   * Local-only columns a remote payload must never overwrite for this entity, beyond the common
   * set. The registry folds them into the entity definition.
   */
  protectedFields?: readonly string[];
  /**
   * Binds the database handle. The pull holds a transaction across each remote operation's
   * apply and record steps, so it briefly rebinds the handler to that transaction (and back);
   * both shapes expose the same query surface.
   */
  setDb(dbInstance: AppDrizzleClient | AppDrizzleTransaction): void;
  /**
   * `storyId` is the active *story* id at every call site (`SyncPull`), never an entity id.
   * A handler that reads nothing from it leaves the parameter out.
   */
  applyCreate(update: CreateStoryUpdate, storyId: string): Promise<void>;
  applyUpdate(update: UpdateStoryUpdate, storyId: string): Promise<void>;
  applyDelete(update: DeleteStoryUpdate, storyId: string): Promise<void>;
  /** Local read used to detect already-applied creates and to snapshot favorites. */
  getById(id: string): Promise<unknown>;
}
