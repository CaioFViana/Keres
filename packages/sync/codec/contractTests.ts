import type { SyncOperation } from '../protocol/SyncOperation.js';
import type {
  PullRequest,
  PullResponse,
  PushRequest,
  PushResponse,
} from '../protocol/Transport.js';
import type { WireCodec } from '../ports/WireCodecPort.js';

/**
 * Contract-test fixtures for a wire codec. A host supplies one sample of each wire value; the
 * helper proves both directions, so a renamed field is caught in milliseconds instead of after an
 * integration run.
 */
export interface WireCodecContract<
  TWireOperation = unknown,
  TWirePush = unknown,
  TWirePull = unknown,
  TExtras = unknown,
> {
  name: string;
  codec: WireCodec<TWireOperation, TWirePush, TWirePull, TExtras>;
  operation: SyncOperation;
  wireOperation: TWireOperation;
  pushRequest: PushRequest;
  wirePushRequest: TWirePush;
  pullRequest: PullRequest<TExtras>;
  wirePullRequest: TWirePull;
  wirePushResponse: unknown;
  pushResponse: PushResponse;
  wirePullResponse: unknown;
  pullResponse: PullResponse<TExtras>;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);

/** Structural equality with Date and array support. Key order does not matter. */
export function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (left instanceof Date || right instanceof Date) {
    if (!(left instanceof Date) || !(right instanceof Date)) return false;
    return left.getTime() === right.getTime();
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => deepEqual(value, right[index]));
  }
  if (!isPlainObject(left) || !isPlainObject(right)) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => key in right && deepEqual(left[key], right[key]));
}

export function assertWireCodecContract<
  TWireOperation = unknown,
  TWirePush = unknown,
  TWirePull = unknown,
  TExtras = unknown,
>(contract: WireCodecContract<TWireOperation, TWirePush, TWirePull, TExtras>): void {
  const check = (label: string, actual: unknown, expected: unknown): void => {
    if (!deepEqual(actual, expected)) {
      throw new Error(
        `${contract.name}: ${label} did not round-trip.\n` +
          `expected ${JSON.stringify(expected)}\n` +
          `received ${JSON.stringify(actual)}`,
      );
    }
  };

  check(
    'encodeOperation',
    contract.codec.encodeOperation(contract.operation),
    contract.wireOperation,
  );
  check(
    'decodeOperation',
    contract.codec.decodeOperation(contract.wireOperation),
    contract.operation,
  );
  check('encodePush', contract.codec.encodePush(contract.pushRequest), contract.wirePushRequest);
  check('decodePush', contract.codec.decodePush(contract.wirePushResponse), contract.pushResponse);
  check('encodePull', contract.codec.encodePull(contract.pullRequest), contract.wirePullRequest);
  check('decodePull', contract.codec.decodePull(contract.wirePullResponse), contract.pullResponse);
}
