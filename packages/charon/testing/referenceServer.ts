import { createEntityMechanics } from '../server/EntityHandler';
import {
  buildCompactionPolicy,
  runCompaction,
  type CompactionOptions,
} from '../server/HistoryCompaction';
import { OperationLogService } from '../server/OperationLogService';
import { PullService } from '../server/PullService';
import { PushService, type PushHooks } from '../server/PushService';
import { readPushEnvelope } from '../server/PushEnvelope';
import { ServerSyncService } from '../server/ServerSyncService';
import type { ServerEntityHandlerPort } from '../server/ServerEntityHandler';
import { StaleVersionError, type EntityStore } from '../ports/EntityStore';
import type { PolicyPort, ScopeCapabilities, ScopeRole } from '../ports/PolicyPort';
import type { ServerPullExtrasPort } from '../ports/ServerPullExtrasPort';
import type { ScopeDirectoryPort } from '../ports/RuntimePorts';
import type { ServerOperationLogPort } from '../ports/ServerOperationLogPort';
import type { TransactionPort } from '../ports/TransactionPort';
import type { TransportPort } from '../ports/TransportPort';
import type { Row } from '../registry/EntityDefinition';
import { createEntityRegistry, type EntityRegistry } from '../registry/EntityRegistry';
import type { SyncEntityDefinition } from '../registry/EntityDefinition';
import type { SyncOperation } from '../protocol/SyncOperation';

/**
 * The generic reference server (Phase 7): the package's real server services
 * (`PushService`/`PullService`/`OperationLogService` behind `ServerSyncService`) over whatever
 * `ServerOperationLogPort` and entity stores the host test supplies — the in-memory adapters in
 * this package, or a real Drizzle adapter in an app package. One user owns the one scope by
 * default; the policy and the handlers are replaceable per entity.
 *
 * This replaces the app-side hand-rolled protocol model: convergence scenarios now run against
 * the shipped server code, so the reference cannot drift from production behaviour.
 */

const BOOKKEEPING = new Set([
  'id',
  'scopeId',
  'version',
  'createdAt',
  'updatedAt',
  'isDeleted',
  'deletedAt',
]);

/**
 * A duplicate refusal naming the live row another id would duplicate. Hosts throw this from a
 * `refuseTwin` hook; the reference server classifies it into a `duplicate` conflict carrying
 * the row, like the production duplicate fold expects.
 */
export class ReferenceDuplicateError extends Error {
  constructor(
    message: string,
    readonly existing: Row,
  ) {
    super(message);
    this.name = 'ReferenceDuplicateError';
  }
}

/** A generic server handler over one entity store: OCC writes via the shared mechanics. */
export function createGenericServerEntityHandler(
  entityName: string,
  store: EntityStore,
  options: {
    readonly naturalKey?: readonly string[];
    /** The host's JS name for the scope column on stored rows. Defaults to `scopeId`. */
    readonly scopeColumnName?: string;
  } = {},
): ServerEntityHandlerPort {
  const mechanics = createEntityMechanics(store);
  const scopeColumn = options.scopeColumnName ?? 'scopeId';
  return {
    entityName,
    naturalKey: options.naturalKey,
    // A row proves its scope by its scope column, by the canonical `scopeId` key the generic
    // create stamps (a host column such as `storyId` may still be blank-filled null on that
    // same row), or — the scope entity itself, whose table carries none — by identity.
    belongsToScope: (row, scopeId) =>
      row[scopeColumn] === scopeId || row.scopeId === scopeId || row.id === scopeId,
    findById: (id, uow) => mechanics.findById(id, uow) as Promise<Row | undefined>,
    create: async (update, ctx) => {
      const now = update.operationTime ?? new Date().toISOString();
      // Timestamp-mode columns (SQLite integer timestamps) expect Dates, not ISO strings.
      const asDate = (value: unknown): Date =>
        value instanceof Date ? value : new Date(typeof value === 'string' ? value : now);
      await store.insert(
        {
          ...update.data,
          id: update.id,
          scopeId: ctx.scopeId,
          version: 1,
          isDeleted: false,
          deletedAt: null,
          createdAt: asDate(update.data.createdAt),
          updatedAt: asDate(update.data.updatedAt),
        } as Row,
        ctx.database,
      );
    },
    // Writes must run through the push transaction (`ctx.database`): writing outside it breaks
    // atomicity on every dialect and, under MySQL's REPEATABLE READ, the read-back of the
    // written row (`entityAfter`) sees the pre-write snapshot.
    update: async (update, _currentEntity, ctx) => {
      await mechanics.applyGuardedWrite(
        {
          id: update.id,
          expectedVersion: update.changes.version,
          changes: update.changes,
        },
        ctx.database,
      );
    },
    delete: async (update, _currentEntity, ctx) => {
      await mechanics.applyTombstone(
        {
          id: update.id,
          expectedVersion: update.version ?? 1,
          at: update.operationTime ?? new Date().toISOString(),
        },
        ctx.database,
      );
    },
    sanitizePayloadForLog: (update) =>
      update.type === 'update' ? { ...update.changes } : { ...(update.data ?? {}) },
    isDeletedRow: (row) => mechanics.isDeletedRow(row),
  };
}

