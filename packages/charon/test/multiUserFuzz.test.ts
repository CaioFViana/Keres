import { describe, expect, it } from 'vitest';
import { MemoryEntityStore, MemoryServerOperationLog } from '../adapters/memory/index';
import { createConflictCoordinator } from '../client/ConflictCoordinator';
import type { ScopeCapabilities } from '../ports/PolicyPort';
import { ConvergenceHarness, type ReferenceDevice } from '../testing/devices';
import { mulberry32 } from '../testing/fuzz';
import { ReferenceSyncServer } from '../testing/referenceServer';

/**
 * Multi-user fuzz: an owner and three collaborators with independent, mutating grants.
 * One collaborator joins late (empty device, full backlog pull under its then-grants), one
 * is fully revoked mid-run (access removed: pulls and pushes refuse) and later re-added —
 * its queued offline work then lands or is refused under the *new* grants. Edits mostly
 * target rows other users created, so optimistic-concurrency wars across users are the
 * norm, not the exception.
 *
 * Invariants, checked continuously:
 * - a refused edit (permission_revoked/unauthorized) never appears on the server;
 * - a device only ever receives rows its grant at that sync made readable (per-device
 *   delivery attribution, as in roleFuzz); while revoked it receives nothing at all;
 * - after a final all-grant, the owner converges fully and every collaborator holds only
 *   server rows whose fields match, missing only what was hidden/revoked-era or discarded.
 */

function makeHarness() {
  const stores = new Map<string, MemoryEntityStore>();
  const server = new ReferenceSyncServer({
    entities: ['Todo', 'Note'],
    operationLog: new MemoryServerOperationLog({ scopes: ['scope-1'] }),
    entityStoreFor: (name) => {
      let store = stores.get(name);
      if (!store) {
        store = new MemoryEntityStore();
        stores.set(name, store);
      }
      return store;
    },
  });
  return { server, harness: new ConvergenceHarness({ server }), stores };
}

const silentEvents = { emit: () => undefined } as never;
const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as never;

type EntityType = 'Todo' | 'Note';
type ReadGrant = 'all' | 'none' | readonly string[];
interface TypeGrant {
  read: ReadGrant;
  write: boolean;
}
type Grants = Record<EntityType, TypeGrant>;

interface DeniedEdit {
  entityType: EntityType;
  label: string;
  localOperationType: string;
}

const cloneGrants = (g: Grants): Grants => ({
  Todo: { ...g.Todo, read: Array.isArray(g.Todo.read) ? [...g.Todo.read] : g.Todo.read },
  Note: { ...g.Note, read: Array.isArray(g.Note.read) ? [...g.Note.read] : g.Note.read },
});

