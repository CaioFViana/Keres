import { createConflictCoordinator } from '../client/ConflictCoordinator.js';
import { SyncPull } from '../client/Pull.js';
import { SyncPullApply } from '../client/PullApply.js';
import { SyncPush } from '../client/Push.js';
import type { ClientSyncContext } from '../client/ClientSyncContext.js';
import type { ClientDatabasePort } from '../ports/ClientDatabasePort.js';
import type { ClientEntityHandler } from '../ports/ClientEntityHandler.js';
import type { ConflictStorePort } from '../ports/ConflictStorePort.js';
import type { TransportPort } from '../ports/TransportPort.js';
import type { Row } from '../registry/EntityDefinition.js';
import { MemoryClientDatabase } from '../adapters/memory/memoryClientDatabase.js';
import type { ReferenceSyncServer } from './referenceServer.js';

/**
 * Generic convergence devices (Phase 7): real client engine pieces (`SyncPush`, `SyncPull`,
 * `SyncPullApply`) over a `ClientDatabasePort`, synced against a `ReferenceSyncServer` through
 * an in-process transport. Failure toggles model the network conditions the app-level harness
 * models (offline, failing pull, applied push with a lost answer). The database defaults to the
 * in-memory adapter; any database honouring `DeviceDatabase` (the client port plus the conflict
 * store plus row seeding) can stand in.
 */

/** The client database surface a device needs beyond the port itself. */
export interface DeviceDatabase extends ClientDatabasePort, ConflictStorePort {
  readonly entities: Map<string, Map<string, Row>>;
  seedEntity(entityType: string, row: Row): Row;
  appendLocalOperation(input: {
    scopeId: string;
    operationType: 'create' | 'update' | 'delete';
    entityType: string;
    entityId: string;
    payload: Record<string, unknown>;
  }): Promise<void>;
}

const silentLogger = { debug: () => {}, warn: () => {}, error: () => {} };
const silentEvents = { emit: () => {} };
const silentNotifier = {};

/** A generic client handler over the device database (create inserts, update patches, delete tombstones). */
export function createGenericClientEntityHandler(
  entityName: string,
  database: DeviceDatabase,
): ClientEntityHandler {
  return {
    entityName,
    setDb: () => {},
    applyCreate: async (update, scopeId) => {
      database.seedEntity(entityName, { ...update.data, id: update.id, storyId: scopeId });
    },
    applyUpdate: async (update) => {
      await database.writeEntityFields(entityName, update.id, { ...update.changes });
    },
    applyDelete: async (update) => {
      await database.writeEntityFields(entityName, update.id, {
        isDeleted: true,
        ...(typeof update.version === 'number' ? { version: update.version } : {}),
      });
    },
    getById: (id) => database.readEntity(entityName, id),
  };
}

export type DevicePullFailure = 'none' | 'error' | 'offline';
export type DevicePushFailure = 'none' | 'offline' | 'lose-response';

export interface ReferenceDeviceOptions {
  readonly name: string;
  readonly userId: string;
  readonly scopeId: string;
  readonly database: DeviceDatabase;
  /** The network this device syncs over (usually the reference server's per-user transport). */
  readonly transport: TransportPort;
  /** Entity types the pull apply path knows. Default: every type the device is asked about, lazily. */
  readonly entities?: readonly string[];
  readonly handlers?: ReadonlyMap<string, ClientEntityHandler>;
}

export class ReferenceDevice {
  readonly name: string;
  readonly userId: string;
  readonly scopeId: string;
  readonly database: DeviceDatabase;
  /** Pulls fail with a server error (reachable, failing) or cannot reach the server at all. */
  pullFailure: DevicePullFailure = 'none';
  /** Pushes are offline, or reach the server and apply but the answer is lost. */
  pushFailure: DevicePushFailure = 'none';
  private readonly push: SyncPush;
  private readonly pull: SyncPull;
  private readonly apply: SyncPullApply;
  private readonly handlerNames = new Set<string>();
  private conflictCounter = 0;

