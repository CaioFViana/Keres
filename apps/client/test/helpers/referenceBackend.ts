import {
  ARRANGED,
  derivePositions,
  rankAtPositionOf,
  safeParseStoryUpdate,
  type StoryUpdate,
  type SyncConflict,
} from '@keres/shared';
import type { Row, ServerPullExtrasPort, SyncOperation } from '@keres/charon';
import { MemoryEntityStore, MemoryServerOperationLog } from '@keres/charon/adapters/memory';
import type { PushHooks, ServerEntityHandlerPort } from '@keres/charon/server';
import {
  createGenericServerEntityHandler,
  ReferenceDuplicateError,
  ReferenceSyncServer,
  type ReferenceServerOptions,
} from '@keres/charon/testing';
import { keresV1Codec } from '@/src/services/sync/keresWireCodec';
import type { SeedRow, SyncBackend, SyncDevice, TracedOperation } from './charonDevices';

/**
 * The reference backend over the generic `@keres/charon/testing` server (Phase 7): the shipped
 * server services over the in-memory adapters, with the Keres handler rules the old hand-rolled
 * model encoded (natural keys, owner fields, arranged renumbering, scene-bound creates,
 * whole-row restore/delete payloads, blank modelled columns) and a Keres-wire translation at
 * the edge (shared-schema validation per element, deployed push/pull shapes). The devices and
 * their real entity services are unchanged.
 */

/** Fields the client never writes (mirrors `SYNC_CLIENT_IMMUTABLE_FIELDS`). */
const IMMUTABLE = new Set([
  'id',
  'storyId',
  'userId',
  'authorUserId',
  'version',
  'createdAt',
  'updatedAt',
  'deletedAt',
  'isDeleted',
  'lastOperationVersion',
]);
/** The handlers' `naturalKey`: two live rows never share these. */
const NATURAL_KEYS: Record<string, readonly string[]> = {
  AttributeValue: ['entityId', 'fieldId'],
  CharacterRelation: ['character1Id', 'character2Id'],
  Favorite: ['entityId', 'entityType', 'userId'],
  PlotScene: ['plotId', 'sceneId'],
  RouteStep: ['routeId', 'position'],
  StorySchemaField: ['entityType', 'key'],
  Suggestion: ['type', 'value'],
  LocationRelation: ['locationAId', 'locationBId', 'relationType'],
  StoryArc: ['isDefault'],
  Tag: ['name'],
  TagRelation: ['tagId', 'relationId', 'relationType'],
};

/** Entities the API only creates under a live scene (`assertSceneAlive`). */
const SCENE_BOUND = new Set(['ScenePage', 'SceneMusic']);

/** The one user the reference knows: every push is theirs. */
const ACTING_USER = 'server-user';

/** Rows owned by whoever wrote them: the API takes the owner from the session, never the payload. */
const OWNER_FIELDS: Record<string, string> = { Favorite: 'userId', Comment: 'authorUserId' };

const withoutImmutable = (values: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(values).filter(([key]) => !IMMUTABLE.has(key)));

/**
 * What the handlers store instead of what arrives: a relation's pair sorted, and an owned row's
 * owner as the acting user (set on create, never changed after).
 */
function normalized(
  entityType: string,
  values: Record<string, unknown>,
  type: 'create' | 'update' = 'update',
) {
  const owner = OWNER_FIELDS[entityType];
  if (owner) {
    const { [owner]: _sent, ...rest } = values;
    values = type === 'create' ? { ...rest, [owner]: ACTING_USER } : rest;
  }
  if (
    entityType === 'LocationRelation' &&
    values.relationType === 'connected_to' &&
    typeof values.locationAId === 'string' &&
    typeof values.locationBId === 'string' &&
    values.locationAId > values.locationBId
  ) {
    return { ...values, locationAId: values.locationBId, locationBId: values.locationAId };
  }
  if (
    entityType === 'CharacterRelation' &&
    typeof values.character1Id === 'string' &&
    typeof values.character2Id === 'string' &&
    values.character1Id > values.character2Id
  ) {
    return { ...values, character1Id: values.character2Id, character2Id: values.character1Id };
  }
  return values;
}

