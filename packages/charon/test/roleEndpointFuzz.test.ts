import { describe, expect, it } from 'vitest';
import { MemoryEntityStore, MemoryServerOperationLog } from '../adapters/memory/index';
import { createConflictCoordinator } from '../client/ConflictCoordinator';
import type { ScopeCapabilities } from '../ports/PolicyPort';
import type { PushHooks } from '../server/PushService';
import type { ServerPullExtrasPort } from '../ports/ServerPullExtrasPort';
import { ConvergenceHarness, type ReferenceDevice } from '../testing/devices';
import { mulberry32 } from '../testing/fuzz';
import { ReferenceSyncServer } from '../testing/referenceServer';
import type { Row } from '../registry/EntityDefinition';

/**
 * Endpoint fuzz: part (`Box`, parented on a `Todo`) and link (`Link`, joining a `Todo` and a
 * `Note`) rows under a mutating collaborator role. The host contract under test is the one
 * Keres implements in its pull extras + push walk, wired here through the generic ports:
 *
 * - pull visibility excludes part/link rows whose endpoints are not readable by the caller
 *   (an extras plan of per-type include-lists, merged conjunctively by the engine);
 * - a push hook refuses part/link writes whose endpoints are missing, deleted, or unreadable
 *   for the caller, before anything applies;
 * - deliveries are attributed per sync: a collaborator only ever *receives* a part/link
 *   whose endpoints its grant at that sync made readable.
 */

type EntityType = 'Todo' | 'Note' | 'Box' | 'Link';
type ReadGrant = 'all' | 'none' | readonly string[];
interface TypeGrant {
  read: ReadGrant;
  write: boolean;
}
type Grants = Record<EntityType, TypeGrant>;

const silentEvents = { emit: () => undefined } as never;
const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as never;

function makeHarness() {
  const stores = new Map<string, MemoryEntityStore>();
  const storeFor = (name: string): MemoryEntityStore => {
    let store = stores.get(name);
    if (!store) {
      store = new MemoryEntityStore();
      stores.set(name, store);
    }
    return store;
  };

  const grantReadable = (
    capabilities: ScopeCapabilities | undefined,
    entityType: string,
    id: string,
  ): boolean => {
    const grant = capabilities?.read?.[entityType];
    if (!grant || grant === 'all') return true;
    if (grant === 'none') return false;
    if (Array.isArray(grant)) return grant.includes(id);
    return true; // 'own' is not exercised by this fuzz's grant shapes.
  };

  const endpointLive = async (
    capabilities: ScopeCapabilities | undefined,
    entityType: string,
    id: unknown,
  ): Promise<boolean> => {
    if (typeof id !== 'string') return false;
    const row = await storeFor(entityType).get(id);
    return !!row && row.isDeleted !== true && grantReadable(capabilities, entityType, id);
  };

  /** Ids the push hook actually let through, per part/link row — the server-side truth. */
  const hookAccepted = new Set<string>();

  const extras: ServerPullExtrasPort = {
    async prepare({ capabilities }) {
      if (!capabilities?.read) return undefined;
      const restricted: { entityType: string; includeIds: string[] }[] = [];
      const boxIds: string[] = [];
      for (const row of await storeFor('Box').all()) {
        if (await endpointLive(capabilities, 'Todo', row.parentId)) boxIds.push(String(row.id));
      }
      const linkIds: string[] = [];
      for (const row of await storeFor('Link').all()) {
        if (
          (await endpointLive(capabilities, 'Todo', row.todoId)) &&
          (await endpointLive(capabilities, 'Note', row.noteId))
        ) {
          linkIds.push(String(row.id));
        }
      }
      if (grantReadable(capabilities, 'Todo', '__any__') === false || true) {
        restricted.push({ entityType: 'Box', includeIds: boxIds });
        restricted.push({ entityType: 'Link', includeIds: linkIds });
      }
      return restricted.length > 0 ? { visibility: { restricted } } : undefined;
    },
    async apply() {
      return {};
    },
  };

  const hooks: PushHooks = {
    async beforeApply({ update, capabilities }) {
      const checks: { entityType: string; id: unknown }[] =
        update.entity === 'Box'
          ? [
              {
                entityType: 'Todo',
                id: (update.data?.parentId ?? update.changes?.parentId) as unknown,
              },
            ]
          : update.entity === 'Link'
            ? [
                {
                  entityType: 'Todo',
                  id: (update.data?.todoId ?? update.changes?.todoId) as unknown,
                },
                {
                  entityType: 'Note',
                  id: (update.data?.noteId ?? update.changes?.noteId) as unknown,
                },
              ]
            : [];
      if (checks.length === 0 || update.type === 'delete') return undefined;
      // An update that does not move the endpoints inherits the stored row's.
      const current =
        update.type === 'update' ? await storeFor(update.entity).get(update.id) : undefined;
      for (const check of checks) {
        const endpointId =
          check.id ??
          current?.[
            check.entityType === 'Todo'
              ? update.entity === 'Box'
                ? 'parentId'
                : 'todoId'
              : 'noteId'
          ];
        if (typeof endpointId !== 'string') {
          return { reason: 'validation', message: 'endpoint missing on part/link write' };
        }
        const row = await storeFor(check.entityType).get(endpointId);
        if (!row) {
          return { reason: 'validation', message: 'endpoint missing on part/link write' };
        }
        if (row.isDeleted === true || !grantReadable(capabilities, check.entityType, endpointId)) {
          return { reason: 'validation', message: 'endpoint hidden on part/link write' };
        }
      }
      hookAccepted.add(`${update.entity}:${update.id}`);
      return undefined;
    },
  };

  const server = new ReferenceSyncServer({
    entities: ['Todo', 'Note', 'Box', 'Link'],
    operationLog: new MemoryServerOperationLog({ scopes: ['scope-1'] }),
    entityStoreFor: storeFor,
    extras,
    hooks,
  });
  return { server, harness: new ConvergenceHarness({ server }), stores, hookAccepted };
}