  constructor(options: ReferenceDeviceOptions) {
    this.name = options.name;
    this.userId = options.userId;
    this.scopeId = options.scopeId;
    this.database = options.database;
    for (const name of options.entities ?? []) this.handlerNames.add(name);

    const database = this.database;
    const networkError = (message: string): Error => {
      const error = new Error(message) as Error & { code?: string };
      error.code = 'ERR_NETWORK';
      return error;
    };
    const transport: TransportPort = {
      push: async (request) => {
        if (this.pushFailure === 'offline') throw networkError('Network Error');
        const response = await options.transport.push(request);
        if (this.pushFailure === 'lose-response') throw networkError('response lost');
        return response;
      },
      pull: async (request) => {
        if (this.pullFailure === 'offline') throw networkError('Network Error');
        if (this.pullFailure === 'error') throw new Error('Request failed with status code 500');
        return options.transport.pull(request);
      },
    };

    const context: ClientSyncContext = {
      scopeId: () => this.scopeId,
      database: () => database,
      databaseHandle: () => database,
      transport: () => transport,
      conflictService: () =>
        createConflictCoordinator({
          store: database,
          database: () => database,
          events: silentEvents,
          logger: silentLogger,
          newId: () => `${this.name}-conflict-${++this.conflictCounter}`,
        }),
      notifier: () => silentNotifier,
      events: silentEvents,
      abortSignal: () => new AbortController().signal,
      logger: silentLogger,
    };

    this.push = new SyncPush(context, {});
    this.pull = new SyncPull({ context, rebasePendingOperations: async () => {} });
    this.apply = new SyncPullApply({
      pull: this.pull,
      database: () => database,
      getUnsyncedOperationsForEntity: (entityType, entityId) =>
        database.readPendingForEntity(this.scopeId, entityType, entityId),
      entityHandlers: this.handlerMap(options.handlers),
      notifier: silentNotifier,
      logger: silentLogger,
    });
  }

  private handlerMap(
    overrides?: ReadonlyMap<string, ClientEntityHandler>,
  ): Map<string, ClientEntityHandler> {
    const handlers = new Map<string, ClientEntityHandler>();
    // `ensure` must read through the raw `get`: after the override below is installed, the
    // public `handlers.get` routes back into `ensure`, which would recurse forever on a miss.
    const originalGet = handlers.get.bind(handlers);
    const ensure = (name: string): ClientEntityHandler => {
      let handler = originalGet(name);
      if (!handler) {
        handler = overrides?.get(name) ?? createGenericClientEntityHandler(name, this.database);
        handlers.set(name, handler);
      }
      return handler;
    };
    // PullApply reads the map by entity name at apply time; seed it with the known entities and
    // grow it through the proxy-free getter the apply path uses (a plain Map subclass).
    for (const name of this.handlerNames) ensure(name);
    handlers.get = (name: string) => {
      if (originalGet(name)) return originalGet(name);
      if (!this.handlerNames.has(name) && !overrides?.has(name)) {
        // Unknown to this device's declaration: still serve a generic handler so a server
        // entity outside the device's list applies instead of failing the page.
        this.handlerNames.add(name);
      }
      return ensure(name);
    };
    return handlers;
  }

  /** Creates a row locally and journals the create (version 1). */
  async createLocal(entityType: string, id: string, fields: Row): Promise<void> {
    this.handlerNames.add(entityType);
    const row = { ...fields, id, storyId: this.scopeId, version: 1, isDeleted: false };
    this.database.seedEntity(entityType, row);
    await this.database.appendLocalOperation({
      scopeId: this.scopeId,
      operationType: 'create',
      entityType,
      entityId: id,
      payload: row,
    });
  }

  /** Edits a local row and journals the update (payload version = the row version after). */
  async updateLocal(entityType: string, id: string, fields: Row): Promise<void> {
    const current = await this.database.readEntity(entityType, id);
    if (!current) throw new Error(`${this.name}: cannot update missing ${entityType}:${id}`);
    const version = Number(current.version ?? 0) + 1;
    await this.database.writeEntityFields(entityType, id, { ...fields, version });
    await this.database.appendLocalOperation({
      scopeId: this.scopeId,
      operationType: 'update',
      entityType,
      entityId: id,
      payload: { ...fields, version },
    });
  }

  /** Deletes a local row (tombstone at version+1) and journals the delete. */
  async deleteLocal(entityType: string, id: string): Promise<void> {
    const current = await this.database.readEntity(entityType, id);
    if (!current) throw new Error(`${this.name}: cannot delete missing ${entityType}:${id}`);
    const version = Number(current.version ?? 0) + 1;
    await this.database.writeEntityFields(entityType, id, { isDeleted: true, version });
    await this.database.appendLocalOperation({
      scopeId: this.scopeId,
      operationType: 'delete',
      entityType,
      entityId: id,
      payload: { ...current, isDeleted: true, version },
    });
  }

  /** One cycle: push pending operations, then pull and apply every new page. */
  async sync(): Promise<void> {
    await this.push.pushPendingOperations();
    const scope = await this.database.story(this.scopeId);
    const fetched = await this.pull.fetchRemoteUpdates({
      lastSyncedLog: scope?.lastServerSyncedLog ?? 0,
      lastPublicFavoriteLog: 0,
      favoriteBehavior: 'individual',
    });
    if (fetched.updates.length === 0) return;
    let highest = scope?.lastServerSyncedLog ?? 0;
    await this.apply.applyBatch({
      db: this.database,
      scopeId: this.scopeId,
      remoteUpdates: fetched.updates,
      markApplied: (update) => {
        highest = Math.max(highest, update.operationVersion ?? 0);
      },
    });
    await this.database.writeStorySyncState(this.scopeId, { lastServerSyncedLog: highest });
  }