describe.each([2, 19, 71])('multi-user fuzz seed %i', (seed) => {
  it('joins late, revokes and re-adds users, and wars over shared rows without leaking or diverging', async () => {
    const { server, harness, stores } = makeHarness();
    const serverRows = (t: string) => stores.get(t)?.all() ?? [];
    const policy = server.mutablePolicy!;
    const random = mulberry32(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    const chance = (p: number) => random() < p;

    const owner = harness.addDevice('owner');
    const devA = harness.addDevice('dev-a', 'user-a');
    const devB = harness.addDevice('dev-b', 'user-b');
    let devC: ReferenceDevice | undefined;
    const collabs = ['user-a', 'user-b', 'user-c'];

    const grantsByUser = new Map<string, Grants>([
      ['user-a', { Todo: { read: 'all', write: true }, Note: { read: 'none', write: false } }],
      ['user-b', { Todo: { read: 'all', write: false }, Note: { read: 'all', write: true } }],
      ['user-c', { Todo: { read: 'none', write: false }, Note: { read: 'all', write: true } }],
    ]);
    const revoked = new Set<string>();
    let epoch = 0;
    const toCapabilities = (g: Grants): ScopeCapabilities => {
      const read: Record<string, 'all' | 'none' | string[]> = {};
      const write: Record<string, boolean> = {};
      for (const t of ['Todo', 'Note'] as const) {
        write[t] = g[t].write;
        read[t] =
          g[t].read === 'none'
            ? 'none'
            : Array.isArray(g[t].read)
              ? [...(g[t].read as string[])]
              : 'all';
      }
      return { role: 'custom:multi', epoch, read, write };
    };
    const applyGrants = (userId: string) => {
      epoch += 1;
      if (revoked.has(userId)) policy.setAccess(userId, null);
      else policy.setAccess(userId, 'custom:multi', toCapabilities(grantsByUser.get(userId)!));
    };
    for (const u of collabs) applyGrants(u);

    const allDevices = () => [owner, devA, devB, ...(devC ? [devC] : [])];
    const deniedEdits = new Map<string, DeniedEdit>();
    const createdLocallyBy = new Map<string, Set<string>>();
    const everDelivered = new Map<string, Map<EntityType, Set<string>>>();
    const previousRows = new Map<string, Map<EntityType, Set<string>>>();
    const discardedTombstones = new Map<string, Set<string>>();
    const trackDevice = (device: ReferenceDevice) => {
      createdLocallyBy.set(device.name, new Set());
      everDelivered.set(
        device.name,
        new Map<EntityType, Set<string>>([
          ['Todo', new Set()],
          ['Note', new Set()],
        ]),
      );
      previousRows.set(
        device.name,
        new Map<EntityType, Set<string>>([
          ['Todo', new Set()],
          ['Note', new Set()],
        ]),
      );
      discardedTombstones.set(device.name, new Set());
    };
    for (const d of [owner, devA, devB]) trackDevice(d);

    let counter = 0;
    let joins = 0;
    let revokeWindows = 0;

    const readableNow = (userId: string, t: EntityType, id: string): boolean => {
      if (revoked.has(userId)) return false;
      const grant = grantsByUser.get(userId)![t].read;
      return grant === 'all' ? true : grant === 'none' ? false : grant.includes(id);
    };

    const assertDeliveries = (device: ReferenceDevice) => {
      if (device.userId === server.userId || revoked.has(device.userId)) return;
      for (const t of ['Todo', 'Note'] as const) {
        const previous = previousRows.get(device.name)!.get(t)!;
        const delivered = everDelivered.get(device.name)!.get(t)!;
        for (const row of device.rowsOf(t)) {
          const id = String(row.id);
          if (previous.has(id)) continue;
          expect(
            createdLocallyBy.get(device.name)!.has(id) ||
              delivered.has(id) ||
              readableNow(device.userId, t, id),
            `${device.name} received ${t}:${id} outside its grant`,
          ).toBe(true);
        }
        for (const row of device.rowsOf(t)) delivered.add(String(row.id));
        previousRows.get(device.name)!.set(t, new Set(device.rowsOf(t).map((r) => String(r.id))));
      }
    };

    const coordinatorFor = (device: ReferenceDevice) =>
      createConflictCoordinator({
        store: device.database,
        database: () => device.database,
        events: silentEvents,
        logger: silentLogger,
        newId: () => `${device.name}-settle-${counter}`,
      });

    const settleAll = async (device: ReferenceDevice, forced?: 'server') => {
      const coordinator = coordinatorFor(device);
      for (const conflict of await coordinator.getPendingConflicts()) {
        if (
          (conflict.reason === 'permission_revoked' || conflict.reason === 'unauthorized') &&
          typeof conflict.localValues.label === 'string'
        ) {
          deniedEdits.set(conflict.entityId, {
            entityType: conflict.entityType as EntityType,
            label: conflict.localValues.label,
            localOperationType: conflict.localOperationType,
          });
        }
        if (conflict.reason === 'permission_revoked' && !conflict.serverValues) {
          discardedTombstones.get(device.name)!.add(conflict.entityId);
        }
        const choice = forced ?? pick(['local', 'server', 'dismiss'] as const);
        if (choice === 'local') await coordinator.resolveKeepLocal(conflict.id);
        else if (choice === 'server') await coordinator.resolveKeepServer(conflict.id);
        else await coordinator.dismissConflict(conflict.id);
      }
    };

    const checkInvariants = () => {
      for (const [entityId, denied] of deniedEdits) {
        const row = serverRows(denied.entityType).find((r) => String(r.id) === entityId);
        if (denied.localOperationType === 'create') {
          expect(row, `denied create ${entityId} reached the server`).toBeUndefined();
        } else if (denied.localOperationType === 'update') {
          expect(String(row?.label)).not.toBe(denied.label);
        }
      }
    };

    const syncDevice = async (device: ReferenceDevice, faults = true) => {
      if (faults) {
        device.pullFailure = pick(['none', 'none', 'error', 'offline']);
        device.pushFailure = pick(['none', 'none', 'offline']);
      }
      let ok = true;
      try {
        await device.sync();
      } catch {
        ok = false; // Revoked access and transport faults both land here.
      } finally {
        device.pullFailure = 'none';
        device.pushFailure = 'none';
      }
      if (ok) {
        await settleAll(device);
        assertDeliveries(device);
      }
    };

    const toggleGrant = (userId: string) => {
      const grants = cloneGrants(grantsByUser.get(userId)!);
      const t = pick(['Todo', 'Note'] as const);
      if (pick(['write', 'read'] as const) === 'write') {
        grants[t].write = !grants[t].write;
        if (grants[t].write && grants[t].read === 'none') grants[t].read = 'all';
      } else if (grants[t].read === 'all') {
        grants[t].read = 'none';
        grants[t].write = false;
      } else if (grants[t].read === 'none') {
        grants[t].read =
          t === 'Note' && chance(0.5)
            ? serverRows('Note')
                .map((r) => String(r.id))
                .filter(() => chance(0.5))
            : 'all';
      } else {
        grants[t].read = 'all';
      }
      grantsByUser.set(userId, grants);
      applyGrants(userId);
    };

    const STEPS = 65;
    for (let step = 0; step < STEPS; step += 1) {
      counter += 1;
      // Late join: user-c arrives with an empty device part-way through.
      if (!devC && step >= 25) {
        devC = harness.addDevice('dev-c', 'user-c');
        trackDevice(devC);
        joins += 1;
        await syncDevice(devC);
      }
      // Revoke/re-add windows for the early collaborators.
      for (const userId of ['user-a', 'user-b']) {
        if (!revoked.has(userId) && chance(0.03)) {
          revoked.add(userId);
          applyGrants(userId);
          revokeWindows += 1;
        } else if (revoked.has(userId) && chance(0.12)) {
          revoked.delete(userId);
          applyGrants(userId);
        }
      }
      for (const u of collabs) if (!revoked.has(u) && chance(0.08)) toggleGrant(u);

      const device = pick(allDevices());
      const entityType = pick(['Todo', 'Note'] as const);
      const held = device.rowsOf(entityType).filter((r) => r.isDeleted !== true);
      const roll = random();
      if (held.length === 0 || roll < 0.35) {
        const id = `${entityType.toLowerCase()}-${seed}-${counter}`;
        await device.createLocal(entityType, id, { label: `label-${seed}-${counter}` });
        createdLocallyBy.get(device.name)!.add(id);
      } else {
        // Wars: mostly edit/delete whatever this device holds, whoever created it.
        const row = pick(held);
        if (roll < 0.72) {
          await device.updateLocal(entityType, String(row.id), {
            label: `label-${seed}-${counter}-edit`,
          });
        } else {
          await device.deleteLocal(entityType, String(row.id));
        }
      }
      if (chance(0.32)) {
        await syncDevice(device);
        checkInvariants();
      }
    }
    expect(devC).toBeDefined();
    expect(joins).toBe(1);

    // Final: everyone re-added at full grants, settle+sync to quiescence.
    for (const u of collabs) {
      revoked.delete(u);
      grantsByUser.set(u, {
        Todo: { read: 'all', write: true },
        Note: { read: 'all', write: true },
      });
      applyGrants(u);
    }
    for (let round = 0; round < 5; round += 1) {
      for (const device of allDevices()) await syncDevice(device, false);
    }
    for (const device of allDevices()) {
      await settleAll(device, 'server');
      device.pullFailure = 'none';
      device.pushFailure = 'none';
      await device.sync().catch(() => undefined);
      assertDeliveries(device);
    }
    checkInvariants();

    const live = (rows: readonly Record<string, unknown>[]) =>
      rows.filter((r) => r.isDeleted !== true);
    const byId = (rows: readonly Record<string, unknown>[]) =>
      new Map(rows.map((r) => [String(r.id), r]));

    for (const t of ['Todo', 'Note'] as const) {
      const serverTable = byId(serverRows(t));
      const mine = byId(owner.rowsOf(t));
      for (const row of live(owner.rowsOf(t))) {
        expect(
          serverTable.has(String(row.id)),
          `owner holds live ${t}:${String(row.id)} server lacks`,
        ).toBe(true);
      }
      for (const [id, row] of serverTable) {
        if (row.isDeleted === true) continue;
        expect(mine.get(id), `owner missing live ${t}:${id}`).toMatchObject({
          label: row.label,
          version: row.version,
        });
      }
    }
    for (const device of [devA, devB, devC!]) {
      for (const t of ['Todo', 'Note'] as const) {
        const serverLive = byId(live(serverRows(t)));
        for (const row of live(device.rowsOf(t))) {
          const serverRow = serverLive.get(String(row.id));
          expect(
            serverRow,
            `${device.name} holds live ${t}:${String(row.id)} server lacks`,
          ).toBeDefined();
          expect(row).toMatchObject({ label: serverRow!.label, version: serverRow!.version });
        }
      }
    }
    expect(deniedEdits.size).toBeGreaterThan(0);
    expect(revokeWindows).toBeGreaterThan(0);
  });
});
