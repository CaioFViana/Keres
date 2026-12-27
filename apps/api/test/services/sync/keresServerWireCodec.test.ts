import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodePullQuery,
  encodePullResponse,
  encodePushResponse,
  keresServerWireCodec,
} from '@/services/sync/keresServerWireCodec';

/**
 * Golden Keres v1 wire pin, server side (Phase 6): the fixture operations from
 * `packages/shared/test/fixtures/sync-wire` must encode to the exact JSON strings the client
 * codec (`apps/client/src/services/sync/keresWireCodec.ts`) produces — the same literals are
 * asserted there. Byte identity between the two apps is the contract; the fixtures are frozen.
 */
const FIXTURES = resolve(__dirname, '../../../../../packages/shared/test/fixtures/sync-wire');

function load<T>(name: string): T {
  return JSON.parse(readFileSync(resolve(FIXTURES, `${name}.json`), 'utf8')) as T;
}

const pushBody = load<Record<string, unknown>[]>('push-body');
const pullPage = load<Record<string, unknown>>('pull-page');

const PINNED_PUSH_OPS = [
  '{"entity":"Character","id":"01ARZ3NDEKTSV4RRFFQ69G5FAV","type":"create","version":0,"operationTime":"2026-12-09T12:00:00.000Z","originatingUser":"01ARZ3NDEKTSV4RRFFQ69G5FB0","clientOperationId":"01ARZ3NDEKTSV4RRFFQ69G5FB1","data":{"id":"01ARZ3NDEKTSV4RRFFQ69G5FAV","storyId":"01ARZ3NDEKTSV4RRFFQ69G5FAW","name":"Keres"}}',
  '{"entity":"Character","id":"01ARZ3NDEKTSV4RRFFQ69G5FAV","type":"update","version":1,"operationTime":"2026-12-09T12:01:00.000Z","originatingUser":"01ARZ3NDEKTSV4RRFFQ69G5FB0","clientOperationId":"01ARZ3NDEKTSV4RRFFQ69G5FB2","changes":{"version":1,"name":"Nyx"}}',
  '{"entity":"Character","id":"01ARZ3NDEKTSV4RRFFQ69G5FAV","type":"delete","version":2,"operationTime":"2026-12-09T12:02:00.000Z","originatingUser":"01ARZ3NDEKTSV4RRFFQ69G5FB0","clientOperationId":"01ARZ3NDEKTSV4RRFFQ69G5FB3","data":{}}',
];

const PINNED_PULL_OPS = [
  '{"entity":"Character","id":"01ARZ3NDEKTSV4RRFFQ69G5FAV","type":"create","version":1,"operationVersion":4,"operationTime":"2026-12-09T12:00:00.000Z","originatingUser":"01ARZ3NDEKTSV4RRFFQ69G5FB0","clientOperationId":"01ARZ3NDEKTSV4RRFFQ69G5FB1","operationId":"01ARZ3NDEKTSV4RRFFQ69G5FC0","data":{"name":"Keres","version":1,"createdAt":"2026-12-09T12:00:00.000Z","updatedAt":"2026-12-09T12:00:00.000Z","isDeleted":false,"deletedAt":null}}',
  '{"entity":"Character","id":"01ARZ3NDEKTSV4RRFFQ69G5FAV","type":"update","version":2,"operationVersion":5,"operationTime":"2026-12-09T12:01:00.000Z","originatingUser":"01ARZ3NDEKTSV4RRFFQ69G5FB0","clientOperationId":"01ARZ3NDEKTSV4RRFFQ69G5FB2","operationId":"01ARZ3NDEKTSV4RRFFQ69G5FC1","changes":{"name":"Nyx","version":2,"updatedAt":"2026-12-09T12:01:00.000Z"}}',
  '{"entity":"Character","id":"01ARZ3NDEKTSV4RRFFQ69G5FAV","type":"delete","version":3,"operationVersion":6,"operationTime":"2026-12-09T12:02:00.000Z","originatingUser":"01ARZ3NDEKTSV4RRFFQ69G5FB0","clientOperationId":"01ARZ3NDEKTSV4RRFFQ69G5FB3","operationId":"01ARZ3NDEKTSV4RRFFQ69G5FC2","data":{"name":"Nyx","version":3,"createdAt":"2026-12-09T12:00:00.000Z","updatedAt":"2026-12-09T12:02:00.000Z","isDeleted":true,"deletedAt":"2026-12-09T12:02:00.000Z"}}',
];

describe('keresServerWireCodec golden v1', () => {
  it('encodes the golden push operations to the pinned bytes', () => {
    const encoded = pushBody.map((operation) =>
      JSON.stringify(
        keresServerWireCodec.encodeOperation(keresServerWireCodec.decodeOperation(operation)),
      ),
    );
    expect(encoded).toEqual(PINNED_PUSH_OPS);
  });

  it('encodes a canonical pull page to the pinned bytes and field values', () => {
    const body = encodePullResponse({
      operations: (pullPage.updates as unknown[]).map((update) =>
        keresServerWireCodec.decodeOperation(update),
      ),
      maxOperationVersion: pullPage.serverMaxOperationVersion as number,
      nextCursor: pullPage.serverMaxOperationVersion as number,
      hasMore: true,
      extras: {
        publicFavorites: pullPage.publicFavorites as never,
        favoritesFingerprint: pullPage.favoritesFingerprint as never,
        role: pullPage.role as 'owner',
      },
    });

    expect(body.updates.map((update) => JSON.stringify(update))).toEqual(PINNED_PULL_OPS);
    expect(Object.keys(body)).toEqual([
      'updates',
      'publicFavorites',
      'serverMaxOperationVersion',
      'role',
      'favoritesFingerprint',
    ]);
    expect(body.serverMaxOperationVersion).toBe(6);
    expect(body.role).toBe('owner');
    expect(body.favoritesFingerprint).toEqual({ count: 1, maxVersion: 1 });
    expect(body.publicFavorites).toHaveLength(1);
  });

  it('encodes a push response in the deployed key order', () => {
    const body = encodePushResponse({
      processed: 3,
      maxOperationVersion: 6,
      applied: [
        { clientOperationId: 'x', operationVersion: 6, entity: 'Character', entityId: 'char-1' },
      ],
      conflicts: [],
    });
    expect(Object.keys(body)).toEqual([
      'processedUpdates',
      'serverMaxOperationVersion',
      'applied',
      'conflicts',
    ]);
    expect(body.processedUpdates).toBe(3);
  });

  it('decodes the pull query, dropping a half-sent fingerprint', () => {
    expect(
      decodePullQuery({
        lastOperationVersion: 7,
        lastPublicFavoriteVersion: 3,
        favoritesCount: 2,
        favoritesMaxVersion: 9,
      }).extras,
    ).toEqual({ lastPublicFavoriteVersion: 3, favorites: { count: 2, maxVersion: 9 } });

    expect(
      decodePullQuery({ lastOperationVersion: 7, favoritesCount: 2 }).extras?.favorites,
    ).toBeUndefined();
  });
});
