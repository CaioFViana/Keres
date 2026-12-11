import { describe, expect, it } from 'vitest';
import * as root from '../index.js';
import * as client from '../client/index.js';
import * as server from '../server/index.js';
import * as testing from '../testing/index.js';
import * as memory from '../adapters/memory/index.js';
import * as http from '../adapters/http/index.js';
import * as zodCodec from '../codec/zod/index.js';

/**
 * Every subpath entry point has to load: they are what a host imports, and a side-effect-free
 * re-export file that fails to resolve is invisible to a test that imports the module directly.
 */
describe('package entry points', () => {
  it('exposes the engine from the root, the client and the server', () => {
    for (const entry of [root, client, server]) {
      expect(entry.planUpdateSquash).toBeTypeOf('function');
      expect(entry.createCompactionThrottle).toBeTypeOf('function');
      expect(entry.defaultJsonWireCodec).toBeTypeOf('object');
    }
  });

  it('gives the client the pull-masking helpers and the backoff', () => {
    expect(client.maskSupersededUpdate).toBeTypeOf('function');
    expect(client.failedRetryDelayMs).toBeTypeOf('function');
    expect(root.maskSupersededUpdate).toBeTypeOf('function');
  });

  it('gives the client entry the scheduler and the operation-log mutex (phase 4)', () => {
    expect(client.SyncScheduler).toBeTypeOf('function');
    expect(client.Scheduler).toBe(client.SyncScheduler);
    expect(client.withOpLogLock).toBeTypeOf('function');
    expect(client.SYNC_INTERVAL_MS).toBe(30_000);
  });

  it('exposes the in-memory adapters (phase 6)', () => {
    expect(memory.createMemoryServerOperationLog).toBeTypeOf('function');
    expect(memory.createMemoryEntityStore).toBeTypeOf('function');
    expect(memory.createMemoryClientDatabase).toBeTypeOf('function');
  });

  it('exposes the HTTP transport and the zod codec helper (phase 6)', () => {
    expect(http.createHttpTransport).toBeTypeOf('function');
    expect(zodCodec.createZodWireCodec).toBeTypeOf('function');
  });

  it('exposes the contract helper to adapter authors', () => {
    expect(testing.assertWireCodecContract).toBeTypeOf('function');
    expect(testing.deepEqual).toBeTypeOf('function');
  });

  it('exposes the phase 7 convergence harness', () => {
    expect(testing.ReferenceSyncServer).toBeTypeOf('function');
    expect(testing.ConvergenceHarness).toBeTypeOf('function');
    expect(testing.runConvergenceFuzz).toBeTypeOf('function');
    expect(testing.checkServerOperationLogConformance).toBeTypeOf('function');
  });
});