  /** Every local row of one entity type (tombstones included), sorted by id. */
  rowsOf(entityType: string): Row[] {
    const table = this.database.entities.get(entityType);
    if (!table) return [];
    return [...table.values()]
      .map((row) => ({ ...row }))
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  }

  row(entityType: string, id: string): Row | undefined {
    const row = this.database.entities.get(entityType)?.get(id);
    return row ? { ...row } : undefined;
  }

  async pendingConflicts() {
    return this.database.readPendingConflicts(this.scopeId);
  }
}

export interface ConvergenceHarnessOptions {
  readonly server: ReferenceSyncServer;
  /** Builds a fresh device database per device. Defaults to a seeded in-memory database. */
  readonly createDatabase?: (deviceName: string) => DeviceDatabase;
}

/**
 * Several devices converging through one reference server: the generic counterpart of the
 * app-level `SyncHarness`, over the shipped engines and adapters.
 */
export class ConvergenceHarness {
  readonly devices: ReferenceDevice[] = [];

  constructor(private readonly options: ConvergenceHarnessOptions) {}

  get server(): ReferenceSyncServer {
    return this.options.server;
  }

  addDevice(name: string, userId: string = this.server.userId): ReferenceDevice {
    const database =
      this.options.createDatabase?.(name) ?? ConvergenceHarness.memoryDatabase(name, this.server);
    const device = new ReferenceDevice({
      name,
      userId,
      scopeId: this.server.scopeId,
      database,
      transport: this.server.transportFor(userId, this.server.scopeId),
      entities: this.server.registry.names(),
    });
    this.devices.push(device);
    return device;
  }

  private static memoryDatabase(_name: string, server: ReferenceSyncServer): DeviceDatabase {
    const database = new MemoryClientDatabase({ entities: [...server.registry.names()] });
    database.seedScope({ id: server.scopeId, userId: server.userId });
    return database;
  }

  /** Pushes and pulls until every device has seen every other device's work (two rounds). */
  async syncAll(): Promise<void> {
    for (const device of this.devices) await device.sync();
    for (const device of this.devices) await device.sync();
  }

  /** One history compaction pass on the server. */
  async compact(keepRecentPerEntity = 20): Promise<{ runs: number; removedRows: number }> {
    return this.server.compact({
      defaultRule: { olderThanMs: 0, keepRecent: keepRecentPerEntity },
    });
  }

  /**
   * Asserts every device holds exactly the server's rows: same ids, same versions, same
   * tombstone state, and deep-equal content fields (bookkeeping columns excluded).
   */
  async assertConverged(
    entities: readonly string[] = [...this.server.registry.names()],
  ): Promise<void> {
    const bookkeeping = new Set([
      'id',
      'storyId',
      'version',
      'createdAt',
      'updatedAt',
      'isDeleted',
      'deletedAt',
    ]);
    for (const entityType of entities) {
      const serverRows = new Map(
        (await this.server.rows(entityType)).map((row) => [String(row.id), row]),
      );
      for (const device of this.devices) {
        const localRows = new Map(device.rowsOf(entityType).map((row) => [String(row.id), row]));
        const missing = [...serverRows.keys()].filter((id) => !localRows.has(id));
        const extra = [...localRows.keys()].filter((id) => !serverRows.has(id));
        if (missing.length || extra.length) {
          throw new Error(
            `convergence: ${device.name} ${entityType} ids diverge (missing ${missing.join(', ') || 'none'}; extra ${extra.join(', ') || 'none'})`,
          );
        }
        for (const [id, serverRow] of serverRows) {
          const localRow = localRows.get(id)!;
          if (Number(localRow.version) !== Number(serverRow.version)) {
            throw new Error(
              `convergence: ${device.name} ${entityType}:${id} version ${String(localRow.version)} != server ${String(serverRow.version)}`,
            );
          }
          if (Boolean(localRow.isDeleted) !== Boolean(serverRow.isDeleted)) {
            throw new Error(
              `convergence: ${device.name} ${entityType}:${id} tombstone state diverges`,
            );
          }
          const keys = new Set([...Object.keys(serverRow), ...Object.keys(localRow)]);
          for (const key of keys) {
            if (bookkeeping.has(key)) continue;
            const serverValue = JSON.stringify(serverRow[key] ?? null);
            const localValue = JSON.stringify(localRow[key] ?? null);
            if (serverValue !== localValue) {
              throw new Error(
                `convergence: ${device.name} ${entityType}:${id}.${key} ${localValue} != server ${serverValue}`,
              );
            }
          }
        }
      }
    }
  }
}
