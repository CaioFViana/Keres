/**
 * The synchronization protocol version and range checks, published by the Charon engine
 * (`@keres/charon` -> `protocol/SyncProtocol.ts`) since protocol 7: the engine owns the wire
 * numbers its hosts announce, so client, server and engine can never disagree on them.
 *
 * This module re-exports them for the call sites that already import from here, and keeps the
 * one Keres-owned piece: the header name clients announce the version in.
 */
import {
  canTalkToServer,
  isProtocolSupported,
  negotiateSyncProtocol,
  MIN_SUPPORTED_SYNC_PROTOCOL,
  SYNC_PROTOCOL_RANGE,
  SYNC_PROTOCOL_VERSION,
  type SyncProtocolRange,
} from '@keres/charon';

export {
  canTalkToServer,
  isProtocolSupported,
  negotiateSyncProtocol,
  MIN_SUPPORTED_SYNC_PROTOCOL,
  SYNC_PROTOCOL_RANGE,
  SYNC_PROTOCOL_VERSION,
  type SyncProtocolRange,
};

/** The header a client announces its protocol version in. Absent means a build predating this. */
export const SYNC_PROTOCOL_HEADER = 'x-keres-sync-protocol';