/** `normalizeArrangedUpdate`: an arranged row's position is derived, so an update never writes
 * it; a create may state a position instead of a rank, and is ranked from it. */
function normalizeArranged(update: SyncOperation): SyncOperation {
  const arranged = ARRANGED[update.entity as keyof typeof ARRANGED];
  if (!arranged) return update;
  if (update.type === 'create') {
    const data = { ...update.data } as Record<string, unknown>;
    if (typeof data.rank !== 'string' || data.rank.length === 0) {
      const position = data[arranged.positionField];
      data.rank = rankAtPositionOf(
        update.entity,
        typeof position === 'number' ? position : arranged.base,
      );
    }
    return { ...update, data } as SyncOperation;
  }
  if (update.type === 'update') {
    const changes = { ...update.changes } as Record<string, unknown>;
    delete changes[arranged.positionField];
    return { ...update, changes } as SyncOperation;
  }
  return update;
}

/** `renumberArranged`: positions derived from ranks, never touching a version. */
function renumberArranged(entityType: string, store: MemoryEntityStore, scopeId: string): void {
  const arranged = ARRANGED[entityType as keyof typeof ARRANGED];
  if (!arranged) return;
  const rows = store.all().filter((row) => (row.scopeId ?? row.storyId) === scopeId);
  for (const row of rows) {
    if (typeof row.rank !== 'string' || row.rank.length === 0) {
      row.rank = rankAtPositionOf(entityType, row[arranged.positionField] as number);
    }
  }
  const positions = derivePositions(entityType, rows as never);
  for (const row of rows) {
    const position = positions.get(String(row.id));
    if (position !== undefined) row[arranged.positionField] = position;
    store.seed(row as never);
  }
}

/**
 * One Keres entity handler over its memory store: the generic mechanics plus the rules above.
 * The handler caches each row it writes so delete/restore log payloads can carry the whole
 * row, exactly as the production handlers record them.
 */
function createKeresReferenceHandler(
  entityType: string,
  store: MemoryEntityStore,
  columns: Record<string, readonly string[]>,
): ServerEntityHandlerPort {
  const generic = createGenericServerEntityHandler(entityType, store, {
    naturalKey: NATURAL_KEYS[entityType],
    scopeColumnName: 'storyId',
  });
  const lastKnown = new Map<string, Row>();

  const remember = async (id: string): Promise<Row | undefined> => {
    const row = await store.get(id);
    if (row) lastKnown.set(id, row as Row);
    return row as Row | undefined;
  };

  const blankFill = (values: Record<string, unknown>): Record<string, unknown> => {
    const blank = Object.fromEntries((columns[entityType] ?? []).map((c) => [c, null]));
    return { ...blank, ...values };
  };

  return {
    ...generic,
    // The old reference model answered a repeated create as already applied; keep that
    // observable behaviour here (idempotent resends never reach this check).
    createPayloadMatches: () => true,
    create: async (update, ctx) => {
      const data = blankFill(normalized(entityType, withoutImmutable(update.data ?? {}), 'create'));
      await generic.create({ ...update, data }, ctx);
      await remember(update.id);
    },
    update: async (update, current, ctx) => {
      const changes = normalized(entityType, { ...update.changes }) as Record<string, unknown>;
      await generic.update({ ...update, changes: changes as typeof update.changes }, current, ctx);
      await remember(update.id);
    },
    delete: async (update, current, ctx) => {
      await generic.delete(update, current, ctx);
      await remember(update.id);
    },
    sanitizePayloadForLog: (update) => {
      if (update.type === 'update') {
        const changes = normalized(entityType, { ...update.changes }) as Record<string, unknown>;
        const cached = lastKnown.get(update.id);
        const wasDeleted = cached?.isDeleted === true;
        const restore = changes.isDeleted === false;
        if (restore) {
          return wasDeleted
            ? { ...withoutImmutable(cached as Row), isDeleted: false, deletedAt: null }
            : { ...withoutImmutable(changes), isDeleted: false, deletedAt: null };
        }
        return withoutImmutable(changes);
      }
      if (update.type === 'delete') {
        const cached = lastKnown.get(update.id);
        return { id: update.id, ...(cached ? withoutImmutable(cached) : {}), isDeleted: true };
      }
      return normalized(entityType, withoutImmutable(update.data ?? {}), 'create');
    },
  };
}

