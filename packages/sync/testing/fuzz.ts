import type { Row } from '../registry/EntityDefinition.js';
import type { ConvergenceHarness } from './devices.js';

/**
 * The generic convergence fuzz driver (Phase 7): seeded random create/update/delete edits by
 * several devices against one reference server, with interleaved syncs, ending in a full
 * convergence assertion. Deterministic per seed — a failing seed replays exactly.
 *
 * Edits are partitioned by owning device (a device edits only rows it created), so the fuzz
 * proves convergence under interleaving, offline periods and paging without manufacturing OCC
 * conflicts; deliberate concurrent-edit conflicts are hand-written scenarios in the suites.
 */

/** mulberry32: a tiny deterministic PRNG, good enough for reproducible edit streams. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What a field generator may draw from. */
export interface FuzzFieldContext {
  readonly random: () => number;
  /** Monotonic edit counter of this run (1-based). */
  readonly counter: number;
  /** The device making the edit. */
  readonly deviceName: string;
  /** The run seed. */
  readonly seed: number;
}

/** One entity type the fuzz edits, with optional host field generators. */
export interface FuzzEntitySpec {
  readonly name: string;
  /** Fields for a create (without id/storyId/version, which the device supplies). */
  readonly createFields?: (ctx: FuzzFieldContext) => Row;
  /** Patch fields for an update. Default: rename the label. */
  readonly updateFields?: (row: Row, ctx: FuzzFieldContext) => Row;
}

export interface ConvergenceFuzzOptions {
  readonly seed: number;
  /** Number of random edits before the final sync-all and assertion. */
  readonly steps: number;
  readonly entities: readonly FuzzEntitySpec[];
  /** Chance an edit is followed by a sync of the editing device. Defaults to 0.25. */
  readonly syncProbability?: number;
}

export interface ConvergenceFuzzResult {
  readonly trace: readonly string[];
}

const defaultCreateFields = (ctx: FuzzFieldContext): Row => ({
  label: `fuzz-${ctx.seed}-${ctx.counter}`,
});
const defaultUpdateFields = (_row: Row, ctx: FuzzFieldContext): Row => ({
  label: `fuzz-${ctx.seed}-${ctx.counter}-edited`,
});

/** Runs the seeded edit stream, then syncs everyone and asserts convergence. */
export async function runConvergenceFuzz(
  harness: ConvergenceHarness,
  options: ConvergenceFuzzOptions,
): Promise<ConvergenceFuzzResult> {
  if (harness.devices.length === 0) {
    throw new Error('convergence fuzz: the harness has no devices');
  }
  if (options.entities.length === 0) {
    throw new Error('convergence fuzz: no entity specs');
  }
  const random = mulberry32(options.seed);
  const syncProbability = options.syncProbability ?? 0.25;
  const trace: string[] = [];
  const ownedBy = new Map<string, string>(); // `${entity}:${id}` -> device name
  let counter = 0;

  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;

  for (let step = 0; step < options.steps; step += 1) {
    counter += 1;
    const device = pick(harness.devices);
    const spec = pick(options.entities);
    const ctx: FuzzFieldContext = {
      random,
      counter,
      deviceName: device.name,
      seed: options.seed,
    };
    const ownedLive = device
      .rowsOf(spec.name)
      .filter(
        (row) =>
          row.isDeleted !== true && ownedBy.get(`${spec.name}:${String(row.id)}`) === device.name,
      );

    const roll = random();
    if (ownedLive.length === 0 || roll < 0.4) {
      const id = `${spec.name.toLowerCase()}-${counter}`;
      const fields = (spec.createFields ?? defaultCreateFields)(ctx);
      await device.createLocal(spec.name, id, fields);
      ownedBy.set(`${spec.name}:${id}`, device.name);
      trace.push(`${device.name} create ${spec.name}:${id}`);
    } else if (roll < 0.7) {
      const row = pick(ownedLive);
      const id = String(row.id);
      const fields = (spec.updateFields ?? defaultUpdateFields)(row, ctx);
      await device.updateLocal(spec.name, id, fields);
      trace.push(`${device.name} update ${spec.name}:${id}`);
    } else {
      const row = pick(ownedLive);
      const id = String(row.id);
      await device.deleteLocal(spec.name, id);
      trace.push(`${device.name} delete ${spec.name}:${id}`);
    }

    if (random() < syncProbability) {
      await device.sync();
      trace.push(`${device.name} sync`);
    }
  }

  await harness.syncAll();
  await harness.assertConverged(options.entities.map((spec) => spec.name));
  return { trace };
}
