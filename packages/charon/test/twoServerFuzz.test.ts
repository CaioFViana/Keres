import { describe, expect, it } from 'vitest';
import { MemoryEntityStore, MemoryServerOperationLog } from '../adapters/memory/index';
import { createConflictCoordinator } from '../client/ConflictCoordinator';
import type { ScopeCapabilities } from '../ports/PolicyPort';
import { ConvergenceHarness, type ReferenceDevice } from '../testing/devices';
import { mulberry32 } from '../testing/fuzz';
import { ReferenceSyncServer, revealExtrasPort } from '../testing/referenceServer';

/**
 * Two-server migration fuzz: work happens on server A, the story migrates to server B
 * (its live and tombstoned rows replayed into B's stores and log under fresh versions,
 * as a package import would), and life goes on at B under per-user grants — a carried
 * device (package-seeded rows, cursor at B's replay head), a fresh collaborator, and
 * the owner, with B-side grant toggles and a revoke window.
 *
 * Invariants: a create refused at B never reaches B's stores; a fresh device only gains
 * rows its grant at that sync made readable; after a final all-grant every device —
 * carried and fresh alike — converges exactly on B's live rows, tombstones included in
 * the replay but never resurrected locally.
 */

const silentEvents = { emit: () => undefined } as never;
const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as never;

const SCOPE = 'scope-1';
const TYPES = ['Todo', 'Note'] as const;
type EntityType = (typeof TYPES)[number];

const live = (rows: readonly Record<string, unknown>[]) =>
  rows.filter((row) => row.isDeleted !== true);

function makeServer() {
  const stores = new Map<string, MemoryEntityStore>();
  const log = new MemoryServerOperationLog({ scopes: [SCOPE] });
  const server = new ReferenceSyncServer({
    entities: [...TYPES],
    operationLog: log,
    entityStoreFor: (name) => {
      let store = stores.get(name);
      if (!store) {
        store = new MemoryEntityStore();
        stores.set(name, store);
      }
      return store;
    },
  });
  return { server, stores, log };
}

const revealExtras = (stores: Map<string, MemoryEntityStore>) =>
  revealExtrasPort((name) => stores.get(name) ?? new MemoryEntityStore());

interface Grants {
  Todo: { read: 'all' | 'none'; write: boolean };
  Note: { read: 'all' | 'none'; write: boolean };
}

