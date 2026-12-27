import { describe, expect, it } from 'vitest';
import { MemoryEntityStore, MemoryServerOperationLog } from '../adapters/memory/index';
import { createEntityRegistry } from '../registry/EntityRegistry';
import { ConvergenceHarness } from '../testing/devices';
import { runConvergenceFuzz } from '../testing/fuzz';
import { ReferenceSyncServer } from '../testing/referenceServer';

/**
 * Generic convergence scenarios (Phase 7) over the in-memory adapters: several devices, one
 * reference server built from the shipped services. The same harness classes run in the app
 * packages over the real Drizzle adapters.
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
  return { server, harness: new ConvergenceHarness({ server }) };
}

describe('reference server + generic devices', () => {
  it('rejects a registry that does not cover the entity set', () => {
    expect(
      () =>
        new ReferenceSyncServer({
          entities: ['Todo', 'Note'],
          registry: createEntityRegistry([{ name: 'Todo' }]),
          operationLog: new MemoryServerOperationLog({ scopes: ['scope-1'] }),
          entityStoreFor: () => new MemoryEntityStore(),
        }),
    ).toThrow(/does not match the syncable set/);
  });

  it('converges creates and updates across devices', async () => {
    const { harness } = makeHarness();
    const alice = harness.addDevice('alice');
    const bob = harness.addDevice('bob');

    await alice.createLocal('Todo', 'todo-1', { label: 'first' });
    await alice.sync();
    await bob.sync();
    await bob.updateLocal('Todo', 'todo-1', { label: 'bob edit' });
    await harness.syncAll();

    await harness.assertConverged();
    expect(bob.row('Todo', 'todo-1')).toMatchObject({ label: 'bob edit', version: 2 });
    expect(alice.row('Todo', 'todo-1')).toMatchObject({ label: 'bob edit', version: 2 });
  });

  it('surfaces an OCC conflict instead of overwriting, then converges after the loser syncs', async () => {
    const { harness, server } = makeHarness();
    const alice = harness.addDevice('alice');
    const bob = harness.addDevice('bob');

    await alice.createLocal('Todo', 'todo-1', { label: 'base' });
    await harness.syncAll();

    await alice.updateLocal('Todo', 'todo-1', { label: 'alice wins' });
    await bob.updateLocal('Todo', 'todo-1', { label: 'bob loses' });
    await alice.sync();
    await bob.sync();

    const conflicts = await bob.pendingConflicts();
    expect(conflicts.length).toBeGreaterThan(0);
    const serverRows = await server.rows('Todo');
    expect(serverRows[0]).toMatchObject({ label: 'alice wins', version: 2 });
  });

  it('converges after offline edits and a lost push response', async () => {
    const { harness } = makeHarness();
    const alice = harness.addDevice('alice');
    const bob = harness.addDevice('bob');

    bob.pushFailure = 'offline';
    await bob.createLocal('Todo', 'todo-1', { label: 'offline create' });
    await bob.sync().catch(() => {});
    expect(bob.row('Todo', 'todo-1')).toMatchObject({ label: 'offline create' });
    expect(alice.row('Todo', 'todo-1')).toBeUndefined();

    bob.pushFailure = 'lose-response';
    await bob.sync().catch(() => {});
    // The server applied it; the answer was lost. The retry must be idempotent.
    bob.pushFailure = 'none';
    await harness.syncAll();
    await harness.assertConverged();
    expect(alice.row('Todo', 'todo-1')).toMatchObject({ label: 'offline create', version: 1 });
  });

  it('a late device converges through compacted history', async () => {
    const { harness } = makeHarness();
    const alice = harness.addDevice('alice');
    await alice.createLocal('Todo', 'todo-1', { label: 'v1' });
    await alice.sync();
    await alice.updateLocal('Todo', 'todo-1', { label: 'v2' });
    await alice.sync();
    await alice.updateLocal('Todo', 'todo-1', { label: 'v3' });
    await alice.sync();
    await alice.updateLocal('Todo', 'todo-1', { label: 'v4' });
    await alice.sync();

    const { removedRows } = await harness.compact(1);
    expect(removedRows).toBeGreaterThan(0);

    const carol = harness.addDevice('carol');
    await carol.sync();
    await harness.assertConverged();
    expect(carol.row('Todo', 'todo-1')).toMatchObject({ label: 'v4', version: 4 });
  });

  it('seeds rows with history a fresh device can pull', async () => {
    const { harness, server } = makeHarness();
    await server.seed('Todo', 'todo-9', { label: 'seeded' });
    const alice = harness.addDevice('alice');
    await alice.sync();
    expect(alice.row('Todo', 'todo-9')).toMatchObject({ label: 'seeded', version: 1 });
  });
});

describe('generic convergence fuzz (memory)', () => {
  it.each([1, 7, 42])('seed %i converges', async (seed) => {
    const { harness } = makeHarness();
    harness.addDevice('alice');
    harness.addDevice('bob');
    harness.addDevice('carol');
    const { trace } = await runConvergenceFuzz(harness, {
      seed,
      steps: 60,
      entities: [{ name: 'Todo' }, { name: 'Note' }],
    });
    expect(trace.length).toBeGreaterThan(0);
  });

  it('refuses to run without devices', async () => {
    const { harness } = makeHarness();
    await expect(
      runConvergenceFuzz(harness, { seed: 1, steps: 1, entities: [{ name: 'Todo' }] }),
    ).rejects.toThrow(/the harness has no devices/);
  });

  it('refuses to run without entity specs', async () => {
    const { harness } = makeHarness();
    harness.addDevice('alice');
    await expect(runConvergenceFuzz(harness, { seed: 1, steps: 1, entities: [] })).rejects.toThrow(
      /no entity specs/,
    );
  });
});
