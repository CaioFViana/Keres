import { describe, expect, it } from 'vitest';
import { MemoryEntityStore, MemoryServerOperationLog } from '../adapters/memory/index';
import { createConflictCoordinator } from '../client/ConflictCoordinator';
import type { ScopeCapabilities } from '../ports/PolicyPort';
import { ConvergenceHarness, type ReferenceDevice } from '../testing/devices';
import { mulberry32 } from '../testing/fuzz';
import { ReferenceSyncServer } from '../testing/referenceServer';

/**
 * Role fuzz (v2): two collaborators with *different*, independently mutating grants edit
 * offline through transport faults while the owner flips read/write grants mid-run —
 * including allowlist (`id[]`) reads. Settlements of refused work are chosen at random
 * (keep mine / keep server / dismiss). The invariants are the feature's contract, checked
 * continuously, not just at the end:
 *
 * - the server never applies an edit the grants denied (denied creates stay absent, denied
 *   updates never show their label, denied deletes leave the live row untouched);
 * - a device only ever *receives* rows its grant at that sync made readable (rows it created
 *   itself aside) — delivery attribution is diffed per sync, so a hidden type, a removed
 *   allowlist entry, or a link to a hidden endpoint cannot leak through a later pull;
 * - after a final all-grant, both users converge on everything the generic engine can
 *   deliver (rows whose only operations predate a reveal stay behind the cursor on a plain
 *   pull — the host reveal snapshot is the Keres layer's job, fuzzed there).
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
  /** For a denied delete: the server label that must survive (owner edits aside); null = no server row then. */
  serverLabelAtDenial?: string | null;
}

const cloneGrants = (grants: Grants): Grants => ({
  Todo: {
    ...grants.Todo,
    read: Array.isArray(grants.Todo.read) ? [...grants.Todo.read] : grants.Todo.read,
  },
  Note: {
    ...grants.Note,
    read: Array.isArray(grants.Note.read) ? [...grants.Note.read] : grants.Note.read,
  },
});

function toCapabilities(grants: Grants, epoch: number): ScopeCapabilities {
  const read: Record<string, 'all' | 'none' | string[]> = {};
  const write: Record<string, boolean> = {};
  for (const entityType of ['Todo', 'Note'] as const) {
    const grant = grants[entityType];
    write[entityType] = grant.write;
    if (grant.read === 'none') read[entityType] = 'none';
    else if (Array.isArray(grant.read)) read[entityType] = [...grant.read];
    else read[entityType] = 'all';
  }
  return { role: 'custom:role-fuzz', epoch, read, write };
}

