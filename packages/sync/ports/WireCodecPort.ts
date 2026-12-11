import type { SyncOperation } from '../protocol/SyncOperation.js';
import type {
  PullRequest,
  PullResponse,
  PushRequest,
  PushResponse,
} from '../protocol/Transport.js';

/**
 * Maps the engine's canonical operations to and from a host's wire. Pure and stateless: no HTTP,
 * no retries, no auth, no database. That is what keeps it small and cheap to test.
 *
 * The default codec is the identity; a host with a different wire implements this interface with
 * field copying, and TypeScript catches omissions.
 */
export interface WireCodec<
  TWireOperation = unknown,
  TWirePush = unknown,
  TWirePull = unknown,
  TExtras = unknown,
> {
  encodeOperation(operation: SyncOperation): TWireOperation;
  decodeOperation(raw: unknown): SyncOperation;
  encodePush(body: PushRequest): TWirePush;
  decodePush(raw: unknown): PushResponse;
  encodePull(body: PullRequest<TExtras>): TWirePull;
  decodePull(raw: unknown): PullResponse<TExtras>;
}

/** Alias used by the port documentation. */
export type WireCodecPort<
  TWireOperation = unknown,
  TWirePush = unknown,
  TWirePull = unknown,
  TExtras = unknown,
> = WireCodec<TWireOperation, TWirePush, TWirePull, TExtras>;