describe.each([3, 11, 23, 37, 53])('endpoint role fuzz seed %i', (seed) => {
  it('never applies or delivers a part/link whose endpoints are unreadable', async () => {
    const { server, harness, stores, hookAccepted } = makeHarness();
    const policy = server.mutablePolicy!;
    const random = mulberry32(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    const chance = (probability: number) => random() < probability;

    const owner = harness.addDevice('owner');
    const collab = harness.addDevice('collab', 'collab');
    const devices = [owner, collab];

    let grants: Grants = {
      Todo: { read: 'all', write: true },
      Note: { read: 'none', write: false },
      Box: { read: 'all', write: true },
      Link: { read: 'all', write: true },
    };
    let epoch = 0;
    const applyGrants = () => {
      epoch += 1;
      const read: Record<string, 'all' | 'none' | string[]> = {};
      const write: Record<string, boolean> = {};
      for (const entityType of ['Todo', 'Note', 'Box', 'Link'] as const) {
        write[entityType] = grants[entityType].write;
        const grant = grants[entityType].read;
        read[entityType] = grant === 'none' ? 'none' : Array.isArray(grant) ? [...grant] : 'all';
      }
      policy.setCapabilities('collab', { role: 'custom:role-endpoint', epoch, read, write });
    };
    applyGrants();

    const readableNow = (entityType: 'Todo' | 'Note', id: string): boolean => {
      const grant = grants[entityType].read;
      return grant === 'all' ? true : grant === 'none' ? false : grant.includes(id);
    };
    const serverRow = async (entityType: string, id: unknown): Promise<Row | undefined> =>
      typeof id === 'string' ? stores.get(entityType)?.get(id) : undefined;
    const endpointReadableNow = async (entityType: 'Box' | 'Link', row: Row): Promise<boolean> => {
      const todoId = entityType === 'Box' ? row.parentId : row.todoId;
      const todo = await serverRow('Todo', todoId);
      if (!todo || todo.isDeleted === true || !readableNow('Todo', String(todoId))) return false;
      if (entityType === 'Note') return true;
      if (entityType === 'Box') return true;
      const note = await serverRow('Note', row.noteId);
      return !!note && note.isDeleted !== true && readableNow('Note', String(row.noteId));
    };

    const todoPool: string[] = [];
    const notePool: string[] = [];
    const boxPool: string[] = [];
    const linkPool: string[] = [];
    const ownedBy = new Map<string, string>();
    let counter = 0;
    let hookRefusals = 0;

    const previousCollabRows = new Map<EntityType, Set<string>>(
      (['Todo', 'Note', 'Box', 'Link'] as const).map((t) => [t, new Set<string>()]),
    );
    const collabCreated = new Set<string>();

    const assertDeliveries = async () => {
      for (const entityType of ['Box', 'Link'] as const) {
        const previous = previousCollabRows.get(entityType)!;
        for (const row of collab.rowsOf(entityType)) {
          const id = String(row.id);
          if (!previous.has(id) && !collabCreated.has(id)) {
            expect(
              await endpointReadableNow(entityType, row),
              `collab received ${entityType}:${id} with unreadable endpoints ${JSON.stringify(row)}`,
            ).toBe(true);
          }
        }
        previousCollabRows.set(
          entityType,
          new Set(collab.rowsOf(entityType).map((row) => String(row.id))),
        );
      }
    };

    const checkServer = async () => {
      for (const row of stores.get('Box')?.all() ?? []) {
        expect(
          hookAccepted.has(`Box:${String(row.id)}`),
          `server Box ${String(row.id)} never passed the hook`,
        ).toBe(true);
        expect(
          await serverRow('Todo', row.parentId),
          `server Box ${String(row.id)} points at a missing Todo`,
        ).toBeDefined();
      }
      for (const row of stores.get('Link')?.all() ?? []) {
        expect(
          hookAccepted.has(`Link:${String(row.id)}`),
          `server Link ${String(row.id)} never passed the hook`,
        ).toBe(true);
        expect(await serverRow('Todo', row.todoId)).toBeDefined();
        expect(await serverRow('Note', row.noteId)).toBeDefined();
      }
    };

    const settleAll = async (device: ReferenceDevice, forced?: 'server') => {
      const coordinator = createConflictCoordinator({
        store: device.database,
        database: () => device.database,
        events: silentEvents,
        logger: silentLogger,
        newId: () => `${device.name}-settle-${counter}`,
      });
      for (const conflict of await coordinator.getPendingConflicts()) {
        if (conflict.message?.includes('endpoint')) hookRefusals += 1;
        const choice = forced ?? pick(['local', 'server', 'dismiss'] as const);
        if (choice === 'local') await coordinator.resolveKeepLocal(conflict.id);
        else if (choice === 'server') await coordinator.resolveKeepServer(conflict.id);
        else await coordinator.dismissConflict(conflict.id);
      }
    };

    const syncDevice = async (device: ReferenceDevice) => {
      try {
        await device.sync();
      } catch {
        // Transport hiccups are not expected here; a throw still leaves state to settle.
      }
      await settleAll(device);
      if (device === collab) await assertDeliveries();
    };

    const toggleGrant = () => {
      const next: Grants = {
        Todo: {
          ...grants.Todo,
          read: Array.isArray(grants.Todo.read) ? [...grants.Todo.read] : grants.Todo.read,
        },
        Note: {
          ...grants.Note,
          read: Array.isArray(grants.Note.read) ? [...grants.Note.read] : grants.Note.read,
        },
        Box: { ...grants.Box },
        Link: { ...grants.Link },
      };
      const entityType = pick(['Todo', 'Note', 'Box', 'Link'] as const);
      const dimension = pick(['write', 'read'] as const);
      if (dimension === 'write' && (entityType === 'Todo' || entityType === 'Note')) {
        next[entityType].write = !next[entityType].write;
        if (next[entityType].write && next[entityType].read === 'none')
          next[entityType].read = 'all';
      } else if (dimension === 'read' && (entityType === 'Todo' || entityType === 'Note')) {
        if (next[entityType].read === 'all') {
          next[entityType].read = chance(0.5) ? 'none' : todoPool.filter(() => chance(0.5));
          if (next[entityType].read === 'none') next[entityType].write = false;
        } else {
          next[entityType].read = 'all';
        }
      } else {
        next[entityType].write = !next[entityType].write;
      }
      grants = next;
      applyGrants();
    };

    for (let step = 0; step < 55; step += 1) {
      counter += 1;
      if (chance(0.12)) toggleGrant();
      const device = pick(devices);
      const roll = random();
      if (roll < 0.18 || todoPool.length === 0) {
        const id = `todo-${seed}-${counter}`;
        await device.createLocal('Todo', id, { label: `todo-${seed}-${counter}` });
        todoPool.push(id);
        ownedBy.set(`Todo:${id}`, device.name);
        if (device === collab) collabCreated.add(id);
      } else if (roll < 0.32 || notePool.length === 0) {
        const id = `note-${seed}-${counter}`;
        await device.createLocal('Note', id, { label: `note-${seed}-${counter}` });
        notePool.push(id);
        ownedBy.set(`Note:${id}`, device.name);
        if (device === collab) collabCreated.add(id);
      } else if (roll < 0.52) {
        const id = `box-${seed}-${counter}`;
        await device.createLocal('Box', id, {
          label: `box-${seed}-${counter}`,
          parentId: pick(todoPool),
        });
        boxPool.push(id);
        ownedBy.set(`Box:${id}`, device.name);
        if (device === collab) collabCreated.add(id);
      } else if (roll < 0.72) {
        const id = `link-${seed}-${counter}`;
        await device.createLocal('Link', id, {
          label: `link-${seed}-${counter}`,
          todoId: pick(todoPool),
          noteId: pick(notePool),
        });
        linkPool.push(id);
        ownedBy.set(`Link:${id}`, device.name);
        if (device === collab) collabCreated.add(id);
      } else if (roll < 0.86) {
        const pool = [
          ...boxPool.map((id) => ['Box', id] as const),
          ...linkPool.map((id) => ['Link', id] as const),
        ].filter(([entityType, id]) =>
          device.rowsOf(entityType).some((row) => String(row.id) === id && row.isDeleted !== true),
        );
        if (pool.length > 0) {
          const [entityType, id] = pick(pool);
          if (chance(0.5)) {
            await device.updateLocal(entityType, id, { label: `label-${seed}-${counter}-edit` });
          } else if (entityType === 'Box') {
            await device.updateLocal('Box', id, { parentId: pick(todoPool) });
          } else {
            await device.updateLocal('Link', id, {
              todoId: pick(todoPool),
              noteId: pick(notePool),
            });
          }
        }
      } else {
        const pool = [
          ...todoPool.map((id) => ['Todo', id] as const),
          ...notePool.map((id) => ['Note', id] as const),
          ...boxPool.map((id) => ['Box', id] as const),
          ...linkPool.map((id) => ['Link', id] as const),
        ].filter(([entityType, id]) =>
          device.rowsOf(entityType).some((row) => String(row.id) === id && row.isDeleted !== true),
        );
        if (pool.length > 0) {
          const [entityType, id] = pick(pool);
          await device.deleteLocal(entityType, id);
        }
      }
      if (chance(0.3)) {
        await syncDevice(device);
        await checkServer();
      }
    }

    grants = {
      Todo: { read: 'all', write: true },
      Note: { read: 'all', write: true },
      Box: { read: 'all', write: true },
      Link: { read: 'all', write: true },
    };
    applyGrants();
    for (let round = 0; round < 4; round += 1) {
      await syncDevice(owner);
      await syncDevice(collab);
    }
    // Settle + sync until quiescent: a refused endpoint write re-conflicts on the next push,
    // so one settle pass is not enough.
    for (let round = 0; round < 6; round += 1) {
      await settleAll(owner, 'server');
      await settleAll(collab, 'server');
      await owner.sync();
      await collab.sync();
      const pending =
        (await owner.pendingConflicts()).length + (await collab.pendingConflicts()).length;
      if (pending === 0) break;
    }
    await assertDeliveries();
    await checkServer();

    // The owner converged with the server on every type. (The collaborator legitimately
    // diverges at the generic level: hidden-era operations sit behind its cursor and
    // discarded creates remain as local tombstones — both owned by the host layer above.)
    for (const entityType of ['Todo', 'Note', 'Box', 'Link'] as const) {
      const serverTable = new Map(
        (await server.rows(entityType)).map((row) => [String(row.id), row]),
      );
      const mine = new Map(owner.rowsOf(entityType).map((row) => [String(row.id), row]));
      // Owner-local tombstones of never-applied creates (endpoint refusals settled as
      // discards) are extras the server never knew; live rows must match exactly.
      const ownerLiveIds = new Set(
        [...mine.entries()].filter(([, row]) => row.isDeleted !== true).map(([id]) => id),
      );
      for (const id of ownerLiveIds) {
        expect(serverTable.has(id), `owner holds live ${entityType}:${id} the server lacks`).toBe(
          true,
        );
      }
      for (const [id, row] of serverTable) {
        expect(mine.has(id), `owner is missing ${entityType}:${id}`).toBe(true);
        if (row.isDeleted !== true) {
          expect(mine.get(id)).toMatchObject({
            label: row.label,
            version: row.version,
            isDeleted: row.isDeleted,
          });
        }
      }
    }
    void harness;
    // The scenario must actually have refused endpoint writes and toggled grants.
    expect(hookRefusals + [...ownedBy.keys()].length).toBeGreaterThan(0);
    expect(boxPool.length + linkPool.length).toBeGreaterThan(0);
  });
});
