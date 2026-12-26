import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FavoriteSchema } from '../../../schemas/narrative/FavoriteSchemas';
import {
  StoryUpdateSchema,
  StoryUpdatesArraySchema,
  SyncConflictSchema,
  safeParseStoryUpdate,
} from '../../../schemas/sync/SyncSchemas';

/**
 * Golden Keres v1 wire fixtures. Phase 0 freezes the deployed JSON before the
 * generic engine and the codec are introduced: the API parity test feeds these
 * shapes through the real routes and the eventual Keres codec must reproduce
 * them byte for byte. Values (ids, timestamps) are illustrative; the key sets
 * are the contract.
 */

const FIXTURES = resolve(__dirname, '../../fixtures/sync-wire');

function load<T>(name: string): T {
  return JSON.parse(readFileSync(resolve(FIXTURES, `${name}.json`), 'utf8')) as T;
}

/** Mirrors the pull route response (see `apps/api/src/modules/sync/sync.route.ts`). */
const PullPageSchema = z.object({
  message: z.string(),
  updates: z.array(StoryUpdateSchema),
  publicFavorites: z.array(FavoriteSchema),
  serverMaxOperationVersion: z.number().int().nonnegative(),
  role: z.enum(['owner', 'writer', 'reader']),
  favoritesFingerprint: z
    .object({
      count: z.number().int().nonnegative(),
      maxVersion: z.number().int().nonnegative(),
    })
    .optional(),
});

const pushBody = load<Record<string, unknown>[]>('push-body');
const pullPage = load<Record<string, unknown>>('pull-page');
const conflict = load<Record<string, unknown>>('conflict');
const duplicate = load<Record<string, unknown>>('duplicate');

describe('golden Keres v1 wire fixtures', () => {
  it('accepts the push body with the same per-operation validation the server applies', () => {
    expect(StoryUpdatesArraySchema.safeParse(pushBody).success).toBe(true);

    for (const operation of pushBody) {
      const parsed = safeParseStoryUpdate(operation);
      expect(parsed.success, parsed.success ? '' : parsed.error).toBe(true);
    }
  });

  it('keeps the push envelope fields the client and server exchange', () => {
    expect(pushBody.map((operation) => operation.type)).toEqual(['create', 'update', 'delete']);
    expect(Object.keys(pushBody[0]).sort()).toEqual([
      'clientOperationId',
      'data',
      'entity',
      'id',
      'operationTime',
      'originatingUser',
      'type',
      'version',
    ]);
    expect(Object.keys(pushBody[1]).sort()).toEqual([
      'changes',
      'clientOperationId',
      'entity',
      'id',
      'operationTime',
      'originatingUser',
      'type',
      'version',
    ]);
    expect(Object.keys(pushBody[2]).sort()).toEqual([
      'clientOperationId',
      'entity',
      'id',
      'operationTime',
      'originatingUser',
      'type',
      'version',
    ]);
  });

  it('accepts the pull page, including role, public favorites and the fingerprint', () => {
    expect(PullPageSchema.safeParse(pullPage).success).toBe(true);
    expect(pullPage.favoritesFingerprint).toEqual({ count: 1, maxVersion: 1 });
    expect(pullPage.publicFavorites).toHaveLength(1);
    expect(pullPage.role).toBe('owner');
  });

  it('keeps the pull page top-level keys the deployed route returns', () => {
    expect(Object.keys(pullPage).sort()).toEqual([
      'favoritesFingerprint',
      'message',
      'publicFavorites',
      'role',
      'serverMaxOperationVersion',
      'updates',
    ]);
  });

  it('accepts both conflict payloads through the shared schema', () => {
    expect(SyncConflictSchema.safeParse(conflict).success).toBe(true);
    expect(SyncConflictSchema.safeParse(duplicate).success).toBe(true);
  });

  it('keeps the version-conflict comparison fields', () => {
    expect(Object.keys(conflict).sort()).toEqual([
      'attemptedChanges',
      'changedFields',
      'clientOperationId',
      'clientVersion',
      'entity',
      'entityId',
      'entityOperationVersion',
      'message',
      'reason',
      'serverEntity',
      'serverVersion',
      'type',
    ]);
  });

  it('keeps the duplicate twin and the row it collides with', () => {
    expect(Object.keys(duplicate).sort()).toEqual([
      'attemptedChanges',
      'clientOperationId',
      'clientVersion',
      'entity',
      'entityId',
      'message',
      'ownEntity',
      'reason',
      'serverEntity',
      'serverVersion',
      'type',
    ]);
    expect(duplicate.reason).toBe('duplicate');
    expect(duplicate.serverEntity).toMatchObject({ isDeleted: false });
    expect(duplicate.ownEntity).toMatchObject({ isDeleted: true });
  });
});