/**
 * The in-memory reference backend: the generic `ReferenceSyncServer` (memory adapters) behind
 * the client's `SyncBackend` wire interface. Push bodies are validated element by element with
 * the shared schemas — a malformed element becomes a per-operation `validation` conflict and
 * blocks its entity for the rest of the batch, exactly as the API does.
 */
export class ReferenceSyncBackend implements SyncBackend {
  readonly server: ReferenceSyncServer;
  private readonly stores = new Map<string, MemoryEntityStore>();

  constructor(
    private readonly options: {
      readonly storyId: string;
      readonly userId: string;
      /** Every modelled entity type, the story itself included. */
      readonly entities: readonly string[];
      /** Content columns per entity type (blank-filled on create/seed). */
      readonly columns: Record<string, readonly string[]>;
    },
  ) {
    const handlers = new Map<string, ServerEntityHandlerPort>();
    for (const name of options.entities) {
      handlers.set(name, createKeresReferenceHandler(name, this.storeFor(name), options.columns));
    }
    const hooks: PushHooks = {
      beforeApply: async ({ update }) => {
        if (update.type !== 'create' || !SCENE_BOUND.has(update.entity)) return undefined;
        const sceneId = String((update.data as Row)?.sceneId ?? '');
        const scene = await this.storeFor('Scene').get(sceneId);
        if (!scene || scene.isDeleted === true) {
          return {
            reason: 'referenced_entity_deleted',
            message: `referenced_entity_deleted on ${update.entity}:${update.id}`,
          };
        }
        return undefined;
      },
      refuseTwin: async ({ handler, scopeId, candidate, uow }) => {
        if ((handler.naturalKey ?? []).length === 0) return;
        const twin = await this.storeFor(handler.entityName).findLiveTwin(
          scopeId,
          candidate as Row,
          uow,
        );
        if (twin) {
          throw new ReferenceDuplicateError(
            `${handler.entityName} ${String(candidate.id)} is what ${String(twin.id)} already is.`,
            twin as Row,
          );
        }
      },
      afterWrite: async ({ update, scopeId }) => {
        renumberArranged(update.entity, this.storeFor(update.entity), scopeId);
      },
    };
    // Reveal, mirroring the API's pull extras: when a pull reports a newer capability epoch
    // than the device last applied and types its old snapshot hid, the page carries those
    // types' current rows beside the operations — their log entries sit behind the cursor.
    const extras: ServerPullExtrasPort = {
      prepare: async ({ capabilities, input }) => {
        const hiddenTypes = (input as { hiddenTypes?: string[] } | undefined)?.hiddenTypes ?? [];
        const lastEpoch = (input as { lastCapabilityEpoch?: number } | undefined)
          ?.lastCapabilityEpoch;
        const epochAdvanced = (capabilities?.epoch ?? 0) > (lastEpoch ?? 0);
        const revealTypes = epochAdvanced
          ? hiddenTypes.filter((entityType) => capabilities?.read?.[entityType] !== 'none')
          : [];
        return { state: { revealTypes } };
      },
      apply: async ({ state }) => {
        const revealTypes = (state as { revealTypes?: string[] } | undefined)?.revealTypes ?? [];
        if (revealTypes.length === 0) return {};
        const revealedRows: Record<string, Record<string, unknown>[]> = {};
        for (const entityType of revealTypes) {
          revealedRows[entityType] = this.storeFor(entityType)
            .all()
            .filter((row) => (row.scopeId ?? row.storyId) === options.storyId)
            .map((row) => ({ ...(row as Record<string, unknown>) }));
        }
        return { revealedRows };
      },
    };
    this.server = new ReferenceSyncServer({
      scopeId: options.storyId,
      userId: options.userId,
      entities: options.entities,
      operationLog: new MemoryServerOperationLog({ scopes: [options.storyId] }),
      entityStoreFor: (name) => this.storeFor(name),
      handlers,
      hooks,
      extras,
      normalizeUpdate: normalizeArranged,
      blankColumns: options.columns,
    } satisfies ReferenceServerOptions);
  }

