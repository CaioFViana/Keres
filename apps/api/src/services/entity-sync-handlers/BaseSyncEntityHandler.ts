import type {
  CreateStoryUpdate,
  DeleteStoryUpdate,
  EffectiveStoryRole,
  StoryUpdate,
  SyncConflictReason,
  UpdateStoryUpdate,
} from '@keres/shared';
import {
  getSimpleDisplayName,
  omitSyncImmutableFields,
  SYNC_CLIENT_IMMUTABLE_FIELD_SET,
} from '@keres/shared';
import { StaleVersionError, type EntityStore, type UnitOfWork } from '@keres/charon';
import { createEntityMechanics, type EntityMechanics } from '@keres/charon/server';
import { and, count, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { db, type CompatibleDb } from '@/db';
import { createSyncAdapter } from '@/db/chooseDB';
import { items, scenes } from '@/db/schema';
import { getApiEntityTable } from '@/services/entity-sync-handlers/ApiEntityTableRegistry';
import { syncValuesMatch } from './syncValueComparison';

/**
 * Shared API implementation for database-backed entity sync handlers. It provides generic OCC,
 * tombstone, validation, lookup, and log-payload behavior; concrete handlers own their table's
 * creation rules and any entity-specific access policy exposed to SyncPushService.
 */

/**
 * Who is writing and into which story, for the handler methods that write. `database` is the transaction the
 * push opened; without one a handler writes on the shared connection.
 */
export type SyncWriteContext = {
  userId: string;
  storyId: string;
  database?: CompatibleDb;
};

/** Policy context supplied by the protocol coordinator, not by the database-backed entity itself. */
export type SyncOperationPolicyContext = {
  userId: string;
  storyId: string;
  role: EffectiveStoryRole;
  allowReaderComments: boolean;
  update: StoryUpdate;
};

/**
 * Minimal, verified shape shared by every persisted entity that participates in synchronization.
 * Entity-specific handlers may refine it after their own schema validation.
 */
export type SyncEntity = Record<string, unknown> & {
  version: number;
};

export type SyncStoredEntity<T extends Record<string, unknown>> = T &
  Record<string, unknown> & {
    id: string;
    version: number;
    storyId?: string | null;
    createdAt: Date;
    updatedAt: Date;
    isDeleted: boolean;
    deletedAt: Date | null;
  };

export type SyncStoredEntityFor<T extends z.ZodType<Record<string, unknown>>> = SyncStoredEntity<
  z.output<T>
>;

/**
 * Temporary bridge for rows read through Drizzle's runtime table registry. The registry selects a
 * table by string, so it cannot expose a table-specific row type yet; keep that escape hatch in
 * one place instead of leaking `any` through every protocol method.
 */
export type SyncEntityRow = SyncEntity;

/** Payloads cross a schema-validation boundary, so unknown values are intentional here. */
export type SyncPayload = Record<string, unknown>;

export type SyncEntityMutationPolicyContext = SyncOperationPolicyContext & {
  currentEntity: SyncEntityRow;
};

/**
 * Refusal of an operation the *user* can resolve, as opposed to a programming or infrastructure error.
 *
 * It exists so `SyncService` can tell the two apart: a conflict goes back to the client described in
 * the push's response (which then opens the resolution screen), and not as a 500 that takes the whole
 * batch down and tells the client nothing about what to do.
 */
export class SyncConflictError extends Error {
  readonly reason: SyncConflictReason;
  readonly clientVersion?: number;
  readonly serverVersion?: number;
  /** For `duplicate`: the live row the operation would duplicate, returned as `serverEntity`. */
  readonly existing?: SyncEntityRow;

  constructor(
    reason: SyncConflictReason,
    message: string,
    versions?: { clientVersion?: number; serverVersion?: number; existing?: SyncEntityRow },
  ) {
    super(message);
    this.name = 'SyncConflictError';
    this.reason = reason;
    this.clientVersion = versions?.clientVersion;
    this.serverVersion = versions?.serverVersion;
    this.existing = versions?.existing;
  }
}

/**
 * The refusal of an operation naming what a live row of another id already is (see the shared
 * `duplicate` reason): the client folds its row into `existing`.
 */
export function duplicateOf(existing: SyncEntityRow, message: string): SyncConflictError {
  return new SyncConflictError('duplicate', message, {
    existing,
    serverVersion: typeof existing.version === 'number' ? existing.version : undefined,
  });
}

/**
 * A client clock running ahead must never place an operation after the server's own "now" - but
 * it must not cost the operation either. Refusing it (the previous behaviour) turned every edit of
 * a device whose clock drifted a couple of seconds into a `validation` conflict, and a refused
 * create resolves by discarding the user's work. Clamping keeps history free of future
 * timestamps while the edit itself goes through. A malformed value is still a refusal: no client
 * of ours sends one, so it is corruption or tampering, not drift.
 */
export function clampOperationTime(
  operationTime: string | undefined,
  nowMs: number = Date.now(),
): string | undefined {
  if (!operationTime) return undefined;
  const timestamp = new Date(operationTime).getTime();
  if (Number.isNaN(timestamp)) {
    throw new SyncConflictError('validation', `Operation time ${operationTime} is invalid.`);
  }
  return timestamp > nowMs ? new Date(nowMs).toISOString() : operationTime;
}

export interface SyncEntityHandler {
  entityName: string;
  /** Fields naming what a row is; two live rows never share them (see `findLiveTwin`). */
  readonly naturalKey: readonly string[];
  findById(id: string, database?: CompatibleDb): Promise<SyncEntityRow | undefined>;
  /**
   * The live row of another id that is what `row` would be - the same tag name, the same pair of
   * related characters - or undefined. An operation making `row` so is refused `duplicate`.
   */
  findLiveTwin(
    storyId: string,
    row: SyncEntityRow,
    database?: CompatibleDb,
  ): Promise<SyncEntityRow | undefined>;
  findByIdOrThrow(id: string, database?: CompatibleDb): Promise<SyncEntityRow>;
  create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void>;
  update(
    update: UpdateStoryUpdate,
    currentEntity: SyncEntityRow,
    ctx: SyncWriteContext,
  ): Promise<void>;
  delete(
    update: DeleteStoryUpdate,
    currentEntity: SyncEntityRow,
    ctx: SyncWriteContext,
  ): Promise<void>;
  checkOwnership(entity: SyncEntityRow, userId: string): boolean;
  checkBelongsToStory(entity: SyncEntityRow, storyId: string): boolean;
  /** The payload the log should relay: what was written, not the client's raw JSON. */
  sanitizePayloadForLog(update: StoryUpdate, actingUserId: string): SyncPayload;
  /** A resent create: does the sanitised payload describe the same row that already exists? */
  createPayloadMatches(existing: SyncPayload, incomingData: SyncPayload): boolean;
  /** Whether this row is already a tombstone, so a retried delete reports idempotent success. */
  isDeletedRow(entity: SyncEntityRow): boolean;
  /** Counts non-deleted rows of this entity in the given stories. Used by TierEnforcementService. */
  countForStoryIds(storyIds: string[], database?: CompatibleDb): Promise<number>;
  /**
   * This entity's live-row count over the given stories as one `SELECT COUNT(*) AS c` fragment,
   * for the tier service to UNION into a single grouped count; `null` when the entity has no
   * story column to count by.
   */
  countEntitiesFragment(storyIds: string[]): SQL | null;
  allowsReaderWrite(context: SyncOperationPolicyContext): boolean;
  assertOperationAllowed(context: SyncOperationPolicyContext): void;
  assertEntityMutationAllowed(context: SyncEntityMutationPolicyContext): void;
  prepareDelete(
    context: SyncEntityMutationPolicyContext,
    update: DeleteStoryUpdate,
  ): DeleteStoryUpdate;
  /** Which plan ceiling a create (or restore) is held to: see `assertPlanRoomFor` in SyncPushService. */
  tierLimitScope: 'story' | 'entity' | 'comment' | 'none';
  /** Deleted rows (tombstones), optionally restricted to one story. Used by AdminRecoveryService. */
  findDeleted(
    storyId?: string,
    database?: CompatibleDb,
  ): Promise<
    Array<{
      id: string;
      storyId: string | null;
      deletedAt: Date | null;
      version: number;
      name: string | null;
      /** The raw row, for composite enrichment in AdminRecoveryService (it does not go in the HTTP response). */
      row: Record<string, unknown>;
    }>
  >;
}

export abstract class BaseSyncEntityHandler<
  CreateType extends z.ZodType<Record<string, unknown>>,
  UpdateType extends z.ZodType<Record<string, unknown>>,
> implements SyncEntityHandler
{
  abstract entityName: string;
  tierLimitScope: 'story' | 'entity' | 'comment' | 'none' = 'entity';
  /**
   * Fields naming what a row is (a tag's name, a pair of related characters, one entity's value
   * for one field). Two devices can make the same thing offline; the second is refused as a
   * `duplicate` of the first, which the client folds its row into. Empty: every row is its own.
   */
  readonly naturalKey: readonly string[] = [];
  /**
   * Fields set once by the create and never by an update (the links a create validated). An
   * update carrying them is neither written nor relayed: logged, other devices would apply a change
   * the server itself refused.
   */
  protected fixedFields: readonly string[] = [];
  protected idColumnName: string;
  protected storyIdColumnName?: string;
  protected userIdColumnName?: string;
  protected versionColumnName: string;
  protected isDeletedColumnName?: string;
  protected deletedAtColumnName?: string;
  protected createSchema: CreateType;
  protected updateSchema: UpdateType;

  /** The API entity-table registry is the sole mapping from a domain entity to host persistence. */
  protected get table() {
    const table = getApiEntityTable(this.entityName);
    if (!table) {
      throw new Error(`No table registered for sync entity '${this.entityName}'.`);
    }
    return table;
  }

  private column(name: string) {
    return this.table[name];
  }

  private mechanicsCache: EntityMechanics<SyncEntityRow> | undefined;

  /**
   * The generic OCC/tombstone/lookup mechanics from `@keres/charon`, over this entity's adapter
   * store. Built lazily from the dialect adapter `chooseDB` binds (its natural key is this
   * handler's own declaration) and cached per handler instance.
   */
  protected get mechanics(): EntityMechanics<SyncEntityRow> {
    // An unregistered entity keeps the host's plain error, not the adapter's missing-table one.
    void this.table;
    this.mechanicsCache ??= createEntityMechanics<SyncEntityRow>(
      createSyncAdapter({ [this.entityName]: this.naturalKey }).entityStore(
        this.entityName,
      ) as EntityStore<SyncEntityRow>,
    );
    return this.mechanicsCache;
  }

  /** The caller's transaction handle as the mechanics' unit of work. */
  protected asUnitOfWork(database?: CompatibleDb): UnitOfWork | undefined {
    return database as unknown as UnitOfWork | undefined;
  }

  constructor(
    idColumnName: string,
    versionColumnName: string,
    createSchema: CreateType,
    updateSchema: UpdateType,
    options?: {
      storyIdColumnName?: string;
      userIdColumnName?: string;
      isDeletedColumnName?: string;
      deletedAtColumnName?: string;
    },
  ) {
    this.idColumnName = idColumnName;
    this.versionColumnName = versionColumnName;
    this.createSchema = createSchema;
    this.updateSchema = updateSchema;
    this.storyIdColumnName = options?.storyIdColumnName;
    this.userIdColumnName = options?.userIdColumnName;
    this.isDeletedColumnName = options?.isDeletedColumnName;
    this.deletedAtColumnName = options?.deletedAtColumnName;
  }

  // The runtime table registry cannot infer a row type for a concrete handler. The public
  // `SyncEntityHandler` contract above narrows this value before protocol coordination uses it.
  async findById(
    id: string,
    database: CompatibleDb = db,
  ): Promise<SyncStoredEntityFor<CreateType> | undefined> {
    const row = await this.mechanics.findById(id, this.asUnitOfWork(database));
    return row as SyncStoredEntityFor<CreateType> | undefined;
  }

  async findLiveTwin(
    storyId: string,
    row: SyncEntityRow,
    database: CompatibleDb = db,
  ): Promise<SyncEntityRow | undefined> {
    if (this.naturalKey.length === 0 || !this.storyIdColumnName || !this.isDeletedColumnName) {
      return undefined;
    }
    return this.mechanics.findLiveTwin(storyId, row, this.asUnitOfWork(database));
  }

  async findByIdOrThrow(
    id: string,
    database: CompatibleDb = db,
  ): Promise<SyncStoredEntityFor<CreateType>> {
    const entity = await this.findById(id, database);
    if (!entity) {
      throw new Error(`${this.entityName} ${id} not found.`);
    }
    return entity;
  }

  countEntitiesFragment(storyIds: string[]): SQL | null {
    if (!this.storyIdColumnName || storyIds.length === 0) {
      return null;
    }
    const storyColumn = this.column(this.storyIdColumnName);
    const where = this.isDeletedColumnName
      ? and(inArray(storyColumn, storyIds), eq(this.column(this.isDeletedColumnName), false))
      : inArray(storyColumn, storyIds);
    return sql`SELECT COUNT(*) AS c FROM ${this.table} WHERE ${where}`;
  }

  async countForStoryIds(storyIds: string[], database: CompatibleDb = db): Promise<number> {
    if (!this.storyIdColumnName || storyIds.length === 0) {
      return 0;
    }
    if (this.isDeletedColumnName) {
      return this.mechanics.countForScopes(storyIds, this.asUnitOfWork(database));
    }
    // No tombstone column declared: the store's live count cannot apply, so count plainly.
    const [row] = await database
      .select({ count: count() })
      .from(this.table)
      .where(inArray(this.column(this.storyIdColumnName), storyIds));
    return row?.count ?? 0;
  }

  async findDeleted(
    storyId?: string,
    database: CompatibleDb = db,
  ): Promise<
    Array<{
      id: string;
      storyId: string | null;
      deletedAt: Date | null;
      version: number;
      name: string | null;
      row: Record<string, unknown>;
    }>
  > {
    if (!this.isDeletedColumnName) {
      return [];
    }
    const rows = await this.mechanics.findDeleted(
      this.storyIdColumnName ? storyId : undefined,
      this.asUnitOfWork(database),
    );
    return rows.map((r) => {
      const row = r as Record<string, unknown>;
      const id = row[this.idColumnName];
      const rowStoryId = this.storyIdColumnName ? row[this.storyIdColumnName] : null;
      const deletedAt = this.deletedAtColumnName ? row[this.deletedAtColumnName] : null;
      const version = row[this.versionColumnName];
      if (typeof id !== 'string' || typeof version !== 'number') {
        throw new Error(`Invalid persisted sync row for ${this.entityName}.`);
      }
      return {
        id,
        storyId: typeof rowStoryId === 'string' ? rowStoryId : null,
        deletedAt: deletedAt instanceof Date ? deletedAt : null,
        version,
        name: getSimpleDisplayName(this.entityName, row),
        row,
      };
    });
  }

  /**
   * Whether this row is already a tombstone. The push service reads it before
   * deleting so a retried delete reports idempotent success without appending
   * another log row for a deletion that already took effect.
   */
  isDeletedRow(entity: SyncEntityRow): boolean {
    if (!this.isDeletedColumnName) return false;
    return this.mechanics.isDeletedRow(entity);
  }

  abstract create(update: CreateStoryUpdate, ctx: SyncWriteContext): Promise<void>;

  async update(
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

  checkOwnership(entity: SyncStoredEntityFor<CreateType>, userId: string): boolean {
    if (!this.userIdColumnName) {
      // If there's no userIdColumnName, ownership might not be applicable or checked elsewhere
      return true;
    }
    return entity[this.userIdColumnName] === userId;
  }

  checkBelongsToStory(entity: SyncStoredEntityFor<CreateType>, storyId: string): boolean {
    if (!this.storyIdColumnName) {
      // If there's no storyIdName, it might be a top-level entity like Story itself
      return true;
    }
    return entity[this.storyIdColumnName] === storyId;
  }

  allowsReaderWrite(_context: SyncOperationPolicyContext): boolean {
    return false;
  }

  assertOperationAllowed(_context: SyncOperationPolicyContext): void {}

  assertEntityMutationAllowed(_context: SyncEntityMutationPolicyContext): void {}

  prepareDelete(
    _context: SyncEntityMutationPolicyContext,
    update: DeleteStoryUpdate,
  ): DeleteStoryUpdate {
    return update;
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

  sanitizePayloadForLog(update: StoryUpdate, actingUserId: string): Record<string, unknown> {
    if (update.type === 'create') {
      const parsed = this.createSchema.parse(update.data) as Record<string, unknown>;
      return this.payloadForLog(parsed, actingUserId);
    }
    if (update.type === 'update') {
      const incoming: Record<string, unknown> = { ...(update as UpdateStoryUpdate).changes };
      for (const field of this.fixedFields) delete incoming[field];
      const restoreRequested = incoming.isDeleted === false;
      delete incoming.isDeleted;
      delete incoming.deletedAt;
      const parsed = this.updateSchema.parse(incoming) as Record<string, unknown>;
      this.keepOnlyProvidedKeys(parsed, incoming);
      const payload = this.payloadForLog(parsed, actingUserId);
      if (restoreRequested) {
        payload.isDeleted = false;
        payload.deletedAt = null;
      }
      return payload;
    }
    if (update.type === 'delete') {
      return { id: update.id };
    }
    return {};
  }

  createPayloadMatches(
    existing: Record<string, unknown>,
    incomingData: Record<string, unknown>,
  ): boolean {
    let parsed: Record<string, unknown>;
    try {
      parsed = this.createSchema.parse(incomingData) as Record<string, unknown>;
    } catch {
      return false;
    }
    for (const [key, value] of Object.entries(parsed)) {
      // `userId`/`authorUserId` are in the immutable set, so they skip here too.
      if (SYNC_CLIENT_IMMUTABLE_FIELD_SET.has(key)) continue;
      if (value === undefined) continue;
      if (!syncValuesMatch(existing?.[key], value)) {
        return false;
      }
    }
    return true;
  }

  /**
   * `storyId`/`userId`/`id` in an update's body are a transplant or identity theft. `version` is the OCC
   * base and stays out of this check.
   */
  protected assertNoImmutableFieldWrites(changes: Record<string, unknown>): void {
    const attempted = ['id', 'storyId', 'userId', 'authorUserId', 'lastOperationVersion'].filter(
      (field) => changes[field] !== undefined,
    );
    if (attempted.length === 0) return;
    throw new SyncConflictError(
      'unauthorized',
      `Cannot write server-managed field(s) ${attempted.join(', ')} on ${this.entityName}.`,
    );
  }

  /** Zod `.partial()` keeps `.default()` active; without this, a name-only patch would reset isFavorite. */
  protected keepOnlyProvidedKeys(
    parsed: Record<string, unknown>,
    provided: Record<string, unknown>,
  ): void {
    for (const key of Object.keys(parsed)) {
      if (!(key in provided)) delete parsed[key];
    }
  }

  /**
   * Refuses a reference to an entity outside this story (or deleted). For the polymorphic links
   * (`entityType` + `entityId`) the handlers cannot express as a foreign key: without it, a writer
   * of one story could attach rows to - and learn about - entities of stories they cannot read.
   */
  protected async assertEntityInStory(
    entityType: string,
    entityId: string,
    storyId: string,
    database: CompatibleDb = db,
  ): Promise<void> {
    const table = getApiEntityTable(entityType);
    const storyColumn = entityType === 'Story' ? table?.id : table?.storyId;
    const found =
      table && storyColumn
        ? await database
            .select({ id: table.id })
            .from(table)
            .where(
              and(
                eq(table.id, entityId),
                eq(storyColumn, storyId),
                ...(table.isDeleted ? [eq(table.isDeleted, false)] : []),
              ),
            )
            .limit(1)
        : [];
    if (found.length === 0) {
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `${entityType} ${entityId} not found, is deleted, or does not belong to story ${storyId}.`,
      );
    }
  }

  /**
   * Refuses an item reference that is deleted or belongs to another story. ChoiceCheck and Effect
   * both link to items by a plain column, so the check lives here instead of in each handler.
   */
  protected async assertItemInStory(
    storyId: string,
    itemId: string,
    database: CompatibleDb = db,
  ): Promise<void> {
    const itemExists = await database.query.items.findFirst({
      where: and(eq(items.id, itemId), eq(items.storyId, storyId), eq(items.isDeleted, false)),
    });
    if (!itemExists) {
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `Validation Error: Item with ID ${itemId} not found, is deleted, or does not belong to story ${storyId}.`,
      );
    }
  }

  /**
   * Refuses a link to a scene that is deleted or belongs to another story. `linkName` names the
   * linking entity in the message. The link's own target is not checked: a link outlives its scene.
   */
  protected async assertSceneAlive(
    storyId: string,
    sceneId: string,
    database: CompatibleDb,
    linkName: string,
  ): Promise<void> {
    const scene = await database.query.scenes.findFirst({
      where: and(eq(scenes.id, sceneId), eq(scenes.storyId, storyId), eq(scenes.isDeleted, false)),
    });
    if (!scene) {
      throw new SyncConflictError(
        'referenced_entity_deleted',
        `The scene this ${linkName} belongs to is no longer active.`,
      );
    }
  }

  protected stripImmutableFields(changes: Record<string, unknown>): void {
    for (const field of SYNC_CLIENT_IMMUTABLE_FIELD_SET) {
      delete changes[field];
    }
  }

  protected payloadForLog(
    parsed: Record<string, unknown>,
    _actingUserId?: string,
  ): Record<string, unknown> {
    return omitSyncImmutableFields(parsed);
  }
}
