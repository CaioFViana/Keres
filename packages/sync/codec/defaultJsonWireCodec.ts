import type { SyncOperation } from '../protocol/SyncOperation.js';
import type {
  PullRequest,
  PullResponse,
  PushRequest,
  PushResponse,
} from '../protocol/Transport.js';
import type { WireCodec } from '../ports/WireCodecPort.js';

/**
 * Tier 0: the canonical wire is the engine's own shape, so nothing is mapped. A server that speaks
 * the canonical protocol needs no codec at all.
 */
export const defaultJsonWireCodec: WireCodec<SyncOperation, PushRequest, PullRequest, unknown> = {
  encodeOperation: (operation) => operation,
  decodeOperation: (raw) => raw as SyncOperation,
  encodePush: (body) => body,
  decodePush: (raw) => raw as PushResponse,
  encodePull: (body) => body,
  decodePull: (raw) => raw as PullResponse,
};