describe.each([1, 7, 42, 99, 2024, 31337])('role fuzz v2 seed %i', (seed) => {
  it('denied work never lands, deliveries stay inside the grant, and final grants reconverge', async () => {
    const { server, harness, stores } = makeHarness();
    const serverRows = (entityType: string) => stores.get(entityType)?.all() ?? [];
    const policy = server.mutablePolicy!;
    const random = mulberry32(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    const chance = (probability: number) => random() < probability;

    // Two collaborators, two devices for A (same user), one for B (different user/grants).
    const owner = harness.addDevice('owner');
    const collabA1 = harness.addDevice('collab-a1', 'collab-a');
    const collabA2 = harness.addDevice('collab-a2', 'collab-a');
    const collabB = harness.addDevice('collab-b', 'collab-b');

    // Grant model mirrors the Keres role store: one grant per type, and write implies
    // readable (an allowlist read never carries write). The generic port could express
    // read-none + write, but no host grant produces it, and its discard semantics diverge
    // by design (a snapshot-less discard tombstones a row the server may still hold).
    const grantsByUser = new Map<string, Grants>([
      ['collab-a', { Todo: { read: 'all', write: true }, Note: { read: 'none', write: false } }],
      ['collab-b', { Todo: { read: 'none', write: false }, Note: { read: 'all', write: true } }],
    ]);
    let epoch = 0;
    const applyGrants = (userId: string) => {
      epoch += 1;
      policy.setCapabilities(userId, toCapabilities(grantsByUser.get(userId)!, epoch));
    };
    for (const userId of grantsByUser.keys()) applyGrants(userId);

    const allDevices = [owner, collabA1, collabA2, collabB];

    const deniedEdits = new Map<string, DeniedEdit>(); // entityId -> denial
    const ownerEditedIds = new Set<string>();
    const ownedBy = new Map<string, string>(); // `${type}:${id}` -> device name
    const createdLocallyBy = new Map<string, Set<string>>(); // device name -> ids
    // Delivery is per device: the two devices of one user have independent cursors, so a row
    // one of them received can legitimately sit behind the other's cursor forever.
    const everDelivered = new Map<string, Map<EntityType, Set<string>>>();
    for (const device of allDevices) {
      everDelivered.set(
        device.name,
        new Map<EntityType, Set<string>>([
          ['Todo', new Set()],
          ['Note', new Set()],
        ]),
      );
    }
    const previousRows = new Map<string, Map<EntityType, Set<string>>>();
    for (const device of allDevices) {
      previousRows.set(
        device.name,
        new Map<EntityType, Set<string>>([
          ['Todo', new Set()],
          ['Note', new Set()],
        ]),
      );
      createdLocallyBy.set(device.name, new Set());
    }
    let counter = 0;
    let toggles = 0;

    const readableNow = (userId: string, entityType: EntityType, id: string): boolean => {
      const grant = grantsByUser.get(userId)![entityType].read;
      if (grant === 'all') return true;
      if (grant === 'none') return false;
      return grant.includes(id);
    };

    /** Delivery attribution: ids newly appearing on a collaborator device after its sync. */
    const assertDeliveries = (device: ReferenceDevice) => {
      if (device.userId === server.userId) return;
      for (const entityType of ['Todo', 'Note'] as const) {
        const previous = previousRows.get(device.name)!.get(entityType)!;
        const delivered = everDelivered.get(device.name)!.get(entityType)!;
        for (const row of device.rowsOf(entityType)) {
          const id = String(row.id);
          if (previous.has(id)) continue;
          const ownCreate = createdLocallyBy.get(device.name)!.has(id);
          expect(
            ownCreate || delivered.has(id) || readableNow(device.userId, entityType, id),
            `${device.name} received ${entityType}:${id} outside its grant ` +
              `(read=${JSON.stringify(grantsByUser.get(device.userId)![entityType].read)})`,
          ).toBe(true);
        }
        for (const row of device.rowsOf(entityType)) delivered.add(String(row.id));
        previousRows.set(
          device.name,
          previousRows
            .get(device.name)!
            .set(entityType, new Set(device.rowsOf(entityType).map((row) => String(row.id)))),
        );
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

    /** Settles every pending conflict at random; records permission_revoked denials first. */
    // Ids a snapshot-less permission_revoked discard tombstoned on this device. The server
    // row may still be live (unreadable at denial time); on a plain pull it never returns.
    // That prospective divergence is the documented generic-engine semantics — the host
    // reveal/purge layer owns healing it, fuzzed at the Keres level.
    const discardedTombstones = new Map<string, Set<string>>(
      allDevices.map((device) => [device.name, new Set<string>()]),
    );

    const settleAll = async (
      device: ReferenceDevice,
      forcedChoice?: 'local' | 'server' | 'dismiss',
    ) => {
      const coordinator = coordinatorFor(device);
      for (const conflict of await coordinator.getPendingConflicts()) {
        if (conflict.reason === 'permission_revoked' && !conflict.serverValues) {
          discardedTombstones.get(device.name)!.add(conflict.entityId);
        }
        if (
          conflict.reason === 'permission_revoked' &&
          typeof conflict.localValues.label === 'string'
        ) {
          const serverRow = serverRows(conflict.entityType).find(
            (row) => String(row.id) === conflict.entityId,
          );
          deniedEdits.set(conflict.entityId, {
            entityType: conflict.entityType as EntityType,
            label: conflict.localValues.label,
            localOperationType: conflict.localOperationType,
            serverLabelAtDenial:
              conflict.localOperationType === 'delete'
                ? serverRow
                  ? String(serverRow.label ?? '')
                  : null
                : undefined,
          });
          // A denied delete of a row the server holds must leave it live; of a row whose
          // create never landed, server absence is the correct outcome.
          if (conflict.localOperationType === 'delete' && serverRow) {
            expect(serverRow.isDeleted, `denied delete of ${conflict.entityId} applied`).not.toBe(
              true,
            );
          }
        }
        const choice = forcedChoice ?? pick(['local', 'server', 'dismiss'] as const);
        if (choice === 'local') await coordinator.resolveKeepLocal(conflict.id);
        else if (choice === 'server') await coordinator.resolveKeepServer(conflict.id);
        else await coordinator.dismissConflict(conflict.id);
      }
    };

    const checkInvariants = () => {
      for (const [entityId, denied] of deniedEdits) {
        const serverRow = serverRows(denied.entityType).find((row) => String(row.id) === entityId);
        if (denied.localOperationType === 'create') {
          expect(serverRow, `denied create ${entityId} reached the server`).toBeUndefined();
        } else if (denied.localOperationType === 'update') {
          expect(
            String(serverRow?.label),
            `denied edit ${denied.label} reached the server`,
          ).not.toBe(denied.label);
        } else if (denied.localOperationType === 'delete' && !ownerEditedIds.has(entityId)) {
          if (denied.serverLabelAtDenial === null) {
            expect(serverRow, `denied delete of a never-applied row appeared`).toBeUndefined();
          } else {
            expect(String(serverRow?.label), `denied delete changed ${entityId}`).toBe(
              denied.serverLabelAtDenial,
            );
            expect(serverRow?.isDeleted).not.toBe(true);
          }
        }
      }
    };

    const syncDevice = async (device: ReferenceDevice, faults = true) => {
      if (faults) {
        device.pullFailure = pick(['none', 'none', 'none', 'error', 'offline']);
        device.pushFailure = pick(['none', 'none', 'none', 'offline', 'lose-response']);
      }
      try {
        await device.sync();
      } catch {
        // Transport faults are part of the scenario; the next cycle retries.
      } finally {
        device.pullFailure = 'none';
        device.pushFailure = 'none';
      }
      await settleAll(device);
      assertDeliveries(device);
    };

    const toggleRandomGrant = (userId: string) => {
      const grants = cloneGrants(grantsByUser.get(userId)!);
      const entityType = pick(['Todo', 'Note'] as const);
      const dimension = pick(['write', 'read'] as const);
      if (dimension === 'write') {
        grants[entityType].write = !grants[entityType].write;
        if (grants[entityType].write && grants[entityType].read === 'none') {
          grants[entityType].read = 'all';
        }
      } else if (grants[entityType].read === 'all') {
        grants[entityType].read = 'none';
        grants[entityType].write = false;
      } else if (grants[entityType].read === 'none') {
        if (entityType === 'Note' && chance(0.5)) {
          const noteIds = serverRows('Note').map((row) => String(row.id));
          const subset = noteIds.filter(() => chance(0.5));
          grants.Note.read = subset;
        } else {
          grants[entityType].read = 'all';
        }
      } else {
        grants[entityType].read = 'all';
      }
      grantsByUser.set(userId, grants);
      applyGrants(userId);
      toggles += 1;
    };

    for (let step = 0; step < 60; step += 1) {
      counter += 1;
      for (const userId of grantsByUser.keys()) {
        if (chance(0.1)) toggleRandomGrant(userId);
      }
      const device = pick(allDevices);
      const entityType = pick(['Todo', 'Note'] as const);
      const held = device.rowsOf(entityType).filter((row) => row.isDeleted !== true);
      const ownLive = held.filter(
        (row) => ownedBy.get(`${entityType}:${String(row.id)}`) === device.name,
      );
      const roll = random();
      if (held.length === 0 || roll < 0.4) {
        const id = `${entityType.toLowerCase()}-${seed}-${counter}`;
        await device.createLocal(entityType, id, { label: `label-${seed}-${counter}` });
        ownedBy.set(`${entityType}:${id}`, device.name);
        createdLocallyBy.get(device.name)!.add(id);
      } else {
        // Mostly edit own rows; sometimes another device's row (OCC × permission interplay).
        const pool = ownLive.length > 0 && roll < 0.85 ? ownLive : held;
        const row = pick(pool);
        if (roll < 0.75) {
          await device.updateLocal(entityType, String(row.id), {
            label: `label-${seed}-${counter}-edit`,
          });
          if (device === owner) ownerEditedIds.add(String(row.id));
        } else {
          await device.deleteLocal(entityType, String(row.id));
        }
      }
      if (chance(0.3)) {
        await syncDevice(device);
        checkInvariants();
      }
    }

    // Final all-grant, settle, sync: everything deliverable converges.
    for (const userId of grantsByUser.keys()) {
      grantsByUser.set(userId, {
        Todo: { read: 'all', write: true },
        Note: { read: 'all', write: true },
      });
      applyGrants(userId);
    }
    for (let round = 0; round < 4; round += 1) {
      for (const device of allDevices) {
        await syncDevice(device, false);
      }
    }
    // Any rebased operation a last-round keep-mine settlement queued still needs its push:
    // finish with accept-server settlements, then one clean cycle for everyone.
    for (const device of allDevices) {
      await settleAll(device, 'server');
      device.pullFailure = 'none';
      device.pushFailure = 'none';
      await device.sync();
      assertDeliveries(device);
    }
    checkInvariants();

    const live = (rows: readonly Record<string, unknown>[]) =>
      rows.filter((row) => row.isDeleted !== true);
    const byId = (rows: readonly Record<string, unknown>[]) =>
      new Map(rows.map((row) => [String(row.id), row]));

    // The owner converged with the server completely.
    for (const entityType of ['Todo', 'Note'] as const) {
      const ownerRows = byId(owner.rowsOf(entityType));
      const serverTableRows = byId(serverRows(entityType));
      expect(new Set(ownerRows.keys()), `owner ${entityType} ids`).toEqual(
        new Set(serverTableRows.keys()),
      );
      for (const [id, row] of serverTableRows) {
        expect(ownerRows.get(id)).toMatchObject({
          label: row.label,
          version: row.version,
          isDeleted: row.isDeleted,
        });
      }
    }

    // Collaborators: no live row the server does not have, fields match where held, and
    // anything missing was skipped while hidden (never delivered, behind the cursor).
    for (const device of [collabA1, collabA2, collabB]) {
      for (const entityType of ['Todo', 'Note'] as const) {
        const serverLive = byId(live(serverRows(entityType)));
        const mineLive = live(device.rowsOf(entityType));
        for (const row of mineLive) {
          const serverRow = serverLive.get(String(row.id));
          expect(
            serverRow,
            `${device.name} holds live ${entityType}:${String(row.id)} the server lacks`,
          ).toBeDefined();
          expect(row).toMatchObject({ label: serverRow!.label, version: serverRow!.version });
        }
        const delivered = everDelivered.get(device.name)!.get(entityType)!;
        const tombstoned = discardedTombstones.get(device.name)!;
        const missing = [...serverLive.keys()].filter(
          (id) => !mineLive.some((row) => String(row.id) === id),
        );
        for (const id of missing) {
          expect(
            delivered.has(id) && !tombstoned.has(id),
            `${device.name} is missing server ${entityType}:${id} it was once delivered (or created)`,
          ).toBe(false);
        }
      }
    }

    expect(deniedEdits.size, 'the run must actually deny work').toBeGreaterThan(0);
    expect(toggles, 'the run must actually move grants').toBeGreaterThan(0);
  });
});