describe.each([3, 41])('two-server migration fuzz seed %i', (seed) => {
  it('migrates A to B and keeps working under destination grants without leaking or diverging', async () => {
    const random = mulberry32(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    const chance = (p: number) => random() < p;

    // Phase 1: ordinary owner+collaborator life on server A.
    const a = makeServer();
    const harnessA = new ConvergenceHarness({ server: a.server });
    const ownerA = harnessA.addDevice('owner');
    const devA = harnessA.addDevice('dev-a', 'user-a');
    a.server.mutablePolicy!.setAccess('user-a', 'writer');
    let counter = 0;
    const freshId = () => `row-${seed}-${++counter}`;
    const knownA: { device: ReferenceDevice; type: EntityType; id: string }[] = [];
    for (let step = 0; step < 36; step += 1) {
      const device = pick([ownerA, devA]);
      const roll = random();
      if (roll < 0.45 || knownA.length === 0) {
        const type = pick(TYPES);
        const id = freshId();
        await device.createLocal(type, id, { title: `from-a-${id}` });
        knownA.push({ device, type, id });
      } else if (roll < 0.7) {
        const target = pick(knownA);
        if (await target.device.database.readEntity(target.type, target.id)) {
          await target.device.updateLocal(target.type, target.id, {
            title: `edited-${freshId()}`,
          });
        }
      } else if (roll < 0.8) {
        const target = pick(knownA);
        if (await target.device.database.readEntity(target.type, target.id)) {
          await target.device.deleteLocal(target.type, target.id);
        }
      }
      if (chance(0.4)) await device.sync();
    }
    for (let round = 0; round < 4; round += 1) {
      await ownerA.sync();
      await devA.sync();
    }

    // Migration: A's live rows replay into B under fresh versions. Tombstones do not
    // transfer — the package exporter excludes deleted rows, and a create-shaped replay
    // of one would resurrect it (pull creates force isDeleted:false by design).
    const bStores = new Map<string, MemoryEntityStore>();
    const bLog = new MemoryServerOperationLog({ scopes: [SCOPE] });
    for (const type of TYPES) {
      bStores.set(type, new MemoryEntityStore());
      const rows = live(a.stores.get(type)?.all() ?? []).sort((x, y) =>
        String(x.id).localeCompare(String(y.id)),
      );
      for (const row of rows) {
        bStores.get(type)!.seed(row);
        await bLog.appendApplied({
          scopeId: SCOPE,
          id: `migration-${type}-${String(row.id)}`,
          userId: 'owner',
          operationType: 'create',
          entityType: type,
          entityId: String(row.id),
          payload: row,
          entityVersion: Number(row.version ?? 1),
        });
      }
    }
    const bMax = await bLog.maxVersion(SCOPE);
    const serverB = new ReferenceSyncServer({
      entities: [...TYPES],
      operationLog: bLog,
      entityStoreFor: (name) => {
        let store = bStores.get(name);
        if (!store) {
          store = new MemoryEntityStore();
          bStores.set(name, store);
        }
        return store;
      },
      extras: revealExtras(bStores),
    });
    const policyB = serverB.mutablePolicy!;

    let epoch = 0;
    const grantsByUser = new Map<string, Grants>([
      ['user-a', { Todo: { read: 'all', write: true }, Note: { read: 'none', write: false } }],
      ['user-b', { Todo: { read: 'all', write: false }, Note: { read: 'all', write: true } }],
    ]);
    const revoked = new Set<string>();
    const toCapabilities = (g: Grants): ScopeCapabilities => ({
      role: 'custom:two-server',
      epoch,
      read: { Todo: g.Todo.read, Note: g.Note.read },
      write: { Todo: g.Todo.write, Note: g.Note.write },
    });
    const applyGrants = (userId: string) => {
      epoch += 1;
      if (revoked.has(userId)) policyB.setAccess(userId, null);
      else
        policyB.setAccess(userId, 'custom:two-server', toCapabilities(grantsByUser.get(userId)!));
    };
    for (const u of grantsByUser.keys()) applyGrants(u);

    const harnessB = new ConvergenceHarness({ server: serverB });
    const ownerB = harnessB.addDevice('owner');
    const carried = harnessB.addDevice('dev-a', 'user-a');
    // The carried device arrives by package import: A's live rows on disk, cursor at B's
    // replay head, no journal of its own.
    for (const type of TYPES) {
      for (const row of live(a.stores.get(type)?.all() ?? []) as Record<string, unknown>[]) {
        carried.database.seedEntity(type, { ...row });
      }
    }
    await carried.database.writeScopeSyncState(SCOPE, { lastServerSyncedLog: bMax });
    const fresh = harnessB.addDevice('dev-b', 'user-b');

    const devicesByUser = new Map<string, ReferenceDevice>([
      ['user-a', carried],
      ['user-b', fresh],
    ]);
    // Seed each collaborator device with its initial snapshot once; from there the engine
    // itself imports newer snapshots from pulls (purging hides, asking for reveals) —
    // writing ahead here would erase exactly the hidden-types the reveal keys on.
    for (const [userId, device] of devicesByUser) {
      await device.database.writeScopeSyncState(SCOPE, {
        capabilities: toCapabilities(grantsByUser.get(userId)!),
        capabilityEpoch: epoch,
      });
    }
    const userOf = (device: ReferenceDevice) =>
      device === carried ? 'user-a' : device === fresh ? 'user-b' : 'owner';
    const deniedCreates: { type: EntityType; id: string }[] = [];
    const pendingDenied = new Map<string, { type: EntityType; id: string }[]>();
    // permission_revoked conflicts settled without a server snapshot discard blind: the
    // local row tombstones while the server keeps it live. Tracked so the final exact
    // convergence can exclude precisely those ids (as multiUserFuzz does).
    const discardedTombstones = new Map<string, Set<string>>(
      harnessB.devices.map((d) => [d.name, new Set<string>()]),
    );
    const settleAll = async (device: ReferenceDevice, forced?: 'server') => {
      const coordinator = createConflictCoordinator({
        store: device.database,
        database: () => device.database,
        events: silentEvents,
        logger: silentLogger,
        newId: () => `${device.name}-settle-${counter}`,
      });
      for (const conflict of await coordinator.getPendingConflicts()) {
        if (conflict.reason === 'permission_revoked' && !conflict.serverValues) {
          discardedTombstones.get(device.name)!.add(conflict.entityId);
        }
        const choice = forced ?? pick(['local', 'server', 'dismiss'] as const);
        if (choice === 'local') await coordinator.resolveKeepLocal(conflict.id);
        else if (choice === 'server') await coordinator.resolveKeepServer(conflict.id);
        else await coordinator.dismissConflict(conflict.id);
      }
    };
    const createdLocallyBy = new Map<string, Set<string>>(
      harnessB.devices.map((d) => [d.name, new Set<string>()]),
    );
    const violations: string[] = [];

    const syncChecked = async (device: ReferenceDevice) => {
      const userId = userOf(device);
      const grants = userId === 'owner' ? undefined : grantsByUser.get(userId);
      const before = new Set(
        TYPES.flatMap((t) => live(device.rowsOf(t)).map((row) => `${t}:${String(row.id)}`)),
      );
      const mine = createdLocallyBy.get(device.name)!;
      try {
        await device.sync();
      } catch {
        return; // revoked/unreachable this round: nothing delivered, nothing to attribute
      }
      // A denied create is only settled-denied once a completed sync pushed under a denying
      // grant; created-denied but pushed after a re-grant lands legitimately.
      const pending = pendingDenied.get(device.name) ?? [];
      pendingDenied.set(
        device.name,
        pending.filter((entry) => {
          if (!grants) return true;
          if (!grants[entry.type].write) {
            deniedCreates.push(entry);
            return false;
          }
          return false; // pushed under an allowing grant: landed (or still in flight)
        }),
      );
      await settleAll(device);
      if (!grants) return;
      for (const type of TYPES) {
        for (const row of live(device.rowsOf(type))) {
          const key = `${type}:${String(row.id)}`;
          if (before.has(key) || mine.has(key)) continue;
          if (grants[type].read === 'none') {
            violations.push(`${device.name} gained ${key} while its grant hid the type`);
          }
          mine.add(key); // delivered once: not re-attributed on later syncs
        }
      }
    };

    const knownB: { type: EntityType; id: string; owner: ReferenceDevice }[] = [];
    const REVOKE_FROM = 14;
    const REVOKE_UNTIL = 22;
    for (let step = 0; step < 48; step += 1) {
      if (step === REVOKE_FROM) {
        revoked.add('user-b');
        applyGrants('user-b');
      }
      if (step === REVOKE_UNTIL) {
        revoked.delete('user-b');
        applyGrants('user-b');
      }
      for (const userId of grantsByUser.keys()) {
        if (revoked.has(userId) || !chance(0.08)) continue;
        const g = { ...grantsByUser.get(userId)! };
        const type = pick(TYPES);
        g[type] = {
          read: g[type].read === 'all' ? 'none' : 'all',
          write: g[type].write,
        };
        if (g[type].read === 'none') g[type].write = false;
        grantsByUser.set(userId, g);
        applyGrants(userId);
      }
      const device = pick([ownerB, carried, fresh]);
      const userId = userOf(device);
      const grants = userId === 'owner' ? undefined : grantsByUser.get(userId);
      const roll = random();
      if (roll < 0.4) {
        const type = pick(TYPES);
        const id = freshId();
        await device.createLocal(type, id, { title: `from-b-${id}` });
        createdLocallyBy.get(device.name)!.add(`${type}:${id}`);
        knownB.push({ type, id, owner: device });
        const denied = revoked.has(userId) || (grants !== undefined && !grants[type].write);
        if (denied) {
          const list = pendingDenied.get(device.name) ?? [];
          list.push({ type, id });
          pendingDenied.set(device.name, list);
        }
      } else if (roll < 0.65) {
        const local = TYPES.flatMap((t) =>
          live(device.rowsOf(t)).map((row) => ({ type: t, id: String(row.id) })),
        );
        if (local.length > 0) {
          const target = pick(local);
          await device.updateLocal(target.type, target.id, { title: `b-edit-${freshId()}` });
        }
      } else if (roll < 0.75) {
        const localLive = TYPES.flatMap((t) =>
          live(device.rowsOf(t)).map((row) => ({ type: t, id: String(row.id) })),
        );
        if (localLive.length > 0 && chance(0.5)) {
          const target = pick(localLive);
          await device.deleteLocal(target.type, target.id);
        }
      }
      if (chance(0.35)) await syncChecked(device);
    }

    for (const userId of grantsByUser.keys()) {
      revoked.delete(userId);
      grantsByUser.set(userId, {
        Todo: { read: 'all', write: true },
        Note: { read: 'all', write: true },
      });
      applyGrants(userId);
    }
    for (let round = 0; round < 10; round += 1) {
      await syncChecked(ownerB);
      await settleAll(ownerB, 'server');
      await syncChecked(carried);
      await settleAll(carried, 'server');
      await syncChecked(fresh);
      await settleAll(fresh, 'server');
    }

    expect(violations).toEqual([]);
    for (const denied of deniedCreates) {
      const stored = await bStores.get(denied.type)!.get(denied.id);
      expect(stored, `denied create ${denied.type}:${denied.id} reached server B`).toBeUndefined();
    }
    const serverLive = new Map(
      TYPES.map((t) => [t, new Map(live(bStores.get(t)!.all()).map((r) => [String(r.id), r]))]),
    );
    for (const device of [ownerB, carried, fresh]) {
      const discarded = discardedTombstones.get(device.name)!;
      for (const type of TYPES) {
        const mine = new Map(live(device.rowsOf(type)).map((row) => [String(row.id), row]));
        const theirs = serverLive.get(type)!;
        const unexplained = (ids: Iterable<string>, other: ReadonlySet<string>) =>
          [...ids].filter((id) => !other.has(id) && !discarded.has(id));
        expect(
          unexplained(mine.keys(), new Set(theirs.keys())),
          `${device.name}/${type} extra live rows`,
        ).toEqual([]);
        expect(
          unexplained(theirs.keys(), new Set(mine.keys())),
          `${device.name}/${type} missing server rows`,
        ).toEqual([]);
        for (const [id, row] of theirs) {
          if (discarded.has(id)) continue;
          expect(mine.get(id)).toMatchObject({ title: row.title, version: row.version });
        }
      }
    }
    void devicesByUser;
  });
});
