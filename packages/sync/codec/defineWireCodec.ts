import type { WireCodec } from '../ports/WireCodecPort.js';

/**
 * Tier 1/2: a named home for a host's codec. The helper adds nothing at runtime; it exists so a
 * codec is written in one place, typed end to end, and discoverable by a contract test.
 */
export function defineWireCodec<
  TWireOperation = unknown,
  TWirePush = unknown,
  TWirePull = unknown,
  TExtras = unknown,
>(
  codec: WireCodec<TWireOperation, TWirePush, TWirePull, TExtras>,
): WireCodec<TWireOperation, TWirePush, TWirePull, TExtras> {
  return codec;
}
