import type { StoryCapabilities, StoryUpdate, SyncPushResult } from '@keres/shared';
import type {
  PullRequest,
  PullResponse,
  PushRequest,
  PushResponse,
  SyncOperation,
} from '@keres/charon/server';
import type { favorites } from '@/db/schema';
import type { FavoritesFingerprint } from './publicFavoriteRepair';

/** A public-favorites row as the API stores it; the deployed wire passes it through untouched. */
export type KeresPublicFavoriteRow = typeof favorites.$inferSelect;

/**
 * Keres v1 wire codec, server side (Tier 2): the exact inverse of the client binding in
 * `apps/client/src/services/sync/keresWireCodec.ts`. The operation construction mirrors the
 * client's field-for-field so both sides emit byte-identical JSON for the same canonical
 * operation (golden fixtures in `packages/shared/test/fixtures/sync-wire`). Pure mapping:
 * request validation stays with the shared zod schemas at the route boundary.
 */
export interface KeresServerPullExtras {
  lastPublicFavoriteVersion?: number;
  favorites?: FavoritesFingerprint;
  publicFavorites?: KeresPublicFavoriteRow[];
  favoritesFingerprint?: FavoritesFingerprint;
  role?: string;
  capabilities?: StoryCapabilities;
  revealedRows?: Record<string, Record<string, unknown>[]>;
  capabilitiesVersion?: number;
  lastCapabilityEpoch?: number;
  hiddenTypes?: string[];
}

/** The pull query the deployed API accepts. Undefined fields are omitted by the transport. */
export interface KeresServerPullQuery {
  lastOperationVersion: number;
  lastPublicFavoriteVersion?: number;
  favoritesCount?: number;
  favoritesMaxVersion?: number;
  /** Protocol 7 opt-in: the client understands capability snapshots. */
  capabilitiesVersion?: number;
  lastCapabilityEpoch?: number;
  /** Comma-joined entity types the client's stored snapshot hid (reveal list). */
  hiddenTypes?: string;
}

/** The deployed pull page body, without the route-owned `message` field. */
export interface KeresServerPullPageBody {
  updates: StoryUpdate[];
  publicFavorites: KeresPublicFavoriteRow[];
  serverMaxOperationVersion: number;
  /** Legacy tier only: a custom role degrades to `reader` here; grants ride in `capabilities`. */
  role: 'owner' | 'writer' | 'reader';
  favoritesFingerprint?: FavoritesFingerprint;
  capabilities?: StoryCapabilities;
  revealedRows?: Record<string, Record<string, unknown>[]>;
}

function encodeOperation(operation: SyncOperation): StoryUpdate {
  const base = {
    entity: operation.entity,
    id: operation.id,
    type: operation.type,
    version: operation.version,
    operationVersion: operation.operationVersion,
    operationTime: operation.operationTime,
    originatingUser: operation.originatingUser,
    clientOperationId: operation.clientOperationId,
    operationId: operation.operationId,
  };
  if (operation.type === 'update') {
    return { ...base, changes: operation.changes } as StoryUpdate;
  }
  return { ...base, data: operation.data } as StoryUpdate;
}

function decodeOperation(raw: unknown): SyncOperation {
  const value = raw as StoryUpdate;
  const base = {
    entity: value.entity,
    id: value.id,
    type: value.type,
    version: value.version,
    operationVersion: value.operationVersion,
    operationTime: value.operationTime,
    originatingUser: value.originatingUser,
    clientOperationId: value.clientOperationId,
    operationId: value.operationId,
  };
  if (value.type === 'update') {
    return { ...base, changes: value.changes ?? { version: 0 } } as SyncOperation;
  }
  return { ...base, data: value.data ?? {} } as SyncOperation;
}

/** Decodes the deployed push body (a bare operation array) into a canonical push request. */
export function decodePushRequest(raw: readonly StoryUpdate[]): PushRequest {
  return {
    operations: raw.map((update) => decodeOperation(update)),
  } as PushRequest;
}

/** Encodes a canonical push response into the deployed result shape (no route `message`). */
export function encodePushResponse(response: PushResponse): Omit<SyncPushResult, 'message'> {
  return {
    processedUpdates: response.processed,
    serverMaxOperationVersion: response.maxOperationVersion,
    applied: response.applied as SyncPushResult['applied'],
    conflicts: response.conflicts as SyncPushResult['conflicts'],
  };
}

/**
 * Decodes the deployed pull query into a canonical pull request. Both halves of the roster
 * fingerprint or neither: a half-sent fingerprint is treated as no fingerprint, which keeps
 * old clients on the legacy always-send behaviour.
 */
export function decodePullQuery(query: KeresServerPullQuery): PullRequest<KeresServerPullExtras> {
  const favorites =
    query.favoritesCount !== undefined && query.favoritesMaxVersion !== undefined
      ? { count: query.favoritesCount, maxVersion: query.favoritesMaxVersion }
      : undefined;
  return {
    cursor: query.lastOperationVersion,
    extras: {
      lastPublicFavoriteVersion: query.lastPublicFavoriteVersion,
      favorites,
      capabilitiesVersion: query.capabilitiesVersion,
      lastCapabilityEpoch: query.lastCapabilityEpoch,
      hiddenTypes: query.hiddenTypes ? query.hiddenTypes.split(',').filter(Boolean) : undefined,
    },
  } as unknown as PullRequest<KeresServerPullExtras>;
}

/** Encodes a canonical pull page into the deployed page body (no route `message`). */
export function encodePullResponse(
  page: PullResponse<KeresServerPullExtras>,
): KeresServerPullPageBody {
  const role = page.extras?.role;
  return {
    updates: page.operations.map((operation) => encodeOperation(operation)),
    publicFavorites: page.extras?.publicFavorites ?? [],
    serverMaxOperationVersion: page.maxOperationVersion,
    // A custom role (`custom:<id>`) has no legacy word: degrade to reader, which keeps an old
    // client's local gates closed while the server enforces the real grants either way.
    role: role === 'owner' || role === 'writer' ? role : 'reader',
    favoritesFingerprint: page.extras?.favoritesFingerprint,
    ...(page.extras?.capabilities ? { capabilities: page.extras.capabilities } : {}),
    ...(page.extras?.revealedRows ? { revealedRows: page.extras.revealedRows } : {}),
  };
}

export const keresServerWireCodec = {
  encodeOperation,
  decodeOperation,
  decodePushRequest,
  encodePushResponse,
  decodePullQuery,
  encodePullResponse,
};