  private storeFor(name: string): MemoryEntityStore {
    let store = this.stores.get(name);
    if (!store) {
      store = new MemoryEntityStore({ naturalKey: NATURAL_KEYS[name] });
      this.stores.set(name, store);
    }
    return store;
  }

  private blankFill(entityType: string, fields: Row): Row {
    const blank = Object.fromEntries(
      (this.options.columns[entityType] ?? []).map((c) => [c, null]),
    );
    return { ...blank, ...fields };
  }

  async prepare(
    seeds: readonly SeedRow[],
    _seeder: () => Promise<SyncDevice>,
    type: 'linear' | 'branching',
  ): Promise<string> {
    await this.server.place('Story', this.options.storyId, {
      ...this.blankFill('Story', {}),
      type,
      title: 'Convergence',
    });
    for (const seed of seeds) {
      // The generic seed blank-fills the stored row from `blankColumns` while the logged
      // payload stays exactly the seed fields, as a real client's create would send.
      await this.server.seed(seed.entityType, seed.id, seed.fields);
      renumberArranged(seed.entityType, this.storeFor(seed.entityType), this.options.storyId);
    }
    return this.options.userId;
  }

  async handle(
    config: { url?: string; data?: string; __syncUserId?: string },
    kind: 'pull' | 'push',
  ): Promise<unknown> {
    // The harness injects the acting device's user; absent (every pre-role scenario) the
    // single modelled user acts, exactly as before.
    const actingUserId = config.__syncUserId ?? this.options.userId;
    if (kind === 'pull') {
      const cursor = Number(/lastOperationVersion=(\d+)/.exec(`${config.url}`)?.[1] ?? 0);
      const params = new URLSearchParams(`${config.url}`.split('?')[1] ?? '');
      const hiddenTypes = params.get('hiddenTypes')?.split(',').filter(Boolean);
      const page = await this.server.pull(actingUserId, this.options.storyId, cursor, {
        capabilitiesVersion: Number(params.get('capabilitiesVersion') ?? 0) || undefined,
        lastCapabilityEpoch: Number(params.get('lastCapabilityEpoch') ?? 0) || undefined,
        hiddenTypes: hiddenTypes && hiddenTypes.length > 0 ? hiddenTypes : undefined,
      });
      return {
        message: 'ok',
        updates: page.updates.map((op) => keresV1Codec.encodeOperation(op)),
        publicFavorites: [],
        serverMaxOperationVersion: page.serverMaxOperationVersion,
        // Mirror the API wire: a custom role degrades to the legacy word, and the resolved
        // capabilities ride along for the client's snapshot/purge import.
        role: page.role?.startsWith('custom:') ? 'reader' : (page.role ?? 'owner'),
        capabilities: page.capabilities,
        revealedRows: (page.extras as { revealedRows?: unknown } | undefined)?.revealedRows,
      };
    }

    const rawUpdates = JSON.parse(config.data ?? '[]') as unknown[];
    const blocked = new Set<string>();
    const refused = new Map<number, SyncConflict>();
    const sendable: { index: number; clientOperationId?: string; op: SyncOperation }[] = [];
    rawUpdates.forEach((raw, index) => {
      const envelope = (raw ?? {}) as Record<string, unknown>;
      const key = `${String(envelope.entity ?? 'unknown')}:${String(envelope.id ?? '')}`;
      const parsed = safeParseStoryUpdate(raw);
      if (!parsed.success) {
        blocked.add(key);
        refused.set(index, {
          clientOperationId: envelope.clientOperationId as string | undefined,
          entity: String(envelope.entity ?? 'unknown'),
          entityId: String(envelope.id ?? ''),
          type: 'update',
          reason: 'validation',
          message: parsed.error,
        } as SyncConflict);
        return;
      }
      if (blocked.has(key)) {
        refused.set(index, {
          clientOperationId: envelope.clientOperationId as string | undefined,
          entity: String(envelope.entity ?? 'unknown'),
          entityId: String(envelope.id ?? ''),
          type: 'update',
          reason: 'version_conflict',
          message: `Skipped: an earlier operation on ${key} in this batch conflicted.`,
        } as SyncConflict);
        return;
      }
      sendable.push({
        index,
        clientOperationId: envelope.clientOperationId as string | undefined,
        op: keresV1Codec.decodeOperation(parsed.data as StoryUpdate),
      });
    });

    const result = await this.server.push(
      actingUserId,
      this.options.storyId,
      sendable.map((entry) => entry.op),
    );
    const appliedByClientId = new Map<string, (typeof result.applied)[number]>();
    for (const applied of result.applied) {
      if (applied.clientOperationId) appliedByClientId.set(applied.clientOperationId, applied);
    }
    const conflictByClientId = new Map<string, SyncConflict>();
    for (const conflict of result.conflicts) {
      if (conflict.clientOperationId) conflictByClientId.set(conflict.clientOperationId, conflict);
    }

    const applied: unknown[] = [];
    for (const entry of sendable) {
      const appliedEntry = entry.clientOperationId
        ? appliedByClientId.get(entry.clientOperationId)
        : undefined;
      if (appliedEntry) applied.push(appliedEntry);
    }
    // Refused-at-the-edge conflicts keep their batch position relative to the sendable ones.
    const mergedConflicts: unknown[] = [];
    let sendableCursor = 0;
    const sendableConflicts = sendable
      .map((entry) =>
        entry.clientOperationId ? conflictByClientId.get(entry.clientOperationId) : undefined,
      )
      .filter(Boolean);
    rawUpdates.forEach((_raw, index) => {
      const local = refused.get(index);
      if (local) {
        mergedConflicts.push(local);
        return;
      }
      const next = sendableConflicts[sendableCursor++];
      if (next) mergedConflicts.push(next);
    });

    return {
      message: 'ok',
      processedUpdates: rawUpdates.length,
      serverMaxOperationVersion: result.lastOperationVersion,
      applied,
      conflicts: mergedConflicts,
    };
  }

