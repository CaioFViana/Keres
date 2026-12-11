import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createZodWireCodec } from '../codec/zod/index.js';

/**
 * The opt-in zod codec helper: decode sides validate through the host schemas before the
 * field mapping runs; a renamed wire field (`kind`/`recordId`) is caught by validation or by
 * the mapping, never silently passed through.
 */

const WireOperationSchema = z.object({
  kind: z.enum(['create', 'update', 'delete']),
  recordId: z.string(),
  version: z.number(),
  data: z.record(z.string(), z.unknown()).optional(),
  changes: z.record(z.string(), z.unknown()).optional(),
});
type WireOperation = z.infer<typeof WireOperationSchema>;

const WirePushResultSchema = z.object({
  processedCount: z.number(),
  serverCursor: z.number(),
});

const codec = createZodWireCodec<WireOperation, z.infer<typeof WirePushResultSchema>>({
  operation: WireOperationSchema,
  pushResult: WirePushResultSchema,
  fromOperation: (op) => ({
    kind: op.type,
    recordId: op.id ?? '',
    version: op.version ?? 0,
    ...(op.type === 'update' ? { changes: op.changes } : { data: op.data }),
  }),
  toOperation: (wire) =>
    ({
      entity: 'Todo',
      id: wire.recordId,
      type: wire.kind,
      version: wire.version,
      ...(wire.kind === 'update' ? { changes: wire.changes ?? {} } : { data: wire.data ?? {} }),
    }) as never,
  toPushResponse: (wire) => ({
    processed: wire.processedCount,
    maxOperationVersion: wire.serverCursor,
    applied: [],
    conflicts: [],
  }),
});

describe('createZodWireCodec', () => {
  it('round-trips operations through the mapping', () => {
    const wire = codec.encodeOperation({
      entity: 'Todo',
      id: 'todo-1',
      type: 'update',
      version: 3,
      changes: { version: 2, title: 'New' },
    });
    expect(wire).toEqual({
      kind: 'update',
      recordId: 'todo-1',
      version: 3,
      changes: { version: 2, title: 'New' },
    });
    expect(codec.decodeOperation(wire)).toMatchObject({
      entity: 'Todo',
      id: 'todo-1',
      type: 'update',
      changes: { version: 2, title: 'New' },
    });
  });

  it('rejects wire operations that fail validation', () => {
    expect(() => codec.decodeOperation({ kind: 'rename', recordId: 'x' })).toThrow();
  });

  it('passes pull bodies through untouched without a pull schema or mapper', () => {
    const request = {
      scopeId: 'scope-1',
      clientId: 'client-1',
      protocolVersion: 1,
      cursor: 4,
      limit: 10,
    };
    expect(codec.encodePull(request)).toBe(request);
    const raw = { operations: [], maxOperationVersion: 9, nextCursor: 9, hasMore: false };
    expect(codec.decodePull(raw)).toBe(raw);
  });

  it('encodes a push as the mapped operation array and decodes the result', () => {
    const body = codec.encodePush({
      scopeId: 'scope-1',
      clientId: 'client-1',
      protocolVersion: 1,
      operations: [
        { entity: 'Todo', id: 'todo-1', type: 'create', version: 1, data: { title: 'A' } },
      ],
    });
    expect(body).toEqual([
      { kind: 'create', recordId: 'todo-1', version: 1, data: { title: 'A' } },
    ]);
    expect(codec.decodePush({ processedCount: 1, serverCursor: 9 })).toMatchObject({
      processed: 1,
      maxOperationVersion: 9,
    });
  });
});

const WirePullSchema = z.object({
  rows: z.array(WireOperationSchema),
  cursor: z.number(),
});
type WirePull = z.infer<typeof WirePullSchema>;

const pullCodec = createZodWireCodec<WireOperation, z.infer<typeof WirePushResultSchema>, WirePull>(
  {
    operation: WireOperationSchema,
    pushResult: WirePushResultSchema,
    pullResult: WirePullSchema,
    fromOperation: (op) => ({
      kind: op.type,
      recordId: op.id ?? '',
      version: op.version ?? 0,
      ...(op.type === 'update' ? { changes: op.changes } : { data: op.data }),
    }),
    toOperation: (wire) =>
      ({
        entity: 'Todo',
        id: wire.recordId,
        type: wire.kind,
        version: wire.version,
        ...(wire.kind === 'update' ? { changes: wire.changes ?? {} } : { data: wire.data ?? {} }),
      }) as never,
    encodePush: (request) => ({ ops: request.operations.length, client: request.clientId }),
    encodePull: (request) => ({ cursor: request.cursor }),
    toPullResponse: (wire) => ({
      operations: wire.rows.map((row) => pullCodecOperation(row)),
      maxOperationVersion: wire.cursor,
      nextCursor: wire.cursor,
      hasMore: false,
    }),
  },
);

function pullCodecOperation(wire: WireOperation) {
  return {
    entity: 'Todo',
    id: wire.recordId,
    type: wire.kind,
    version: wire.version,
    ...(wire.kind === 'update' ? { changes: wire.changes ?? {} } : { data: wire.data ?? {} }),
  } as never;
}

const castPullCodec = createZodWireCodec<
  WireOperation,
  z.infer<typeof WirePushResultSchema>,
  WirePull
>({
  operation: WireOperationSchema,
  pushResult: WirePushResultSchema,
  pullResult: WirePullSchema,
  fromOperation: (op) => ({
    kind: op.type,
    recordId: op.id ?? '',
    version: op.version ?? 0,
    ...(op.type === 'update' ? { changes: op.changes } : { data: op.data }),
  }),
  toOperation: (wire) =>
    ({
      entity: 'Todo',
      id: wire.recordId,
      type: wire.kind,
      version: wire.version,
      ...(wire.kind === 'update' ? { changes: wire.changes ?? {} } : { data: wire.data ?? {} }),
    }) as never,
});

describe('createZodWireCodec pull side', () => {
  it('validates and maps pull results and uses the custom pull/push bodies', () => {
    expect(
      pullCodec.encodePull({
        scopeId: 'scope-1',
        clientId: 'c',
        protocolVersion: 1,
        cursor: 7,
        limit: 10,
      }),
    ).toEqual({ cursor: 7 });
    expect(
      pullCodec.encodePush({
        scopeId: 'scope-1',
        clientId: 'client-9',
        protocolVersion: 1,
        operations: [{ entity: 'Todo', id: 't1', type: 'create', version: 1, data: {} }],
      }),
    ).toEqual({ ops: 1, client: 'client-9' });
    expect(
      pullCodec.decodePull({
        rows: [{ kind: 'create', recordId: 't1', version: 1, data: { title: 'A' } }],
        cursor: 12,
      }),
    ).toMatchObject({
      maxOperationVersion: 12,
      nextCursor: 12,
      operations: [{ id: 't1', data: { title: 'A' } }],
    });
    expect(() => pullCodec.decodePull({ rows: 'nope', cursor: 1 })).toThrow();
  });

  it('casts a validated pull result when no mapper is configured', () => {
    const raw = { rows: [], cursor: 3 };
    expect(castPullCodec.decodePull(raw)).toEqual(raw);
    expect(() => castPullCodec.decodePull({ rows: [], cursor: 'x' })).toThrow();
  });
});
