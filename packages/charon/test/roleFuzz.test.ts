import { describe, expect, it } from 'vitest';
import { MemoryEntityStore, MemoryServerOperationLog } from '../adapters/memory/index';
import { createConflictCoordinator } from '../client/ConflictCoordinator';
import type { ScopeCapabilities } from '../ports/PolicyPort';
import { ConvergenceHarness, type ReferenceDevice } from '../testing/devices';
import { mulberry32 } from '../testing/fuzz';
import { ReferenceSyncServer } from '../testing/referenceServer';

/**
 * Role fuzz: a collaborator whose write grant for one type is revoked and restored mid-run
 * while they keep editing offline, and whose read grant hides another type from the start.
 * The invariants are the feature's contract, checked continuously, not just at the end:
 *
 * - the server never applies an edit the grants denied (denied labels stay off the rows);
 * - the collaborator never holds a row of the hidden read type;
 * - a revoked offline edit settles as a discard conflict, never a resend loop;
 * - after re-grant, both users converge on the writable type.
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

/** A denied edit as the server must never show it: by entity, the label it tried to set. */
interface DeniedEdit {
  label: string;
  localOperationType: string;
}

/** Settles every pending permission_revoked conflict on a device by discarding it. */
async function settleRevoked(
  device: ReferenceDevice,
  deniedEdits: Map<string, DeniedEdit>,
): Promise<void> {
  const coordinator = createConflictCoordinator({
    store: device.database,
    database: () => device.database,
    events: silentEvents,
    logger: silentLogger,
    newId: () => `${device.name}-settle`,
  });
  for (const conflict of await coordinator.getPendingConflicts()) {
    if (conflict.reason !== 'permission_revoked') continue;
    if (typeof conflict.localValues.label === 'string') {
      deniedEdits.set(conflict.entityId, {
        label: conflict.localValues.label,
        localOperationType: conflict.localOperationType,
      });
    }
    await coordinator.resolveKeepLocal(conflict.id);
  }
}

function capabilities(args: { todoWrite: boolean }): ScopeCapabilities {
  return {
    role: 'editor',
    write: { Todo: args.todoWrite, Note: true },
    read: { Note: 'none' },
  };
}

describe.each([1, 7, 42])('role fuzz seed %i', (seed) => {
  it('never applies denied edits, never leaks the hidden type, and reconverges after re-grant', async () => {
    const { server, harness, stores } = makeHarness();
    const serverRows = (entityType: string) => stores.get(entityType)?.all() ?? [];
    const policy = server.mutablePolicy!;
    const owner = harness.addDevice('owner');
    const collabA = harness.addDevice('collab-a', 'collab');
    const collabB = harness.addDevice('collab-b', 'collab');
    const devices = [owner, collabA, collabB];

    policy.setCapabilities('collab', capabilities({ todoWrite: true }));
    let todoWrite = true;
    const deniedEdits = new Map<string, DeniedEdit>();
    const ownedBy = new Map<string, string>(); // `${type}:${id}` -> device name
    const createdByUser = new Map<string, string>(); // Note id -> creator userId
    const random = mulberry32(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    let counter = 0;

    const checkInvariants = () => {
      for (const device of [collabA, collabB]) {
        for (const row of device.rowsOf('Note')) {
          expect(
            createdByUser.get(String(row.id)),
            `${device.name} holds a Note created by ${createdByUser.get(String(row.id))}`,
          ).toBe('collab');
        }
      }
      for (const [entityId, denied] of deniedEdits) {
        const serverRow = serverRows('Todo').find((row) => String(row.id) === entityId);
        if (denied.localOperationType === 'create') {
          expect(serverRow, `denied create ${entityId} reached the server`).toBeUndefined();
        } else if (denied.localOperationType === 'update') {
          expect(
            String(serverRow?.label),
            `denied edit ${denied.label} of ${entityId} reached the server`,
          ).not.toBe(denied.label);
        }
        // A denied delete leaves the server row legitimately present with its old label.
      }
    };

    for (let step = 0; step < 45; step += 1) {
      counter += 1;
      // The owner revokes and restores the collaborator's Todo writing mid-run.
      if (step === 14 || step === 30) {
        todoWrite = !todoWrite;
        policy.setCapabilities('collab', capabilities({ todoWrite }));
      }
      const device = pick(devices);
      const entityType = pick(['Todo', 'Note'] as const);
      const ownedLive = device
        .rowsOf(entityType)
        .filter(
          (row) =>
            row.isDeleted !== true &&
            ownedBy.get(`${entityType}:${String(row.id)}`) === device.name,
        );
      const roll = random();
      if (ownedLive.length === 0 || roll < 0.45) {
        const id = `${entityType.toLowerCase()}-${seed}-${counter}`;
        await device.createLocal(entityType, id, { label: `label-${seed}-${counter}` });
        ownedBy.set(`${entityType}:${id}`, device.name);
        if (entityType === 'Note') createdByUser.set(id, device.userId);
      } else if (roll < 0.75) {
        const row = pick(ownedLive);
        await device.updateLocal(entityType, String(row.id), {
          label: `label-${seed}-${counter}-edit`,
        });
      } else {
        const row = pick(ownedLive);
        await device.deleteLocal(entityType, String(row.id));
      }
      if (random() < 0.35) {
        await device.sync();
        if (device.userId === 'collab') await settleRevoked(device, deniedEdits);
        checkInvariants();
      }
    }

    // Re-grant settles everything: revoked offline work was discarded, authorized work lands.
    policy.setCapabilities('collab', capabilities({ todoWrite: true }));
    for (const device of devices) {
      await device.sync();
      if (device.userId === 'collab') await settleRevoked(device, deniedEdits);
    }
    await harness.syncAll();
    for (const device of [collabA, collabB]) await settleRevoked(device, deniedEdits);
    await harness.syncAll();
    checkInvariants();

    const live = (rows: readonly { isDeleted?: unknown }[]) =>
      rows.filter((row) => row.isDeleted !== true);
    const byId = (rows: readonly Record<string, unknown>[]) =>
      new Map(rows.map((row) => [String(row.id), row]));

    // The owner converged with the server completely.
    const ownerTodos = byId(owner.rowsOf('Todo'));
    const serverTodos = byId(serverRows('Todo'));
    expect(new Set(ownerTodos.keys())).toEqual(new Set(serverTodos.keys()));
    for (const [id, row] of serverTodos) {
      expect(ownerTodos.get(id)).toMatchObject({
        label: row.label,
        version: row.version,
        isDeleted: row.isDeleted,
      });
    }

    // Collaborators converged on the type they may read and (again) write: same live rows.
    for (const device of [collabA, collabB]) {
      const mine = live(device.rowsOf('Todo'));
      const theirs = live(serverRows('Todo'));
      expect(new Set(mine.map((row) => String(row.id)))).toEqual(
        new Set(theirs.map((row) => String(row.id))),
      );
      for (const row of theirs) {
        expect(mine.find((candidate) => candidate.id === row.id)).toMatchObject({
          label: row.label,
          version: row.version,
        });
      }
    }
    expect(deniedEdits.size).toBeGreaterThan(0);
  });
});
