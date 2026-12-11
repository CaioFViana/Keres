import { describe, expect, it } from 'vitest';
import type {
  SyncCreateOperation,
  SyncDeleteOperation,
  SyncUpdateOperation,
} from '../protocol/SyncOperation.js';
import {
  deriveBaseVersion,
  describeIncorporatedOperation,
  detailOf,
  maskSupersededUpdate,
  syncEntityKey,
  throwIfSyncAborted,
} from '../core/operationLog.js';

describe('deriveBaseVersion', () => {
  it('returns the version the edit rested on', () => {
    expect(deriveBaseVersion({ version: 4 })).toBe(3);
    expect(deriveBaseVersion({ version: 1 })).toBe(0);
  });

  it('returns undefined when the payload carries no resulting version', () => {
    expect(deriveBaseVersion({})).toBeUndefined();
    expect(deriveBaseVersion({ version: 0 })).toBeUndefined();
    expect(deriveBaseVersion({ version: '4' })).toBeUndefined();
    expect(deriveBaseVersion({ version: null })).toBeUndefined();
  });
});

describe('small helpers', () => {
  it('logs the message of an error, or the value itself', () => {
    expect(detailOf(new Error('boom'))).toBe('boom');
    expect(detailOf({ message: 'shaped' })).toBe('shaped');
    expect(detailOf('plain')).toBe('plain');
    expect(detailOf(null)).toBeNull();
  });

  it('builds an entity key', () => {
    expect(syncEntityKey('Scene', 'abc')).toBe('Scene:abc');
  });

  it('throws a named AbortError only when the signal is aborted', () => {
    expect(() => throwIfSyncAborted({ aborted: false })).not.toThrow();
    try {
      throwIfSyncAborted({ aborted: true });
      throw new Error('expected a throw');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).name).toBe('AbortError');
      expect((error as Error).message).toBe('Sync cycle aborted.');
    }
  });
});

describe('maskSupersededUpdate', () => {
  const later = (fields: string[], serverOperationVersion = 9, restores = false) => ({
    serverOperationVersion,
    fields: new Set(fields),
    restores,
  });
  const update = (changes: Record<string, unknown>): SyncUpdateOperation =>
    ({
      type: 'update',
      entity: 'Character',
      id: 'X',
      version: 3,
      operationVersion: 5,
      changes: { ...changes, version: 3, updatedAt: '2026-01-01T00:00:00.000Z' },
    }) as SyncUpdateOperation;

  it('passes an operation through when nothing later was incorporated', () => {
    const operation = update({ name: 'Remote' });
    expect(maskSupersededUpdate(operation, [later(['name'], 5), later(['name'], 2)], true)).toBe(
      operation,
    );
  });

  it('keeps only the fields no later operation rewrote, never moving the version', () => {
    const masked = maskSupersededUpdate(
      update({ name: 'Remote', title: 'Remote title' }),
      [later(['name'])],
      true,
    ) as SyncUpdateOperation;

    expect(masked.changes).toEqual({ title: 'Remote title' });
  });

  it('drops an operation whose every field was rewritten later', () => {
    expect(maskSupersededUpdate(update({ name: 'Remote' }), [later(['name'])], true)).toBeNull();
  });

  it('turns a create over an existing row into an update of what is left', () => {
    const create: SyncCreateOperation = {
      type: 'create',
      entity: 'Character',
      id: 'X',
      operationVersion: 5,
      version: 1,
      data: { name: 'Remote', title: 'T', version: 1 },
    };

    expect(maskSupersededUpdate(create, [later(['name'])], true)).toMatchObject({
      type: 'update',
      changes: { title: 'T' },
    });
    expect(maskSupersededUpdate(create, [later(['name'])], false)).toBe(create);
  });

  it('drops a deletion a later restore undid, and masks its tombstone otherwise', () => {
    const deletion: SyncDeleteOperation = {
      type: 'delete',
      entity: 'Character',
      id: 'X',
      operationVersion: 5,
      data: { name: 'Tomb', title: 'T', isDeleted: true },
    };

    expect(maskSupersededUpdate(deletion, [later(['isDeleted'], 9, true)], true)).toBeNull();
    expect(maskSupersededUpdate(deletion, [later(['name'])], true)).toMatchObject({
      type: 'delete',
      data: { title: 'T', isDeleted: true },
    });
  });

  it('keeps a deletion without a tombstone body as it is', () => {
    const deletion: SyncDeleteOperation = {
      type: 'delete',
      entity: 'Character',
      id: 'X',
      operationVersion: 5,
    };
    expect(maskSupersededUpdate(deletion, [later(['name'])], true)).toBe(deletion);
  });
});

describe('describeIncorporatedOperation', () => {
  it('lists the content fields a synchronized row wrote and whether it restored', () => {
    expect(
      describeIncorporatedOperation({
        payload: JSON.stringify({ name: 'N', isDeleted: false, version: 4, updatedAt: 'x' }),
        serverOperationVersion: 7,
      }),
    ).toEqual({
      serverOperationVersion: 7,
      fields: new Set(['name', 'isDeleted']),
      restores: true,
    });
  });

  it('ignores rows the server never ordered and payloads it cannot read', () => {
    expect(describeIncorporatedOperation({ payload: '{}', serverOperationVersion: 0 })).toBeNull();
    expect(
      describeIncorporatedOperation({ payload: 'nope', serverOperationVersion: 3 }),
    ).toBeNull();
    expect(describeIncorporatedOperation({ payload: '5', serverOperationVersion: 3 })).toBeNull();
  });
});
