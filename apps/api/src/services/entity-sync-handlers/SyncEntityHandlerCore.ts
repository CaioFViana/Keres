import type {
  CreateStoryUpdate,
  DeleteStoryUpdate,
  EffectiveStoryRole,
  StoryUpdate,
  UpdateStoryUpdate,
} from '@keres/shared';
import { getSimpleDisplayName } from '@keres/shared';
import type { EntityStore, ScopeCapabilities, UnitOfWork } from '@keres/charon';
import { createEntityMechanics, type EntityMechanics } from '@keres/charon/server';
import { and, count, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { db, type CompatibleDb } from '@/db';
import { createSyncAdapter } from '@/db/chooseDB';
import { getApiEntityTable } from '@/services/entity-sync-handlers/ApiEntityTableRegistry';
import {
  createPayloadMatches as createPayloadMatchesWith,
  defaultPayloadForLog,
  sanitizePayloadForLog as sanitizePayloadForLogWith,
} from './SyncPayloadSanitization';

/**
 * The read side of database-backed entity sync handlers: table and mechanics wiring, lookups,
 * counts, tombstone listing, access-policy defaults and log-payload shaping. The mutation
 * skeletons (create/update/delete with their optimistic-concurrency guards) live in
 * `BaseSyncEntityHandler`, which extends this core; concrete handlers own their table's rules.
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
  /** Per-entity grants when the caller carries a custom role; absent on the legacy tier path. */
  capabilities?: ScopeCapabilities;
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
  /** Every row of this entity in one story — the pull extras' reveal snapshot reads these. */
  findAllForStory(storyId: string, database?: CompatibleDb): Promise<SyncEntityRow[]>;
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

export abstract class SyncEntityHandlerCore<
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

  async findAllForStory(storyId: string, database: CompatibleDb = db): Promise<SyncEntityRow[]> {
    if (!this.storyIdColumnName) return [];
    const rows = await database
      .select()
      .from(this.table)
      .where(eq(this.column(this.storyIdColumnName), storyId));
    return rows as SyncEntityRow[];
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

  abstract update(
    update: UpdateStoryUpdate,
    currentEntity: SyncStoredEntityFor<CreateType>,
    ctx: SyncWriteContext,
  ): Promise<void>;

  abstract delete(
    update: DeleteStoryUpdate,
    currentEntity: SyncStoredEntityFor<CreateType>,
    ctx: SyncWriteContext,
  ): Promise<void>;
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
  sanitizePayloadForLog(update: StoryUpdate, actingUserId: string): Record<string, unknown> {
    return sanitizePayloadForLogWith(
      {
        createSchema: this.createSchema,
        updateSchema: this.updateSchema,
        fixedFields: this.fixedFields,
        entityName: this.entityName,
        payloadForLog: (parsed, uid) => this.payloadForLog(parsed, uid),
      },
      update,
      actingUserId,
    );
  }

  createPayloadMatches(
    existing: Record<string, unknown>,
    incomingData: Record<string, unknown>,
  ): boolean {
    return createPayloadMatchesWith(this.createSchema, existing, incomingData);
  }
  protected payloadForLog(
    parsed: Record<string, unknown>,
    _actingUserId?: string,
  ): Record<string, unknown> {
    return defaultPayloadForLog(parsed);
  }
}
