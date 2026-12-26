import type { StoryUpdate, SyncPushResult } from '@keres/shared';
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
  role?: 'owner' | 'writer' | 'reader';
}

/** The pull query the deployed API accepts. Undefined fields are omitted by the transport. */
export interface KeresServerPullQuery {
  lastOperationVersion: number;
  lastPublicFavoriteVersion?: number;
  favoritesCount?: number;
  favoritesMaxVersion?: number;
}

/** The deployed pull page body, without the route-owned `message` field. */
export interface KeresServerPullPageBody {
  updates: StoryUpdate[];
  publicFavorites: KeresPublicFavoriteRow[];
  serverMaxOperationVersion: number;
  role: 'owner' | 'writer' | 'reader';
  favoritesFingerprint?: FavoritesFingerprint;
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
    },
  } as unknown as PullRequest<KeresServerPullExtras>;
}

/** Encodes a canonical pull page into the deployed page body (no route `message`). */
export function encodePullResponse(
  page: PullResponse<KeresServerPullExtras>,
): KeresServerPullPageBody {
  return {
    updates: page.operations.map((operation) => encodeOperation(operation)),
    publicFavorites: page.extras?.publicFavorites ?? [],
    serverMaxOperationVersion: page.maxOperationVersion,
    role: page.extras?.role ?? 'reader',
    favoritesFingerprint: page.extras?.favoritesFingerprint,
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
