import type { Favorite, StoryCapabilities, StoryUpdate, SyncPushResult } from '@keres/shared';
import {
  defineWireCodec,
  type PullRequest,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  type SyncOperation,
} from '@keres/charon/client';
import type { FavoritesFingerprint } from './syncFavoritesFingerprint';

/**
 * The pull's side-channel data in both directions (phase 6, pulled forward into phase 4):
 * request extras carry the favourites cursor and roster fingerprint; response extras carry
 * the caller's role and the public favourites snapshot. The engine never interprets them.
 */
export interface KeresPullExtras {
  lastPublicFavoriteVersion?: number;
  favorites?: FavoritesFingerprint;
  role?: 'owner' | 'writer' | 'reader';
  publicFavorites?: Favorite[];
  favoritesFingerprint?: FavoritesFingerprint;
  /** Protocol 7: the caller's resolved grants, when this client opted in. */
  capabilities?: StoryCapabilities;
  capabilitiesVersion?: number;
  lastCapabilityEpoch?: number;
  /** Types the stored snapshot hid, so the server can reveal rows a grant change exposed. */
  hiddenTypes?: string[];
  /** Rows the server sends beside the page because an epoch change exposed them. */
  revealedRows?: Record<string, Record<string, unknown>[]>;
}

/** One page of the deployed pull response, before decoding. */
export interface KeresPullPageResponse {
  updates: StoryUpdate[];
  publicFavorites?: Favorite[];
  serverMaxOperationVersion: number;
  role: 'owner' | 'writer' | 'reader';
  favoritesFingerprint?: FavoritesFingerprint;
  capabilities?: StoryCapabilities;
  revealedRows?: Record<string, Record<string, unknown>[]>;
}

/** The pull query the deployed API expects. Undefined fields are omitted by the transport. */
export interface KeresPullQuery {
  lastOperationVersion: number;
  lastPublicFavoriteVersion?: number;
  favoritesCount?: number;
  favoritesMaxVersion?: number;
  capabilitiesVersion?: number;
  lastCapabilityEpoch?: number;
  hiddenTypes?: string;
}

export interface KeresPullRequestBody {
  query: KeresPullQuery;
}

/**
 * Keres v1 wire codec (Tier 2): a pure mapping between the generic engine vocabulary
 * (`SyncOperation`, `PushResponse`, `PullResponse`) and the deployed `StoryUpdate` wire.
 * No I/O, no validation: the client still validates the operations it builds with
 * `safeParseStoryUpdate` before sending, exactly as before.
 */
function encodeKeresOperation(operation: SyncOperation): StoryUpdate {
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

function decodeKeresOperation(raw: unknown): SyncOperation {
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

export const keresV1Codec = defineWireCodec<
  StoryUpdate,
  StoryUpdate[],
  KeresPullRequestBody,
  KeresPullExtras
>({
  encodeOperation: encodeKeresOperation,
  decodeOperation: decodeKeresOperation,

  encodePush: (request: PushRequest) =>
    request.operations.map((operation) => encodeKeresOperation(operation)),

  decodePush: (raw) => {
    const result = raw as SyncPushResult;
    return {
      processed: result.processedUpdates,
      maxOperationVersion: result.serverMaxOperationVersion,
      // Passed through untouched, including `undefined` on a pre-per-operation server:
      // `SyncPush.applyPushResult` detects that legacy shape itself.
      applied: result.applied,
      conflicts: result.conflicts,
    } as PushResponse;
  },

  encodePull: (request: PullRequest<KeresPullExtras>) => ({
    query: {
      lastOperationVersion: request.cursor,
      lastPublicFavoriteVersion: request.extras?.lastPublicFavoriteVersion,
      favoritesCount: request.extras?.favorites?.count,
      favoritesMaxVersion: request.extras?.favorites?.maxVersion,
      capabilitiesVersion: request.extras?.capabilitiesVersion,
      lastCapabilityEpoch: request.extras?.lastCapabilityEpoch,
      hiddenTypes: request.extras?.hiddenTypes?.length
        ? request.extras.hiddenTypes.join(',')
        : undefined,
    },
  }),

  decodePull: (raw) => {
    const body = raw as KeresPullPageResponse;
    const updates = body.updates ?? [];
    return {
      operations: updates.map((update) => decodeKeresOperation(update)),
      maxOperationVersion: body.serverMaxOperationVersion,
      nextCursor: body.serverMaxOperationVersion,
      hasMore: updates.length > 0,
      extras: {
        role: body.role,
        // Preserved as sent (possibly undefined): the pull loop keeps the previous page's
        // snapshot when a page carries none.
        publicFavorites: body.publicFavorites,
        favoritesFingerprint: body.favoritesFingerprint,
        capabilities: body.capabilities,
        revealedRows: body.revealedRows,
      },
    } as PullResponse<KeresPullExtras>;
  },
});

/**
 * Maps a decoded push response back to the shared `SyncPushResult` shape `SyncPush` still
 * consumes. Centralized here so the field renames live in one place with the codec.
 */
export function toSyncPushResult(response: PushResponse): SyncPushResult {
  return {
    message: '',
    processedUpdates: response.processed,
    serverMaxOperationVersion: response.maxOperationVersion,
    applied: response.applied as SyncPushResult['applied'],
    conflicts: response.conflicts as SyncPushResult['conflicts'],
  };
}