/** Structural envelope validation for the reference wire (the canonical operation shape). */
function parseReferenceOperation(
  raw: unknown,
): { success: true; update: SyncOperation } | { success: false; error: string } {
  if (!raw || typeof raw !== 'object')
    return { success: false, error: 'operation is not an object' };
  const op = raw as Record<string, unknown>;
  if (typeof op.entity !== 'string' || typeof op.id !== 'string') {
    return { success: false, error: 'operation needs entity and id' };
  }
  if (op.type !== 'create' && op.type !== 'update' && op.type !== 'delete') {
    return { success: false, error: 'operation needs a known type' };
  }
  if (op.type === 'update') {
    const changes = op.changes as Record<string, unknown> | undefined;
    if (!changes || typeof changes !== 'object' || typeof changes.version !== 'number') {
      return { success: false, error: 'update needs changes.version' };
    }
  }
  if (op.type === 'create' && (typeof op.data !== 'object' || op.data === null)) {
    return { success: false, error: 'create needs data' };
  }
  return { success: true, update: raw as SyncOperation };
}

/**
 * A `PolicyPort` whose roles and capabilities tests can change mid-run — the harness-side model
 * of an owner downgrading a collaborator while their device is offline. The epoch bumps on
 * every capability change so clients tracking it can tell a grant change from a repeat pull.
 */
export interface MutableScopePolicy extends PolicyPort {
  setRole(userId: string, role: ScopeRole | null): void;
  setCapabilities(userId: string, capabilities: ScopeCapabilities | null): void;
  setAccess(userId: string, role: ScopeRole | null, capabilities?: ScopeCapabilities | null): void;
}

export function createMutableScopePolicy(
  scopeId: string,
  ownerUserId: string,
  initial?: Readonly<Record<string, ScopeRole>>,
): MutableScopePolicy {
  const roles = new Map<string, ScopeRole>(Object.entries(initial ?? {}));
  const capabilities = new Map<string, ScopeCapabilities>();
  let epoch = 0;
  return {
    resolveScope: async (id) => (id === scopeId ? { ownerUserId } : null),
    readRole: async (userId) => {
      if (userId === ownerUserId) return 'owner';
      return roles.get(userId) ?? capabilities.get(userId)?.role ?? null;
    },
    resolveCapabilities: async (userId) => {
      const own = capabilities.get(userId);
      if (own) return own;
      if (userId === ownerUserId) return { role: 'owner', epoch };
      const role = roles.get(userId);
      return role ? { role, epoch } : null;
    },
    setRole(userId, role) {
      if (role === null) {
        roles.delete(userId);
        capabilities.delete(userId);
      } else {
        roles.set(userId, role);
        const current = capabilities.get(userId);
        if (current) capabilities.set(userId, { ...current, role });
      }
      epoch += 1;
    },
    setCapabilities(userId, next) {
      if (next === null) capabilities.delete(userId);
      else capabilities.set(userId, next);
      epoch += 1;
    },
    setAccess(userId, role, next) {
      if (role === null) roles.delete(userId);
      else roles.set(userId, role);
      if (next === undefined) {
        // Role-only change: drop stale grants so the legacy rule governs again.
        capabilities.delete(userId);
      } else if (next === null) {
        capabilities.delete(userId);
      } else {
        capabilities.set(userId, next);
      }
      epoch += 1;
    },
  };
}

