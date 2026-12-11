import { describe, expect, it } from 'vitest';
import { SYNC_CONFLICT_REASONS } from '../protocol/SyncConflictReason.js';
import { assertSyncCursor, isSyncCursor } from '../protocol/SyncCursors.js';
import {
  MAX_SYNC_BATCH_SIZE,
  MAX_SYNC_PULL_BATCH,
  SYNC_PROTOCOL_VERSION,
} from '../protocol/limits.js';
import {
  SYNC_CLIENT_IMMUTABLE_FIELDS,
  SYNC_CLIENT_IMMUTABLE_FIELD_SET,
  omitSyncImmutableFields,
} from '../protocol/immutableFields.js';

describe('protocol constants', () => {
  it('keeps the ceilings and the canonical wire version explicit', () => {
    expect(MAX_SYNC_BATCH_SIZE).toBe(200);
    expect(MAX_SYNC_PULL_BATCH).toBe(500);
    expect(SYNC_PROTOCOL_VERSION).toBe(1);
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
        storyId: 's',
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
    expect(new Set(SYNC_CONFLICT_REASONS).size).toBe(SYNC_CONFLICT_REASONS.length);
  });
});
