import type { CreateStoryUpdate, DeleteStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { StaleVersionError } from '@keres/charon';
import type { z } from 'zod';
import { db, type CompatibleDb } from '@/db';
import { clampOperationTime, duplicateOf, SyncConflictError } from './SyncConflictError';
import {
  SyncEntityHandlerCore,
  type SyncStoredEntityFor,
  type SyncWriteContext,
} from './SyncEntityHandlerCore';
import {
  assertNoImmutableFieldWrites as assertNoImmutableFieldWritesTo,
  keepOnlyProvidedKeys as keepOnlyProvidedKeysIn,
  stripImmutableFields as stripImmutableFieldsFrom,
} from './SyncPayloadSanitization';
import {
  assertEntityInStory as assertEntityInStoryIn,
  assertItemInStory as assertItemInStoryIn,
  assertSceneAlive as assertSceneAliveIn,
} from './SyncReferenceGuards';

export { clampOperationTime, duplicateOf, SyncConflictError } from './SyncConflictError';
export type {
  SyncEntity,
  SyncEntityHandler,
  SyncEntityMutationPolicyContext,
  SyncEntityRow,
  SyncOperationPolicyContext,
  SyncPayload,
  SyncStoredEntity,
  SyncStoredEntityFor,
  SyncWriteContext,
} from './SyncEntityHandlerCore';

/**
 * The mutation skeletons every database-backed entity sync handler shares: guarded create,
 * update and tombstone over the read core in `SyncEntityHandlerCore`. Concrete handlers fill
 * in their create rules and any entity-specific validation or access policy.
 */
export abstract class BaseSyncEntityHandler<
  CreateType extends z.ZodType<Record<string, unknown>>,
  UpdateType extends z.ZodType<Record<string, unknown>>,
> extends SyncEntityHandlerCore<CreateType, UpdateType> {
  /**
   * The create skeleton every handler shares: parse the data with the create schema, run the
   * handler's own checks (`validate`: related entities, natural-key twins, ceilings), refuse a
   * second row with the same id, then insert the row `values` builds plus the stamps and
   * tombstone fields every synced table carries. Handlers whose create does not fit (the Story
   * itself, whose stamps and owner the server sets) keep their own.
   *
   * `duplicateIdCheck` is off only where a handler never had it (its insert relies on the
   * primary key); `duplicateFirst` keeps the older handlers' order, id check before `validate`.
   * `stampFromOperationTime` stamps the row with the client's operation time instead of the
   * server's clock (Comment/Favorite, whose rows are accepted as the client timed them).
   */
  protected async insertCreatedRow(
    update: CreateStoryUpdate,
    ctx: SyncWriteContext,
    options: {
      validate?: (data: z.infer<CreateType>, ctx: SyncWriteContext) => Promise<void>;
      values: (
        data: z.infer<CreateType>,
      ) => Record<string, unknown> | Promise<Record<string, unknown>>;
      duplicateIdCheck?: boolean;
      duplicateFirst?: boolean;
      stampFromOperationTime?: boolean;
    },
  ): Promise<void> {
    const { database = db } = ctx;
    const data = this.createSchema.parse(update.data);
    const checkDuplicateId = async () => {
      if (options.duplicateIdCheck === false) return;
      const existing = await this.findById(update.id!, database);
      if (existing) {
        throw duplicateOf(
          existing,
          `Conflict: ${this.entityName} with ID ${update.id} already exists.`,
        );
      }
    };
    if (options.duplicateFirst) await checkDuplicateId();
    await options.validate?.(data, ctx);
    if (!options.duplicateFirst) await checkDuplicateId();

    const stamp = options.stampFromOperationTime
      ? this.parseOperationTime(update.operationTime)
      : new Date();
    await database.insert(this.table).values({
      [this.idColumnName]: update.id!,
      ...(await options.values(data)),
      [this.versionColumnName]: 1,
      createdAt: stamp,
      updatedAt: stamp,
      ...(this.isDeletedColumnName ? { [this.isDeletedColumnName]: false } : {}),
      ...(this.deletedAtColumnName ? { [this.deletedAtColumnName]: null } : {}),
    } as never);
  }
  async update(
    update: UpdateStoryUpdate,
    currentEntity: SyncStoredEntityFor<CreateType>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    await this.applyUpdate(update, currentEntity, ctx);
  }

  /**
   * The update skeleton most handlers share: parse the changes, run the handler's reference
   * checks on them (`validate`, with the stored row in reach for fallbacks), then apply. The
   * parse happens here and again inside `applyUpdate`, exactly as the overrides did by hand;
   * handlers that rewrite the changes themselves (immutable keys, ownership strips) keep
   * their own `update` and call `super.update`.
   */
  protected async updateWithReferenceCheck(
    update: UpdateStoryUpdate,
    currentEntity: SyncStoredEntityFor<CreateType>,
    ctx: SyncWriteContext,
    validate: (changes: z.infer<UpdateType>, ctx: SyncWriteContext) => Promise<void>,
  ): Promise<void> {
    const changes = this.updateSchema.parse(update.changes);
    await validate(changes, ctx);
    await this.applyUpdate(update, currentEntity, ctx);
  }

  protected async applyUpdate(
    update: UpdateStoryUpdate,
    currentEntity: SyncStoredEntityFor<CreateType>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    const { database = db } = ctx;
    // `isDeleted`/`deletedAt` are handled outside validation because they are not an ordinary field edit:
    // they are the *restoration* of a deleted entity. Extracting them before validating avoids depending on
    // every entity schema accepting those fields.
    const incomingChanges: Record<string, unknown> = { ...update.changes };
    for (const field of this.fixedFields) delete incomingChanges[field];
    const restoreRequested = incomingChanges.isDeleted === false;
    delete incomingChanges.isDeleted;
    delete incomingChanges.deletedAt;

    this.assertNoImmutableFieldWrites(incomingChanges);

    const isDeletedOnServer = !!(
      this.isDeletedColumnName && currentEntity[this.isDeletedColumnName]
    );
    if (isDeletedOnServer && !restoreRequested) {
      // The entity was deleted here while the client was editing it offline. Applying the edit silently
      // would write the user's work into a row nobody else sees, so we hand the case back for them to decide
      // (restore, or accept the deletion).
      throw new SyncConflictError(
        'deleted_on_server',
        `Conflict: ${this.entityName} ${update.id} was deleted on the server.`,
        {
          clientVersion: update.changes.version,
          serverVersion: this.readVersion(currentEntity),
        },
      );
    }

    this.checkVersionConflict(update.changes.version, this.readVersion(currentEntity), update.id!);

    const validatedChanges: z.infer<UpdateType> = this.updateSchema.parse(incomingChanges);
    this.stripImmutableFields(validatedChanges as Record<string, unknown>);
    this.keepOnlyProvidedKeys(validatedChanges as Record<string, unknown>, incomingChanges);

    const clientOperationTime = this.parseOperationTime(update.operationTime);

    const changes: Record<string, unknown> = {
      ...validatedChanges,
      updatedAt: clientOperationTime, // Use client's operationTime for updatedAt
    };

    if (restoreRequested && this.isDeletedColumnName && this.deletedAtColumnName) {
      changes[this.isDeletedColumnName] = false;
      changes[this.deletedAtColumnName] = null;
    }

    // The `checkVersionConflict` above only compares against the version this request read
    // before its transaction started - it can't see a second transaction that reads the same
    // base version and commits first. The guarded write closes that gap: inside the push
    // transaction (which holds the story lock) the store re-reads the row and refuses a stale
    // base, so the loser conflicts instead of silently overwriting the winner.
    try {
      await this.mechanics.applyGuardedWrite(
        {
          id: update.id!,
          expectedVersion: this.readVersion(currentEntity),
          changes,
        },
        this.asUnitOfWork(database),
      );
    } catch (error) {
      if (!(error instanceof StaleVersionError)) throw error;
      throw new SyncConflictError(
        'version_conflict',
        `Conflict: ${this.entityName} ${update.id} was modified concurrently.`,
        {
          clientVersion: update.changes.version,
          serverVersion: this.readVersion(currentEntity),
        },
      );
    }
  }
  async delete(
    update: DeleteStoryUpdate,
    currentEntity: SyncStoredEntityFor<CreateType>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    await this.applyDelete(update, currentEntity, ctx);
  }

  /** Runs `check`, then tombstones: the delete skeleton for handlers whose delete is gated. */
  protected async deleteWithReferenceCheck(
    update: DeleteStoryUpdate,
    currentEntity: SyncStoredEntityFor<CreateType>,
    ctx: SyncWriteContext,
    check: (ctx: SyncWriteContext) => Promise<void>,
  ): Promise<void> {
    await check(ctx);
    await this.applyDelete(update, currentEntity, ctx);
  }

  protected async applyDelete(
    update: DeleteStoryUpdate,
    currentEntity: SyncStoredEntityFor<CreateType>,
    ctx: SyncWriteContext,
  ): Promise<void> {
    const { database = db } = ctx;
    if (!this.isDeletedColumnName || !this.deletedAtColumnName) {
      throw new Error(
        `Delete not supported for entity ${this.entityName}: missing isDeletedColumnName or deletedAtColumnName.`,
      );
    }

    if (currentEntity[this.isDeletedColumnName]) {
      // It is already deleted: resending the same deletion (because the previous response was lost, for
      // instance) is not a conflict, it is the operation having already taken effect.
      return;
    }

    this.checkVersionConflict(update.version!, this.readVersion(currentEntity), update.id!);

    const clientOperationTime = this.parseOperationTime(update.operationTime);

    try {
      await this.mechanics.applyTombstone(
        {
          id: update.id!,
          expectedVersion: this.readVersion(currentEntity),
          at: clientOperationTime.toISOString(),
          extraChanges: { updatedAt: clientOperationTime },
        },
        this.asUnitOfWork(database),
      );
    } catch (error) {
      if (!(error instanceof StaleVersionError)) throw error;
      throw new SyncConflictError(
        'version_conflict',
        `Conflict: ${this.entityName} ${update.id} was modified concurrently.`,
        {
          clientVersion: update.version,
          serverVersion: this.readVersion(currentEntity),
        },
      );
    }
  }
  /** The client's operation time, never later than the server's clock (see `clampOperationTime`). */
  protected parseOperationTime(operationTime: string | undefined): Date {
    return new Date(clampOperationTime(operationTime) ?? Date.now());
  }

  private readVersion(entity: Record<string, unknown>): number {
    const version = entity[this.versionColumnName];
    if (typeof version !== 'number') {
      throw new Error(`Invalid persisted version for ${this.entityName}.`);
    }
    return version;
  }
  /**
   * Optimistic concurrency control: the operation is only accepted if the client built it on the version
   * the server holds right now.
   *
   * The comparison is equality, not `<`. With no version the server refuses: last-write-wins let a
   * tampered-with client overwrite any concurrent edit.
   */
  protected checkVersionConflict(
    clientVersion: number | undefined,
    serverVersion: number,
    entityId: string,
  ): void {
    if (clientVersion === undefined || clientVersion === null) {
      throw new SyncConflictError(
        'validation',
        `Conflict: ${this.entityName} ${entityId} is missing a base version.`,
      );
    }

    try {
      this.mechanics.assertBaseVersion(entityId, clientVersion, serverVersion);
    } catch (error) {
      if (!(error instanceof StaleVersionError)) throw error;
      throw new SyncConflictError(
        'version_conflict',
        `Conflict: ${this.entityName} ${entityId} is outdated. Client base version ${clientVersion} != server version ${serverVersion}.`,
        { clientVersion, serverVersion },
      );
    }
  }
  protected assertNoImmutableFieldWrites(changes: Record<string, unknown>): void {
    assertNoImmutableFieldWritesTo(this.entityName, changes);
  }

  protected keepOnlyProvidedKeys(
    parsed: Record<string, unknown>,
    provided: Record<string, unknown>,
  ): void {
    keepOnlyProvidedKeysIn(parsed, provided);
  }

  protected async assertEntityInStory(
    entityType: string,
    entityId: string,
    storyId: string,
    database: CompatibleDb = db,
  ): Promise<void> {
    await assertEntityInStoryIn(entityType, entityId, storyId, database);
  }

  protected async assertItemInStory(
    storyId: string,
    itemId: string,
    database: CompatibleDb = db,
  ): Promise<void> {
    await assertItemInStoryIn(storyId, itemId, database);
  }

  protected async assertSceneAlive(
    storyId: string,
    sceneId: string,
    database: CompatibleDb,
    linkName: string,
  ): Promise<void> {
    await assertSceneAliveIn(storyId, sceneId, database, linkName);
  }

  protected stripImmutableFields(changes: Record<string, unknown>): void {
    stripImmutableFieldsFrom(changes);
  }
}
