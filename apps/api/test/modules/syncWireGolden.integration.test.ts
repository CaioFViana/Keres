import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db';
import { favorites, stories } from '@/db/schema';
import { newId, registerUser, request, type TestUser, uploadTestStory } from '@test/helpers/app';
import { truncateAll } from '@test/helpers/database';

/**
 * Phase 0 golden wire test against the real routes. The static fixtures in
 * `packages/shared/test/fixtures/sync-wire` define the Keres v1 JSON contract;
 * this suite proves the API still emits those key sets. Ids and timestamps are
 * real in the request but the assertions compare structure, because the
 * contract being frozen is the field set, not the values.
 */

const FIXTURES = resolve(__dirname, '../../../../packages/shared/test/fixtures/sync-wire');

function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(resolve(FIXTURES, `${name}.json`), 'utf8')) as T;
}

const keys = (value: Record<string, unknown>) => Object.keys(value).sort();

let ana: TestUser;
let storyId: string;

const push = (updates: unknown[]) =>
  request('POST', `/sync/${storyId}`, { token: ana.token, body: updates });

const pull = (query: Record<string, number | undefined> = {}) =>
  request('GET', `/sync/${storyId}/pull`, {
    token: ana.token,
    query: { lastOperationVersion: 0, lastPublicFavoriteVersion: 0, ...query },
  });

const createCharacter = (id: string, name: string) => ({
  type: 'create',
  entity: 'Character',
  id,
  version: 0,
  data: { id, storyId, name },
  clientOperationId: newId(),
});

const updateCharacter = (id: string, name: string, version: number) => ({
  type: 'update',
  entity: 'Character',
  id,
  version,
  changes: { name, version },
  clientOperationId: newId(),
});

const createTag = (id: string, name: string) => ({
  type: 'create',
  entity: 'Tag',
  id,
  version: 0,
  data: { name, color: null, isFavorite: false, extraNotes: null },
  clientOperationId: newId(),
});

beforeEach(async () => {
  await truncateAll();
  ana = await registerUser('ana');
  storyId = (await uploadTestStory(ana.token)).id;
});

describe('golden wire parity', () => {
  it('accepts the recorded push body and answers with the deployed push envelope', async () => {
    const characterId = newId();
    const recorded = fixture<Record<string, unknown>[]>('push-body');
    const adapted = recorded.map((operation, index) => ({
      ...operation,
      id: characterId,
      originatingUser: ana.userId,
      clientOperationId: `golden-push-${index + 1}`,
      ...(operation.type === 'create'
        ? { data: { ...(operation.data as object), id: characterId, storyId } }
        : {}),
    }));

    const { status, data } = await push(adapted);

    expect(status).toBe(200);
    expect(data.conflicts).toEqual([]);
    expect(data.applied).toHaveLength(recorded.length);
    expect(keys(data)).toEqual([
      'applied',
      'conflicts',
      'message',
      'processedUpdates',
      'serverMaxOperationVersion',
    ]);
  });

  it('emits the recorded pull page, including role, public favorites and the fingerprint', async () => {
    const characterId = newId();
    const recorded = fixture<Record<string, unknown>[]>('push-body');
    await push(
      recorded.map((operation, index) => ({
        ...operation,
        id: characterId,
        originatingUser: ana.userId,
        clientOperationId: `golden-pull-${index + 1}`,
        ...(operation.type === 'create'
          ? { data: { ...(operation.data as object), id: characterId, storyId } }
          : {}),
      })),
    );

    await db
      .update(stories)
      .set({ favoriteBehavior: 'individual_public' })
      .where(eq(stories.id, storyId));
    const bia = await registerUser('bia');
    await db.insert(favorites).values({
      id: newId(),
      storyId,
      entityId: characterId,
      entityType: 'Character',
      userId: bia.userId,
      createdAt: new Date(),
      updatedAt: new Date(),
      version: 1,
      isDeleted: false,
      deletedAt: null,
    });

    const { status, data } = await pull();

    expect(status).toBe(200);
    const expected = fixture<Record<string, unknown>>('pull-page');
    expect(keys(data)).toEqual(keys(expected));
    expect(keys(data.favoritesFingerprint)).toEqual(['count', 'maxVersion']);
    expect(data.publicFavorites.length).toBeGreaterThan(0);
    expect(keys(data.publicFavorites[0])).toEqual(keys((expected.publicFavorites as any[])[0]));

    const characterUpdates = data.updates.filter(
      (update: any) => update.entity === 'Character' && update.id === characterId,
    );
    for (const type of ['create', 'update', 'delete']) {
      const actual = characterUpdates.find((update: any) => update.type === type);
      const recordedUpdate = (expected.updates as any[]).find((update) => update.type === type);
      expect(actual, `the pull lost the ${type} operation`).toBeDefined();
      expect(keys(actual)).toEqual(keys(recordedUpdate));
    }
  });

  it('emits the recorded version-conflict comparison payload', async () => {
    const characterId = newId();
    const created = await push([createCharacter(characterId, 'Keres')]);
    const base = created.data.applied[0].entityVersion;
    await push([updateCharacter(characterId, 'Nyx', base)]);

    const { data } = await push([updateCharacter(characterId, 'Outra', base)]);

    expect(data.conflicts).toHaveLength(1);
    expect(keys(data.conflicts[0])).toEqual(keys(fixture<Record<string, unknown>>('conflict')));
  });

  it('emits the recorded duplicate payload with the twin and its own tombstone', async () => {
    const first = newId();
    const second = newId();
    await push([createTag(first, 'Vilões')]);
    await push([{ type: 'delete', entity: 'Tag', id: first, version: 1 }]);
    await push([createTag(second, 'Vilões')]);

    const { data } = await push([
      {
        type: 'update',
        entity: 'Tag',
        id: first,
        version: 2,
        changes: { isDeleted: false, version: 2 },
        clientOperationId: newId(),
      },
    ]);

    expect(data.conflicts).toHaveLength(1);
    expect(keys(data.conflicts[0])).toEqual(keys(fixture<Record<string, unknown>>('duplicate')));
  });
});
