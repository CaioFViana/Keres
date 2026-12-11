/**
 * @jest-environment node
 */
import type { StoryUpdate } from '@keres/shared';
import type { KeresAxiosInstance } from '@/src/services/api/apiClient';
import { keresV1Codec, toSyncPushResult } from '@/src/services/sync/keresWireCodec';
import { createKeresSyncTransport } from '@/src/services/sync/syncTransport';

const storyUpdate: StoryUpdate = {
  entity: 'Chapter',
  id: '01JABCDEFGHIJKLMNOPQRSTUV',
  type: 'update',
  version: 4,
  operationVersion: 12,
  operationTime: '2026-12-11T10:00:00.000Z',
  originatingUser: 'user-1',
  clientOperationId: 'local-op-1',
  operationId: 'server-op-1',
  changes: { version: 4, title: 'New title' },
};

describe('keresV1Codec', () => {
  it('round-trips an update operation field by field', () => {
    const decoded = keresV1Codec.decodeOperation(storyUpdate);
    expect(decoded).toMatchObject({
      entity: 'Chapter',
      id: '01JABCDEFGHIJKLMNOPQRSTUV',
      type: 'update',
      version: 4,
      operationVersion: 12,
      clientOperationId: 'local-op-1',
      changes: { version: 4, title: 'New title' },
    });
    expect(keresV1Codec.encodeOperation(decoded)).toEqual(storyUpdate);
  });

  it('maps create data and delete data/tombstone content', () => {
    const decoded = keresV1Codec.decodeOperation({
      ...storyUpdate,
      type: 'create',
      changes: undefined,
      data: { title: 'Created' },
    } as unknown as StoryUpdate);
    expect(decoded.type).toBe('create');
    if (decoded.type === 'create') expect(decoded.data).toEqual({ title: 'Created' });

    const encodedDelete = keresV1Codec.encodeOperation({
      entity: 'Chapter',
      id: '01JABCDEFGHIJKLMNOPQRSTUV',
      type: 'delete',
      data: { title: 'Last known' },
    } as never);
    expect(encodedDelete).toMatchObject({ type: 'delete', data: { title: 'Last known' } });
  });

  it('encodes a push as the deployed bare operation array', () => {
    const body = keresV1Codec.encodePush({
      scopeId: 'story-1',
      operations: [keresV1Codec.decodeOperation(storyUpdate)],
      clientId: '',
      protocolVersion: 0,
    });
    expect(body).toEqual([storyUpdate]);
  });

  it('decodes a push result renaming the deployed counters, preserving a legacy shape', () => {
    const decoded = keresV1Codec.decodePush({
      message: 'ok',
      processedUpdates: 3,
      serverMaxOperationVersion: 42,
      applied: [
        { clientOperationId: 'local-op-1', operationVersion: 42, entity: 'Chapter', entityId: 'x' },
      ],
      conflicts: [],
    });
    expect(decoded).toMatchObject({ processed: 3, maxOperationVersion: 42 });
    expect(decoded.applied).toHaveLength(1);

    const legacy = keresV1Codec.decodePush({ serverMaxOperationVersion: 9 } as never);
    expect(legacy.maxOperationVersion).toBe(9);
    expect(legacy.applied).toBeUndefined();
    expect(legacy.conflicts).toBeUndefined();
  });

  it('maps a pull request to the deployed query, fingerprint included', () => {
    expect(
      keresV1Codec.encodePull({
        scopeId: 'story-1',
        cursor: 7,
        limit: 500,
        clientId: '',
        protocolVersion: 0,
        extras: { lastPublicFavoriteVersion: 3, favorites: { count: 2, maxVersion: 9 } },
      }),
    ).toEqual({
      query: {
        lastOperationVersion: 7,
        lastPublicFavoriteVersion: 3,
        favoritesCount: 2,
        favoritesMaxVersion: 9,
      },
    });
  });

  it('decodes a pull page with operations and side-channel extras', () => {
    const decoded = keresV1Codec.decodePull({
      updates: [storyUpdate],
      publicFavorites: [{ id: 'fav-1' }],
      serverMaxOperationVersion: 12,
      role: 'writer',
      favoritesFingerprint: { count: 1, maxVersion: 12 },
    });
    expect(decoded.operations).toHaveLength(1);
    expect(decoded.nextCursor).toBe(12);
    expect(decoded.hasMore).toBe(true);
    expect(decoded.extras).toEqual({
      role: 'writer',
      publicFavorites: [{ id: 'fav-1' }],
      favoritesFingerprint: { count: 1, maxVersion: 12 },
    });

    const withoutSnapshot = keresV1Codec.decodePull({
      updates: [],
      serverMaxOperationVersion: 12,
      role: 'reader',
    });
    expect(withoutSnapshot.hasMore).toBe(false);
    expect(withoutSnapshot.extras?.publicFavorites).toBeUndefined();
  });

  it('maps a decoded push response back to the shared result shape', () => {
    expect(
      toSyncPushResult({
        processed: 2,
        maxOperationVersion: 30,
        applied: [{ operationVersion: 30, entity: 'Note', entityId: 'n1' }],
        conflicts: [],
      }),
    ).toMatchObject({ processedUpdates: 2, serverMaxOperationVersion: 30 });
  });
});

describe('createKeresSyncTransport', () => {
  it('posts the encoded array to the deployed push URL and decodes the result', async () => {
    const post = jest.fn(async () => ({
      data: {
        message: '',
        processedUpdates: 1,
        serverMaxOperationVersion: 5,
        applied: [],
        conflicts: [],
      },
    }));
    const transport = createKeresSyncTransport(() => ({ post }) as unknown as KeresAxiosInstance);
    const signal = new AbortController().signal;
    const response = await transport.push({
      scopeId: 'story-1',
      operations: [keresV1Codec.decodeOperation(storyUpdate)],
      clientId: '',
      protocolVersion: 0,
      signal,
    });
    expect(post).toHaveBeenCalledWith('/sync/story-1', [storyUpdate], { signal });
    expect(response).toMatchObject({ processed: 1, maxOperationVersion: 5 });
  });

  it('gets the deployed pull URL with and without the fingerprint params', async () => {
    const get = jest.fn(async () => ({
      data: { updates: [], serverMaxOperationVersion: 7, role: 'owner', publicFavorites: [] },
    }));
    const transport = createKeresSyncTransport(() => ({ get }) as unknown as KeresAxiosInstance);

    await transport.pull({
      scopeId: 'story-1',
      cursor: 7,
      limit: 500,
      clientId: '',
      protocolVersion: 0,
      extras: { lastPublicFavoriteVersion: 3, favorites: { count: 2, maxVersion: 9 } },
    });
    expect(get).toHaveBeenLastCalledWith(
      '/sync/story-1/pull?lastOperationVersion=7&lastPublicFavoriteVersion=3&favoritesCount=2&favoritesMaxVersion=9',
      { signal: undefined },
    );

    await transport.pull({
      scopeId: 'story-1',
      cursor: 7,
      limit: 500,
      clientId: '',
      protocolVersion: 0,
      extras: { lastPublicFavoriteVersion: 3 },
    });
    expect(get).toHaveBeenLastCalledWith(
      '/sync/story-1/pull?lastOperationVersion=7&lastPublicFavoriteVersion=3',
      { signal: undefined },
    );
  });
});