  async lastOperationVersion(): Promise<number> {
    return this.server.lastOperationVersion;
  }

  async rows(): Promise<Map<string, Record<string, any>>> {
    return (await this.server.rowsMap()) as unknown as Map<string, Record<string, any>>;
  }

  async compact(keepRecentPerEntity: number): Promise<void> {
    await this.server.compact({
      defaultRule: { olderThanMs: 0, keepRecent: keepRecentPerEntity },
    });
  }

  private collabEpochs = new Map<string, number>();

  async setCollabGrants(
    userId: string,
    grants: { characterWrite: boolean; tagWrite: boolean; tagReadNone: boolean } | null,
  ): Promise<void> {
    const policy = this.server.mutablePolicy;
    if (!policy) throw new Error('reference backend without a mutable policy');
    if (grants === null) {
      policy.setAccess(userId, null);
      return;
    }
    const epoch = (this.collabEpochs.get(userId) ?? 0) + 1;
    this.collabEpochs.set(userId, epoch);
    const write: Record<string, boolean> = {};
    for (const entityType of this.options.entities) write[entityType] = false;
    write.Character = grants.characterWrite;
    write.Tag = grants.tagWrite;
    write.Favorite = true;
    policy.setCapabilities(userId, {
      role: 'custom:role-fuzz',
      epoch,
      read: { Tag: grants.tagReadNone ? 'none' : 'all' },
      write,
    } as never);
  }

  async log(): Promise<TracedOperation[]> {
    const history = await this.server.history();
    return history.map((row) => [
      row.operationVersion,
      row.operationType,
      `${row.entityType}:${row.entityId}`,
      row.payload,
      row.entityVersion,
    ]);
  }
}