export interface ReferenceServerOptions {
  /** The one scope the reference serves. Defaults to `scope-1`. */
  readonly scopeId?: string;
  /** The owner user. Defaults to `user-1`. */
  readonly userId?: string;
  /** Registered entity names; `assertComplete` guards them against the registry. */
  readonly entities: readonly string[];
  /** Host registry; built from `entities` when omitted. */
  readonly registry?: EntityRegistry<SyncEntityDefinition>;
  /** The server journal port under test (memory, SQLite, Postgres, MySQL adapters). */
  readonly operationLog: ServerOperationLogPort;
  /** Entity stores by name; the generic handler is built over each. */
  readonly entityStoreFor: (name: string) => EntityStore;
  /** Per-entity handler overrides (host policy stays host-side). */
  readonly handlers?: ReadonlyMap<string, ServerEntityHandlerPort>;
  /** Natural keys per entity for the generic handlers' twin checks. */
  readonly naturalKeys?: Readonly<Record<string, readonly string[]>>;
  /** The host's JS name for the scope column on stored rows. Defaults to `scopeId`. */
  readonly scopeColumnName?: string;
  /** Access policy. Default: `userId` owns the scope; nobody else has a role. */
  readonly policy?: PolicyPort;
  /** Pull extras (visibility plans, snapshots). Wired into the pull service when given. */
  readonly extras?: ServerPullExtrasPort;
  /** Pull page size; small values exercise paging. Defaults to the protocol batch. */
  readonly pullPageSize?: number;
  /** Transaction runner for the push path. Default: pass-through (the memory adapter needs none). */
  readonly transactions?: TransactionPort;
  /** Host push hooks (a liveness guard, a renumbering pass) forwarded to the push service. */
  readonly hooks?: PushHooks;
  /** Brings an accepted operation to the host's write protocol before it applies. */
  readonly normalizeUpdate?: (update: SyncOperation) => SyncOperation;
  /**
   * Content columns per entity: seeded/placed rows are blank-filled with them (a real table
   * row always carries every column), while logged payloads keep only the given fields.
   */
  readonly blankColumns?: Readonly<Record<string, readonly string[]>>;
}

/** The reference server: real services, one scope, tracked rows for assertions. */
/**
 * The reveal extras port hosts wire beside pull: when a pull reports a newer capability
 * epoch than the device last applied and types its snapshot hid, the page carries those
 * types' current rows (their log entries sit behind the device's cursor).
 */
export function revealExtrasPort(
  storeFor: (entityType: string) => { all(): Row[] },
): ServerPullExtrasPort {
  return {
    prepare: async ({ capabilities, input }) => {
      const hiddenTypes = (input as { hiddenTypes?: string[] } | undefined)?.hiddenTypes ?? [];
      const lastEpoch = (input as { lastCapabilityEpoch?: number } | undefined)
        ?.lastCapabilityEpoch;
      const revealTypes =
        (capabilities?.epoch ?? 0) > (lastEpoch ?? 0)
          ? hiddenTypes.filter((entityType) => capabilities?.read?.[entityType] !== 'none')
          : [];
      return { state: { revealTypes } };
    },
    apply: async ({ state }) => {
      const revealTypes = (state as { revealTypes?: string[] } | undefined)?.revealTypes ?? [];
      if (revealTypes.length === 0) return {};
      const revealedRows: Record<string, Record<string, unknown>[]> = {};
      for (const entityType of revealTypes) {
        revealedRows[entityType] = storeFor(entityType)
          .all()
          .map((row) => ({ ...(row as Record<string, unknown>) }));
      }
      return { revealedRows };
    },
  };
}

export class ReferenceSyncServer {
  readonly scopeId: string;
  readonly userId: string;
  /** The mutable default policy, when no host policy was supplied. */
  readonly mutablePolicy: MutableScopePolicy | undefined;
  readonly service: ServerSyncService;
  readonly registry: EntityRegistry<SyncEntityDefinition>;
  private readonly operationLog: ServerOperationLogPort;
  private readonly stores = new Map<string, EntityStore>();
  private readonly knownIds = new Map<string, Set<string>>();
  private logCounter = 0;

