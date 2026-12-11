import { describe, expect, it } from 'vitest';
import { defaultJsonWireCodec } from '../codec/defaultJsonWireCodec.js';
import { defineWireCodec } from '../codec/defineWireCodec.js';
import { assertWireCodecContract, deepEqual } from '../codec/contractTests.js';
import type { SyncOperation } from '../protocol/SyncOperation.js';
import type {
  PullRequest,
  PullResponse,
  PushRequest,
  PushResponse,
} from '../protocol/Transport.js';

const operation: SyncOperation = {
  type: 'update',
  entity: 'Chapter',
  id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  version: 3,
  operationVersion: 5,
  changes: { version: 3, title: 'New title' },
};

const pushRequest: PushRequest = {
  scopeId: 'story-1',
  operations: [operation],
  clientId: 'device-1',
  protocolVersion: 1,
};

const pullRequest: PullRequest = {
  scopeId: 'story-1',
  cursor: 4,
  limit: 500,
  clientId: 'device-1',
  protocolVersion: 1,
};

const pushResponse: PushResponse = {
  processed: 1,
  maxOperationVersion: 5,
  applied: [
    {
      operationId: 'op-5',
      clientOperationId: 'local-1',
      operationVersion: 5,
      entityVersion: 4,
      entity: 'Chapter',
      entityId: operation.id!,
    },
  ],
  conflicts: [],
};

const pullResponse: PullResponse = {
  operations: [operation],
  maxOperationVersion: 5,
  nextCursor: 5,
  hasMore: false,
};

describe('defaultJsonWireCodec', () => {
  it('is the identity for the canonical wire', () => {
    expect(defaultJsonWireCodec.encodeOperation(operation)).toBe(operation);
    expect(defaultJsonWireCodec.decodeOperation(operation)).toBe(operation);
    expect(defaultJsonWireCodec.encodePush(pushRequest)).toBe(pushRequest);
    expect(defaultJsonWireCodec.decodePush(pushResponse)).toBe(pushResponse);
    expect(defaultJsonWireCodec.encodePull(pullRequest)).toBe(pullRequest);
    expect(defaultJsonWireCodec.decodePull(pullResponse)).toBe(pullResponse);
  });

  it('passes the contract helper in both directions', () => {
    expect(() =>
      assertWireCodecContract({
        name: 'canonical',
        codec: defaultJsonWireCodec,
        operation,
        wireOperation: operation,
        pushRequest,
        wirePushRequest: pushRequest,
        pullRequest,
        wirePullRequest: pullRequest,
        wirePushResponse: pushResponse,
        pushResponse,
        wirePullResponse: pullResponse,
        pullResponse,
      }),
    ).not.toThrow();
  });

  it('reports a codec that changes a field', () => {
    const broken = {
      ...defaultJsonWireCodec,
      encodeOperation: () => ({ ...operation, entity: 'Scene' }),
    };
    expect(() =>
      assertWireCodecContract({
        name: 'broken',
        codec: broken,
        operation,
        wireOperation: operation,
        pushRequest,
        wirePushRequest: pushRequest,
        pullRequest,
        wirePullRequest: pullRequest,
        wirePushResponse: pushResponse,
        pushResponse,
        wirePullResponse: pullResponse,
        pullResponse,
      }),
    ).toThrow(/broken: encodeOperation did not round-trip/);
  });
});

describe('defineWireCodec', () => {
  it('returns the codec unchanged', () => {
    const codec = defineWireCodec(defaultJsonWireCodec);
    expect(codec).toBe(defaultJsonWireCodec);
  });
});

describe('deepEqual', () => {
  it('compares dates, arrays and objects regardless of key order', () => {
    expect(deepEqual(new Date(0), new Date(0))).toBe(true);
    expect(deepEqual(new Date(0), new Date(1))).toBe(false);
    expect(deepEqual([1, { a: 2 }], [1, { a: 2 }])).toBe(true);
    expect(deepEqual([1, 2], [1])).toBe(false);
    expect(deepEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 2 })).toBe(false);
    expect(deepEqual({ a: 1 }, { b: 1 })).toBe(false);
    expect(deepEqual(null, {})).toBe(false);
    expect(deepEqual(undefined, undefined)).toBe(true);
  });
});
