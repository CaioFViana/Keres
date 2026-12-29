import { describe, expect, it } from 'vitest';
import { SYNC_CONFLICT_REASONS } from '../protocol/SyncConflictReason';
import { assertSyncCursor, isSyncCursor } from '../protocol/SyncCursors';
import { MAX_SYNC_BATCH_SIZE, MAX_SYNC_PULL_BATCH } from '../protocol/limits';
import {
  canTalkToServer,
  isProtocolSupported,
  MIN_SUPPORTED_SYNC_PROTOCOL,
  negotiateSyncProtocol,
  SYNC_PROTOCOL_VERSION,
} from '../protocol/SyncProtocol';
import {
  SYNC_CLIENT_IMMUTABLE_FIELDS,
  SYNC_CLIENT_IMMUTABLE_FIELD_SET,
  omitSyncImmutableFields,
} from '../protocol/immutableFields';

describe('protocol constants', () => {
  it('keeps the ceilings and the canonical wire version explicit', () => {
    expect(MAX_SYNC_BATCH_SIZE).toBe(200);
    expect(MAX_SYNC_PULL_BATCH).toBe(500);
    expect(SYNC_PROTOCOL_VERSION).toBe(7);
    expect(MIN_SUPPORTED_SYNC_PROTOCOL).toBe(6);
  });

  it('lists the immutable fields once, in both tuple and set form', () => {
    expect(SYNC_CLIENT_IMMUTABLE_FIELDS).toContain('version');
    expect(SYNC_CLIENT_IMMUTABLE_FIELD_SET.size).toBe(SYNC_CLIENT_IMMUTABLE_FIELDS.length);
    for (const field of SYNC_CLIENT_IMMUTABLE_FIELDS) {
      expect(SYNC_CLIENT_IMMUTABLE_FIELD_SET.has(field)).toBe(true);
    }
  });

  it('omits immutable fields and keeps content fields', () => {
    expect(
      omitSyncImmutableFields({
        id: 'x',
        scopeId: 's',
        version: 4,
        title: 'Kept',
        nested: { a: 1 },
      }),
    ).toEqual({ title: 'Kept', nested: { a: 1 } });
  });

  it('accepts non-negative integer cursors only', () => {
    expect(isSyncCursor(0)).toBe(true);
    expect(isSyncCursor(12)).toBe(true);
    expect(isSyncCursor(-1)).toBe(false);
    expect(isSyncCursor(1.5)).toBe(false);
    expect(isSyncCursor('1')).toBe(false);
    expect(isSyncCursor(undefined)).toBe(false);
  });

  it('asserts a cursor and names the value it refused', () => {
    expect(() => assertSyncCursor(0)).not.toThrow();
    expect(() => assertSyncCursor(-1)).toThrow('Invalid sync cursor: -1.');
    expect(() => assertSyncCursor('x')).toThrow('Invalid sync cursor: x.');
  });

  it('publishes every refusal reason the engine classifies', () => {
    expect(SYNC_CONFLICT_REASONS).toContain('version_conflict');
    expect(SYNC_CONFLICT_REASONS).toContain('duplicate');
    expect(SYNC_CONFLICT_REASONS).toContain('permission_revoked');
    expect(new Set(SYNC_CONFLICT_REASONS).size).toBe(SYNC_CONFLICT_REASONS.length);
  });

  it('serves the current and minimum protocols, refusing outside the range', () => {
    expect(isProtocolSupported(7)).toBe(true);
    expect(isProtocolSupported(6)).toBe(true);
    expect(isProtocolSupported(5)).toBe(false);
    expect(isProtocolSupported(8)).toBe(false);
    expect(isProtocolSupported('7')).toBe(true);
    expect(isProtocolSupported(undefined)).toBe(false);
    expect(canTalkToServer({ current: 7, minSupported: 6 })).toBe(true);
    // A 6-only server (1.11.x) overlaps this build's range at its minimum: talkable, at 6.
    expect(canTalkToServer({ current: 6, minSupported: 6 })).toBe(true);
    expect(canTalkToServer({ current: 5, minSupported: 5 })).toBe(false);
    expect(canTalkToServer({ current: 8, minSupported: 8 })).toBe(false);
    expect(canTalkToServer(null)).toBe(false);
    expect(negotiateSyncProtocol({ current: 6, minSupported: 6 })).toBe(6);
    expect(negotiateSyncProtocol({ current: 7, minSupported: 6 })).toBe(7);
    expect(negotiateSyncProtocol({ current: 9, minSupported: 7 })).toBe(7);
    expect(negotiateSyncProtocol({ current: 6 })).toBeNull();
  });
});