  constructor(private readonly options: ReferenceServerOptions) {
    this.scopeId = options.scopeId ?? 'scope-1';
    this.userId = options.userId ?? 'user-1';
    this.operationLog = options.operationLog;
    this.registry =
      options.registry ?? createEntityRegistry(options.entities.map((name) => ({ name })));
    this.registry.assertComplete(options.entities);

    const handlers = new Map<string, ServerEntityHandlerPort>();
    for (const name of options.entities) {
      const override = options.handlers?.get(name);
      if (override) {
        handlers.set(name, override);
        continue;
      }
      handlers.set(
        name,
        createGenericServerEntityHandler(name, this.storeFor(name), {
          naturalKey: options.naturalKeys?.[name],
          scopeColumnName: options.scopeColumnName,
        }),
      );
    }

    const mutablePolicy = options.policy
      ? undefined
      : createMutableScopePolicy(this.scopeId, this.userId);
    this.mutablePolicy = mutablePolicy;
    const policy: PolicyPort = options.policy ?? mutablePolicy!;

    const logService = new OperationLogService({
      handlers,
      operationLog: this.operationLog,
      ids: { next: () => `srv-op-${++this.logCounter}` },
    });

    this.service = new ServerSyncService({
      push: new PushService({
        policy,
        operationLog: this.operationLog,
        transactions: options.transactions ?? { run: (fn) => fn(undefined as never) },
        handlers,
        appendOperationLog: (args, uow) => logService.append(args, uow),
        readEnvelope: (raw) =>
          readPushEnvelope<SyncOperation>(raw, { parse: parseReferenceOperation }),
        hooks: options.hooks,
        normalizeUpdate: options.normalizeUpdate,
        classifyError: (error) => {
          if (error instanceof StaleVersionError) {
            return {
              kind: 'conflict',
              reason: 'version_conflict',
              message: error.message,
              clientVersion: error.expectedVersion,
              serverVersion: error.actualVersion,
            };
          }
          if (error instanceof ReferenceDuplicateError) {
            return {
              kind: 'conflict',
              reason: 'duplicate',
              message: error.message,
              serverVersion:
                typeof error.existing.version === 'number' ? error.existing.version : undefined,
              existing: error.existing,
            };
          }
          return undefined;
        },
      }),
      pull: new PullService({
        policy,
        operationLog: this.operationLog,
        batchSize: options.pullPageSize,
        extras: options.extras,
      }),
      operationLog: logService,
      scopes: { list: async () => [{ scopeId: this.scopeId }] } satisfies ScopeDirectoryPort,
    });
  }

  private storeFor(name: string): EntityStore {
    let store = this.stores.get(name);
    if (!store) {
      store = this.options.entityStoreFor(name);
      this.stores.set(name, store);
    }
    return store;
  }

  private track(entityType: string, id: string): void {
    let ids = this.knownIds.get(entityType);
    if (!ids) {
      ids = new Set();
      this.knownIds.set(entityType, ids);
    }
    ids.add(id);
  }

  /** Applies one client's batch and reports the canonical push outcome. */
  async push(userId: string, scopeId: string, operations: readonly unknown[]) {
    const result = await this.service.processBatch(userId, scopeId, operations);
    for (const applied of result.applied) this.track(applied.entity, applied.entityId);
    return result;
  }

  /** One pulled page for a user after `cursor` (canonical operations). */
  async pull(userId: string, scopeId: string, cursor: number, input?: unknown) {
    return this.service.pullPage({ userId, scopeId, lastOperationVersion: cursor, input });
  }

  /** The transport a device uses to reach this server (in-process by default). */
  transportFor(userId: string, scopeId: string = this.scopeId): TransportPort {
    return {
      push: async (request) => {
        const result = await this.push(userId, scopeId, request.operations);
        return {
          processed: request.operations.length,
          maxOperationVersion: result.lastOperationVersion,
          applied: result.applied,
          conflicts: result.conflicts,
        };
      },
      pull: async (request) => {
        const page = await this.pull(userId, scopeId, request.cursor, request.extras);
        return {
          operations: page.updates,
          maxOperationVersion: page.serverMaxOperationVersion,
          nextCursor: page.serverMaxOperationVersion,
          hasMore: page.updates.length > 0,
          // The wire carries the resolved snapshot beside the page; fold it into the
          // extras the generic client accumulates so devices can import it like a host.
          extras:
            page.capabilities === undefined
              ? page.extras
              : {
                  ...((page.extras as Record<string, unknown>) ?? {}),
                  capabilities: page.capabilities,
                },
        };
      },
    };
  }

  /**
   * Places a row with history, as if created through sync long ago: the store row plus a
   * create entry in the log (through the port, so the scope counter advances like a push).
   */
  private blankRow(entityType: string, fields: Row): Row {
    const blank = Object.fromEntries(
      (this.options.blankColumns?.[entityType] ?? []).map((column) => [column, null]),
    );
    return { ...blank, ...fields };
  }

  async seed(entityType: string, id: string, fields: Row): Promise<void> {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const store = this.storeFor(entityType);
    await store.insert({
      ...this.blankRow(entityType, fields),
      id,
      scopeId: this.scopeId,
      version: 1,
      isDeleted: false,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    } as Row);
    const payload = {
      id,
      ...Object.fromEntries(Object.entries(fields).filter(([key]) => !BOOKKEEPING.has(key))),
    };
    await this.operationLog.appendApplied({
      id: `seed-op-${++this.logCounter}`,
      scopeId: this.scopeId,
      userId: this.userId,
      operationType: 'create',
      entityType,
      entityId: id,
      payload,
      entityVersion: 1,
      operationTime: now.toISOString(),
    });
    this.track(entityType, id);
  }

  /** Places a row with no history — the scope's own row, created outside sync. */
  async place(entityType: string, id: string, fields: Row = {}): Promise<void> {
    const now = new Date('2026-01-01T00:00:00.000Z');
    await this.storeFor(entityType).insert({
      ...this.blankRow(entityType, fields),
      id,
      scopeId: this.scopeId,
      version: 1,
      isDeleted: false,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    } as Row);
    this.track(entityType, id);
  }

  /** One held row by id, tombstones included. */
  async row(entityType: string, id: string): Promise<Row | undefined> {
    return this.storeFor(entityType).get(id);
  }

  /** Every held row keyed `${entityType}:${id}` — the assertion shape the app harnesses use. */
  async rowsMap(): Promise<Map<string, Row>> {
    const map = new Map<string, Row>();
    for (const name of this.registry.names()) {
      for (const row of await this.rows(name)) map.set(`${name}:${String(row.id)}`, row);
    }
    return map;
  }

  /** The scope's whole journal in version order (failure traces). */
  async history(): Promise<import('../ports/ServerOperationLogPort').ServerLogRecord[]> {
    const records: import('../ports/ServerOperationLogPort').ServerLogRecord[] = [];
    let afterVersion = 0;
    for (;;) {
      const page = await this.operationLog.readPage({
        scopeId: this.scopeId,
        afterVersion,
        limit: 500,
      });
      records.push(...page.entries);
      if (page.entries.length === 0) break;
      afterVersion = page.entries[page.entries.length - 1]!.operationVersion;
    }
    return records;
  }

  /** Every row the server holds of one entity (tombstones included), insertion-ordered by id. */
  async rows(entityType: string): Promise<Row[]> {
    const store = this.storeFor(entityType);
    const rows: Row[] = [];
    for (const id of [...(this.knownIds.get(entityType) ?? [])].sort()) {
      const row = await store.get(id);
      if (row) rows.push(row);
    }
    return rows;
  }

  /** One history compaction pass over the scope (age gate off unless overridden). */
  async compact(
    overrides: Partial<CompactionOptions> = {},
  ): Promise<{ runs: number; removedRows: number }> {
    const options: CompactionOptions = {
      defaultRule: { olderThanMs: 0, keepRecent: 20 },
      tiers: {},
      throttleMs: 0,
      trigger: 'manual',
      ...overrides,
    };
    const policy = buildCompactionPolicy(this.registry, options, new Date());
    return runCompaction(this.operationLog, this.scopeId, policy);
  }

  get lastOperationVersion(): Promise<number> {
    return this.operationLog.maxVersion(this.scopeId);
  }
}
