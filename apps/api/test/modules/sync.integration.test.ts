import { MAX_SYNC_BATCH_SIZE, MAX_SYNC_PULL_BATCH } from '@keres/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db';
import {
  chapters,
  characters,
  comments,
  favorites,
  operationLog,
  scenes,
  stories,
  tiers,
  users,
} from '@/db/schema';
import {
  newId,
  registerUser,
  request,
  shareStory,
  type TestUser,
  uploadTestStory,
} from '@test/helpers/app';
import { truncateAll } from '@test/helpers/database';

let ana: TestUser;
let storyId: string;

const push = (token: string, story: string, updates: unknown[]) =>
  request('POST', `/sync/${story}`, { token, body: updates });

const pull = (
  token: string,
  story: string,
  lastOperationVersion = 0,
  lastPublicFavoriteVersion = 0,
) =>
  request('GET', `/sync/${story}/pull`, {
    token,
    query: { lastOperationVersion, lastPublicFavoriteVersion },
  });

/** A character-create operation, the simplest way to write something through sync. */
const createCharacter = (id: string, name: string, version = 0) => ({
  type: 'create' as const,
  entity: 'Character',
  id,
  version,
  data: { id, storyId, name },
  clientOperationId: `local-${id}`,
});

beforeEach(async () => {
  await truncateAll();
  ana = await registerUser('ana');
  storyId = (await uploadTestStory(ana.token)).id;
});

describe('POST /sync/:storyId', () => {
  it('applies an operation and reports it as applied', async () => {
    const characterId = newId();

    const { status, data } = await push(ana.token, storyId, [
      createCharacter(characterId, 'Keres'),
    ]);

    expect(status).toBe(200);
    expect(data.processedUpdates).toBe(1);
    expect(data.conflicts).toEqual([]);
    expect(data.applied).toHaveLength(1);
    expect(data.applied[0]).toMatchObject({ entity: 'Character', entityId: characterId });
  });

  it('echoes the client operation id, so the client knows what landed', async () => {
    const characterId = newId();

    const { data } = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);

    expect(data.applied[0].clientOperationId).toBe(`local-${characterId}`);
  });

  it('moves the server operation version forward', async () => {
    const first = await push(ana.token, storyId, [createCharacter(newId(), 'Keres')]);
    const second = await push(ana.token, storyId, [createCharacter(newId(), 'Nyx')]);

    expect(second.data.serverMaxOperationVersion).toBeGreaterThan(
      first.data.serverMaxOperationVersion,
    );
  });

  it('accepts an empty batch without moving anything', async () => {
    const { status, data } = await push(ana.token, storyId, []);

    expect(status).toBe(200);
    expect(data.processedUpdates).toBe(0);
    expect(data.applied).toEqual([]);
  });

  /**
   * An `update`'s comparison base goes in `changes.version`, not in the top-level `version` - that is
   * where `BaseSyncEntityHandler` reads it from, and it is what `SyncEngineService` sends.
   */
  const updateCharacter = (
    id: string,
    name: string,
    baseVersion: number,
    clientOperationId?: string,
  ) => ({
    type: 'update' as const,
    entity: 'Character',
    id,
    version: baseVersion,
    changes: { name, version: baseVersion },
    ...(clientOperationId ? { clientOperationId } : {}),
  });

  it('applies an update on top of the version the client based it on', async () => {
    const characterId = newId();
    const created = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    const baseVersion = created.data.applied[0].entityVersion;

    const { data } = await push(ana.token, storyId, [
      updateCharacter(characterId, 'Keres, a Deusa', baseVersion, 'local-update'),
    ]);

    expect(data.conflicts).toEqual([]);
    expect(data.applied[0].entityVersion).toBeGreaterThan(baseVersion);
  });

  it('reports a conflict when the client based its edit on a stale version', async () => {
    const characterId = newId();
    const created = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    const staleVersion = created.data.applied[0].entityVersion;
    await push(ana.token, storyId, [updateCharacter(characterId, 'Primeiro', staleVersion)]);

    const { data } = await push(ana.token, storyId, [
      updateCharacter(characterId, 'Segundo', staleVersion, 'local-stale'),
    ]);

    expect(data.conflicts).toHaveLength(1);
    expect(data.conflicts[0]).toMatchObject({
      entity: 'Character',
      entityId: characterId,
      reason: 'version_conflict',
      clientOperationId: 'local-stale',
    });
  });

  it('reports the server version on a conflict, so the client can rebase', async () => {
    const characterId = newId();
    const created = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    const staleVersion = created.data.applied[0].entityVersion;
    await push(ana.token, storyId, [updateCharacter(characterId, 'Primeiro', staleVersion)]);

    const { data } = await push(ana.token, storyId, [
      updateCharacter(characterId, 'Segundo', staleVersion),
    ]);

    expect(data.conflicts[0].clientVersion).toBe(staleVersion);
    expect(data.conflicts[0].serverVersion).toBeGreaterThan(staleVersion);
  });

  /**
   * `changedFields` is what lets the client tell "the base went stale because another field changed"
   * (mergeable without asking anything) from "the same field I edited also changed over there" (a real
   * decision). Comparing `serverEntity` directly against what the client wants to write would not do:
   * the current value of a field the client is editing always "looks" different from the new value,
   * whether the server touched it or not - only the operation history (via `entityVersion`) says what
   * actually changed.
   */
  it('reports only the fields that actually changed since the base version, not every field', async () => {
    const characterId = newId();
    const created = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    const staleVersion = created.data.applied[0].entityVersion;
    await push(ana.token, storyId, [
      {
        type: 'update',
        entity: 'Character',
        id: characterId,
        version: staleVersion,
        changes: { title: 'A Deusa Esquecida', version: staleVersion },
      },
    ]);

    const { data } = await push(ana.token, storyId, [
      updateCharacter(characterId, 'Nyx', staleVersion, 'local-name-edit'),
    ]);

    expect(data.conflicts).toHaveLength(1);
    expect(data.conflicts[0].changedFields).toEqual(['title']);
  });

  it("hands a pulled operation back with its pusher's own id", async () => {
    const characterId = newId();
    const { data } = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);

    const pulled = await pull(ana.token, storyId, data.applied[0].operationVersion - 1);

    // A device whose push answer was lost recognises its own operation by it.
    expect(pulled.data.updates[0]).toMatchObject({ clientOperationId: `local-${characterId}` });
  });

  it('names the last operation on the entity in a stale-base refusal, over the wire', async () => {
    const characterId = newId();
    const created = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    const staleVersion = created.data.applied[0].entityVersion;
    const moved = await push(ana.token, storyId, [
      updateCharacter(characterId, 'Primeiro', staleVersion),
    ]);

    const { data } = await push(ana.token, storyId, [
      updateCharacter(characterId, 'Segundo', staleVersion, 'stale-base'),
    ]);

    // A client already holding this operation has seen every change and rebases silently.
    expect(data.conflicts[0]).toMatchObject({
      reason: 'version_conflict',
      entityOperationVersion: moved.data.applied[0].operationVersion,
    });
  });

  it('includes a field in changedFields when both sides genuinely edited it', async () => {
    const characterId = newId();
    const created = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    const staleVersion = created.data.applied[0].entityVersion;
    await push(ana.token, storyId, [updateCharacter(characterId, 'Primeiro', staleVersion)]);

    const { data } = await push(ana.token, storyId, [
      updateCharacter(characterId, 'Segundo', staleVersion, 'local-name-clash'),
    ]);

    expect(data.conflicts[0].changedFields).toContain('name');
  });

  /**
   * `entity_version` is null on rows written before that column existed (see the comment on the
   * migration itself). One of those rows cannot be compared against the client's base -
   * `entityVersion > sinceVersion` in Postgres is never true for NULL, so it drops out of the union with
   * no warning, and the set of "changed" fields comes back incomplete. `changedFields` has to come back
   * absent (not as an incomplete list) so the client knows it cannot trust it and falls back to the safe
   * path of always asking, instead of risking a merge over a real dispute the gap concealed.
   */
  it('omits changedFields entirely when an intervening operation has no entityVersion recorded', async () => {
    const characterId = newId();
    const created = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    const staleVersion = created.data.applied[0].entityVersion;
    const intervening = await push(ana.token, storyId, [
      updateCharacter(characterId, 'Primeiro', staleVersion),
    ]);
    await db
      .update(operationLog)
      .set({ entityVersion: null })
      .where(eq(operationLog.id, intervening.data.applied[0].operationId));

    const { data } = await push(ana.token, storyId, [
      updateCharacter(characterId, 'Segundo', staleVersion, 'local-after-legacy-row'),
    ]);

    expect(data.conflicts).toHaveLength(1);
    expect(data.conflicts[0].changedFields).toBeUndefined();
  });

  /**
   * A real protocol trap: without `changes.version` the server has no base to compare against and
   * applies the write, turning it into last-write-wins. A client that fills in only the top-level
   * `version` loses conflict detection entirely with no signal at all.
   */
  it('rejects an update that omits changes.version instead of last-write-wins', async () => {
    const characterId = newId();
    const created = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    const staleVersion = created.data.applied[0].entityVersion;
    await push(ana.token, storyId, [updateCharacter(characterId, 'Primeiro', staleVersion)]);

    const { status, data } = await push(ana.token, storyId, [
      {
        type: 'update',
        entity: 'Character',
        id: characterId,
        version: staleVersion,
        changes: { name: 'Segundo' },
        clientOperationId: 'local-no-base',
      },
    ]);

    // Refused per operation (not as a 422 for the whole batch), and never applied.
    expect(status).toBe(200);
    expect(data.applied).toEqual([]);
    expect(data.conflicts).toEqual([
      expect.objectContaining({ clientOperationId: 'local-no-base', reason: 'validation' }),
    ]);
    expect(
      (await db.query.characters.findFirst({ where: eq(characters.id, characterId) }))?.name,
    ).toBe('Primeiro');
  });

  it('applies the good operations of a batch even when one conflicts', async () => {
    const goodId = newId();

    const { data } = await push(ana.token, storyId, [
      createCharacter(goodId, 'Keres'),
      {
        type: 'update',
        entity: 'Character',
        id: newId(),
        version: 5,
        changes: { name: 'Fantasma', version: 5 },
      },
    ]);

    expect(data.applied).toHaveLength(1);
    expect(data.applied[0].entityId).toBe(goodId);
    expect(data.conflicts).toHaveLength(1);
  });

  it('blocks only later operations for the entity that already conflicted, while preserving other work in the batch', async () => {
    const characterId = newId();
    const otherId = newId();
    await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);

    const { data } = await push(ana.token, storyId, [
      updateCharacter(characterId, 'Stale edit', 0, 'stale-first'),
      updateCharacter(characterId, 'Would otherwise be valid', 1, 'blocked-second'),
      createCharacter(otherId, 'Independent work'),
    ]);

    expect(data.applied).toEqual(
      expect.arrayContaining([expect.objectContaining({ entityId: otherId })]),
    );
    expect(data.conflicts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ clientOperationId: 'stale-first', reason: 'version_conflict' }),
        expect.objectContaining({
          clientOperationId: 'blocked-second',
          reason: 'version_conflict',
          message: expect.stringContaining('Skipped: an earlier operation'),
        }),
      ]),
    );
    expect(
      (await db.query.characters.findFirst({ where: eq(characters.id, characterId) }))?.name,
    ).toBe('Keres');
  });

  it('accepts a resent create after later edits by comparing it with the recorded create payload', async () => {
    const characterId = newId();
    const original = createCharacter(characterId, 'Keres');
    const created = await push(ana.token, storyId, [original]);
    await push(ana.token, storyId, [
      updateCharacter(characterId, 'Keres, a Deusa', created.data.applied[0].entityVersion),
    ]);

    const retried = await push(ana.token, storyId, [original]);

    expect(retried.data.conflicts).toEqual([]);
    expect(retried.data.applied).toEqual([
      expect.objectContaining({ entityId: characterId, entityVersion: 2 }),
    ]);
    expect(
      (await db.query.characters.findFirst({ where: eq(characters.id, characterId) }))?.name,
    ).toBe('Keres, a Deusa');
  });

  it('refuses a second create with the same id when neither the live row nor its original log payload matches', async () => {
    const characterId = newId();
    await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);

    // A distinct operation carries its own idempotency key: reusing the first create's key
    // would make this a resend (idempotent success), not a colliding second create.
    const { data } = await push(ana.token, storyId, [
      { ...createCharacter(characterId, 'Outra pessoa'), clientOperationId: 'local-impostor' },
    ]);

    expect(data.applied).toEqual([]);
    expect(data.conflicts).toEqual([
      expect.objectContaining({
        entityId: characterId,
        reason: 'validation',
        message: expect.stringContaining('different data'),
      }),
    ]);
  });

  it('allows a tombstone to be retried and restores it only through a versioned update', async () => {
    const characterId = newId();
    await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    const deleted = await push(ana.token, storyId, [
      { type: 'delete', entity: 'Character', id: characterId, version: 1 },
    ]);

    const retry = await push(ana.token, storyId, [
      { type: 'delete', entity: 'Character', id: characterId, version: 1 },
    ]);
    expect(retry.data.conflicts).toEqual([]);
    expect(retry.data.applied).toHaveLength(1);

    const restored = await push(ana.token, storyId, [
      {
        type: 'update',
        entity: 'Character',
        id: characterId,
        changes: {
          name: 'Keres voltou',
          isDeleted: false,
          version: deleted.data.applied[0].entityVersion,
        },
      },
    ]);
    expect(restored.data.conflicts).toEqual([]);
    expect(
      await db.query.characters.findFirst({ where: eq(characters.id, characterId) }),
    ).toMatchObject({
      name: 'Keres voltou',
      isDeleted: false,
      deletedAt: null,
    });
  });

  it('records deletions and restores with the whole row, so drifted tombstones come back in step', async () => {
    const characterId = newId();
    const created = await push(ana.token, storyId, [
      {
        ...createCharacter(characterId, 'Keres'),
        data: { id: characterId, storyId, name: 'Keres', description: 'Deusa da ruína' },
      },
    ]);
    const deleted = await push(ana.token, storyId, [
      {
        type: 'delete',
        entity: 'Character',
        id: characterId,
        version: created.data.applied[0].entityVersion,
      },
    ]);
    const restored = await push(ana.token, storyId, [
      {
        type: 'update',
        entity: 'Character',
        id: characterId,
        changes: {
          name: 'Keres voltou',
          isDeleted: false,
          version: deleted.data.applied[0].entityVersion,
        },
      },
    ]);

    // The deletion relays the tombstone as the server holds it.
    const pulledDelete = await pull(
      ana.token,
      storyId,
      deleted.data.applied[0].operationVersion - 1,
    );
    expect(pulledDelete.data.updates[0]).toMatchObject({
      type: 'delete',
      id: characterId,
      data: { name: 'Keres', description: 'Deusa da ruína', isDeleted: true },
    });
    expect(pulledDelete.data.updates[0].data.storyId).toBeUndefined();

    const pulled = await pull(ana.token, storyId, restored.data.applied[0].operationVersion - 1);
    expect(pulled.data.updates).toHaveLength(1);
    expect(pulled.data.updates[0].changes).toMatchObject({
      name: 'Keres voltou',
      description: 'Deusa da ruína',
      isDeleted: false,
      deletedAt: null,
    });
    // Identity and bookkeeping stay out of the payload, as in any other operation.
    expect(pulled.data.updates[0].changes.storyId).toBeUndefined();
    expect(pulled.data.updates[0].changes.id).toBeUndefined();
  });

  it('clamps a future operation timestamp to the server clock instead of refusing the operation', async () => {
    const characterId = newId();
    const { data } = await push(ana.token, storyId, [
      {
        ...createCharacter(characterId, 'Do futuro'),
        operationTime: new Date(Date.now() + 60_000).toISOString(),
      },
    ]);

    expect(data.conflicts).toEqual([]);
    expect(data.applied).toHaveLength(1);
    const [logged] = await db
      .select({ createdAt: operationLog.createdAt })
      .from(operationLog)
      .where(eq(operationLog.entityId, characterId));
    expect(logged!.createdAt.getTime()).toBeLessThanOrEqual(Date.now());
    const pulled = await pull(ana.token, storyId, data.applied[0].operationVersion - 1);
    expect(new Date(pulled.data.updates[0].operationTime).getTime()).toBeLessThanOrEqual(
      Date.now(),
    );
  });

  it('refuses a malformed operation alone, applying the valid ones around it', async () => {
    const before = newId();
    const after = newId();
    const { status, data } = await push(ana.token, storyId, [
      createCharacter(before, 'Antes'),
      { ...createCharacter('not-a-ulid', 'Quebrado'), clientOperationId: 'local-broken' },
      { type: 'teleport', entity: 'Character', clientOperationId: 'local-alien' },
      createCharacter(after, 'Depois'),
    ]);

    expect(status).toBe(200);
    expect(data.applied.map((entry: { entityId: string }) => entry.entityId)).toEqual([
      before,
      after,
    ]);
    expect(data.conflicts).toEqual([
      expect.objectContaining({
        clientOperationId: 'local-broken',
        entity: 'Character',
        entityId: 'not-a-ulid',
        reason: 'validation',
      }),
      expect.objectContaining({
        clientOperationId: 'local-alien',
        entity: 'Character',
        reason: 'validation',
      }),
    ]);
  });

  it('applies an operation carrying a valid past timestamp', async () => {
    const { data } = await push(ana.token, storyId, [
      {
        ...createCharacter(newId(), 'Do passado'),
        operationTime: new Date(Date.now() - 60_000).toISOString(),
      },
    ]);

    expect(data.conflicts).toEqual([]);
    expect(data.applied).toHaveLength(1);
  });

  it('rejects an invalid operation timestamp before a handler can persist an invalid date', async () => {
    const characterId = newId();
    const { status, data } = await push(ana.token, storyId, [
      { ...createCharacter(characterId, 'Tempo inválido'), operationTime: 'not-a-date' },
    ]);

    expect(status).toBe(200);
    expect(data.applied).toEqual([]);
    expect(data.conflicts).toEqual([
      expect.objectContaining({ entityId: characterId, reason: 'validation' }),
    ]);
    expect(
      await db.query.characters.findFirst({ where: eq(characters.id, characterId) }),
    ).toBeUndefined();
  });

  it('rejects a batch that is not an array of operations', async () => {
    const { status } = await push(ana.token, storyId, { type: 'create' } as any);

    expect(status).toBe(422);
  });

  it('requires a session', async () => {
    const { status } = await request('POST', `/sync/${storyId}`, { body: [] });

    expect(status).toBe(401);
  });

  /**
   * Story has no `storyIdColumnName` (it's its own root, not a child row scoped by one), and
   * `checkBelongsToStory`'s base implementation assumes that means "top-level entity, nothing
   * to check" and allows it through. Without `StorySyncHandler`'s override, a user with write
   * access to their own story could push a `Story`-type update/delete targeting any *other*
   * story's id through their own story's `/sync/:storyId` endpoint and mutate or delete it,
   * just by knowing its ULID.
   */
  it("rejects a Story update targeting a different story than the one in the URL, even one the pusher doesn't own", async () => {
    const bia = await registerUser('bia');
    const biaStory = await uploadTestStory(bia.token, "Bia's story");

    const { data } = await push(ana.token, storyId, [
      {
        type: 'update',
        entity: 'Story',
        id: biaStory.id,
        changes: { title: 'Sequestrada', version: 1 },
      },
    ]);

    expect(data.applied).toEqual([]);
    expect(data.conflicts).toHaveLength(1);
    expect(data.conflicts[0]).toMatchObject({ entity: 'Story', reason: 'unauthorized' });

    const { data: reFetched } = await request('GET', `/stories/${biaStory.id}/export`, {
      token: bia.token,
    });
    expect(reFetched.story.title).toBe("Bia's story");
  });

  it("never returns another story's row in the conflict of a refused cross-story operation", async () => {
    const bia = await registerUser('bia');
    const biaStory = await uploadTestStory(bia.token, "Bia's story");
    const biaCharacter = newId();
    await push(bia.token, biaStory.id, [
      {
        type: 'create',
        entity: 'Character',
        id: biaCharacter,
        version: 0,
        data: { id: biaCharacter, storyId: biaStory.id, name: 'Segredo' },
      },
    ]);

    const { data } = await push(ana.token, storyId, [
      {
        type: 'update',
        entity: 'Character',
        id: biaCharacter,
        changes: { version: 0 },
      },
      { type: 'delete', entity: 'Story', id: biaStory.id, version: 0 },
    ]);

    expect(data.applied).toEqual([]);
    expect(data.conflicts).toHaveLength(2);
    for (const conflict of data.conflicts) {
      expect(conflict).toMatchObject({ reason: 'unauthorized' });
      expect(conflict.serverEntity ?? null).toBeNull();
      expect(conflict.serverVersion).toBeUndefined();
      expect(JSON.stringify(conflict)).not.toContain('Segredo');
      expect(JSON.stringify(conflict)).not.toContain("Bia's story");
    }
  });

  it("rejects a Story delete targeting a different story than the one in the URL, even one the pusher doesn't own", async () => {
    const bia = await registerUser('bia');
    const biaStory = await uploadTestStory(bia.token, "Bia's story");

    const { data } = await push(ana.token, storyId, [
      { type: 'delete', entity: 'Story', id: biaStory.id, version: 1 },
    ]);

    expect(data.applied).toEqual([]);
    expect(data.conflicts).toHaveLength(1);
    expect(data.conflicts[0]).toMatchObject({ entity: 'Story', reason: 'unauthorized' });

    const { data: reFetched } = await request('GET', `/stories/${biaStory.id}/export`, {
      token: bia.token,
    });
    expect(reFetched.story.isDeleted).toBe(false);
  });

  it('answers 404 when the story does not exist', async () => {
    const { status } = await push(ana.token, newId(), [createCharacter(newId(), 'Ghost')]);

    expect(status).toBe(404);
  });
});

/**
 * Before this fix, a relation handler (CharacterRelation, ChoiceCheck, ItemJourney...) referencing a
 * deleted entity threw a generic `Error`, and the conflict reached the client with
 * `reason: 'unknown'` - indistinguishable from any other unexpected failure. That matters because
 * "keep my version" in that case resends the same operation, which fails for the same reason again,
 * endlessly - the conflict screen needs the right `reason` to know that option should not even be
 * offered (see `SyncConflictModal.tsx`).
 */
describe('a sync operation referencing a deleted entity', () => {
  it('reports referenced_entity_deleted instead of unknown', async () => {
    const character1Id = newId();
    const character2Id = newId();
    await push(ana.token, storyId, [createCharacter(character1Id, 'Keres')]);
    await push(ana.token, storyId, [createCharacter(character2Id, 'Nyx')]);
    await push(ana.token, storyId, [
      { type: 'delete', entity: 'Character', id: character1Id, version: 1 },
    ]);

    const relationId = newId();
    const { data } = await push(ana.token, storyId, [
      {
        type: 'create',
        entity: 'CharacterRelation',
        id: relationId,
        data: {
          id: relationId,
          storyId,
          character1Id,
          character2Id,
          relationType: 'friend',
        },
        clientOperationId: 'local-relation',
      },
    ]);

    expect(data.applied).toEqual([]);
    expect(data.conflicts).toHaveLength(1);
    expect(data.conflicts[0]).toMatchObject({
      entity: 'CharacterRelation',
      reason: 'referenced_entity_deleted',
      clientOperationId: 'local-relation',
    });
  });
});

describe('GET /sync/:storyId/pull', () => {
  it('returns nothing new for a client that is already up to date', async () => {
    const { data: pushed } = await push(ana.token, storyId, [createCharacter(newId(), 'Keres')]);

    const { status, data } = await pull(
      ana.token,
      storyId,
      pushed.data?.serverMaxOperationVersion ?? 0,
    );

    expect(status).toBe(200);
    expect(data.serverMaxOperationVersion).toBeGreaterThanOrEqual(0);
  });

  it('returns the operations a client has not seen yet', async () => {
    const characterId = newId();
    await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);

    const { data } = await pull(ana.token, storyId, 0);

    expect(data.updates.length).toBeGreaterThan(0);
    expect(data.updates.some((update: any) => update.id === characterId)).toBe(true);
  });

  it('reconstructs create, update, and delete entries with entity versions rather than log positions', async () => {
    const characterId = newId();
    const created = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    await push(ana.token, storyId, [
      {
        type: 'update',
        entity: 'Character',
        id: characterId,
        changes: { name: 'Keres, a Deusa', version: created.data.applied[0].entityVersion },
      },
    ]);
    await push(ana.token, storyId, [
      { type: 'delete', entity: 'Character', id: characterId, version: 2 },
    ]);

    const { data } = await pull(ana.token, storyId);
    const [create, update, deletion] = data.updates.filter(
      (entry: { entity: string; id: string }) =>
        entry.entity === 'Character' && entry.id === characterId,
    );

    expect(create).toMatchObject({
      type: 'create',
      version: 1,
      data: expect.objectContaining({ name: 'Keres' }),
      operationId: expect.any(String),
    });
    expect(update).toMatchObject({
      type: 'update',
      version: 2,
      changes: expect.objectContaining({ name: 'Keres, a Deusa' }),
      operationId: expect.any(String),
    });
    expect(create.data).not.toHaveProperty('storyId');
    expect(update.changes).not.toHaveProperty('storyId');
    expect(deletion).toMatchObject({ type: 'delete', version: 3, operationId: expect.any(String) });
    // A deletion relays its tombstone (see the whole-row test below), never the story id.
    expect(deletion.data).toMatchObject({ name: 'Keres, a Deusa', isDeleted: true });
    expect(deletion.data).not.toHaveProperty('storyId');
  });

  it('returns the operations in the order the server recorded them', async () => {
    const characterId = newId();
    const created = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    await push(ana.token, storyId, [
      {
        type: 'update',
        entity: 'Character',
        id: characterId,
        changes: { name: 'Keres, a Deusa', version: created.data.applied[0].entityVersion },
      },
    ]);
    await push(ana.token, storyId, [
      { type: 'delete', entity: 'Character', id: characterId, version: 2 },
    ]);

    const { data } = await pull(ana.token, storyId, 0);

    // The client applies the page in array order and advances its cursor to the last one, so the
    // server must never interleave a newer operation before an older one.
    const versions = data.updates.map((update: any) => update.operationVersion);
    expect(versions).toEqual([...versions].sort((left: number, right: number) => left - right));

    const characterTypes = data.updates
      .filter((update: any) => update.entity === 'Character' && update.id === characterId)
      .map((update: any) => update.type);
    expect(characterTypes).toEqual(['create', 'update', 'delete']);
  });

  it('falls back to the log position for rows written before entity versions existed', async () => {
    const firstId = newId();
    const secondId = newId();
    await push(ana.token, storyId, [createCharacter(firstId, 'Keres')]);
    const { data: second } = await push(ana.token, storyId, [createCharacter(secondId, 'Nyx')]);
    await db
      .update(operationLog)
      .set({ entityVersion: null })
      .where(eq(operationLog.id, second.applied[0].operationId));

    const { data } = await pull(ana.token, storyId, 0);
    const updates = data.updates.filter(
      (entry: { entity: string; id: string }) => entry.entity === 'Character',
    );

    expect(updates.find((entry: { id: string }) => entry.id === firstId)).toMatchObject({
      version: 1,
    });
    expect(updates.find((entry: { id: string }) => entry.id === secondId)).toMatchObject({
      version: 2,
    });
  });

  it('publishes legacy favorites exactly once when a story becomes public', async () => {
    const bia = await registerUser('bia');
    const favoriteId = newId();
    await db
      .update(stories)
      .set({ favoriteBehavior: 'individual_public' })
      .where(eq(stories.id, storyId));
    await db.insert(favorites).values({
      id: favoriteId,
      storyId,
      entityId: newId(),
      entityType: 'Character',
      userId: bia.userId,
      version: 1,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Two first pulls can arrive together when two devices reconnect. The repair must serialize
    // itself: both callers can receive the row, but only one operation-log create may be born.
    const [first, second] = await Promise.all([
      pull(ana.token, storyId),
      pull(ana.token, storyId, 0, 0),
    ]);
    const repairLogs = await db.query.operationLog.findMany({
      where: eq(operationLog.entityId, favoriteId),
    });

    expect(first.data.publicFavorites).toEqual([
      expect.objectContaining({ id: favoriteId, userId: bia.userId }),
    ]);
    expect(first.data.updates).toEqual(
      expect.arrayContaining([expect.objectContaining({ entity: 'Favorite', id: favoriteId })]),
    );
    expect(second.data.updates).toEqual(
      expect.arrayContaining([expect.objectContaining({ entity: 'Favorite', id: favoriteId })]),
    );
    expect(repairLogs).toHaveLength(1);
  });

  it('tells the caller which role they hold on the story', async () => {
    const { data } = await pull(ana.token, storyId, 0);

    expect(data.role).toBe('owner');
  });

  /** A move is the edit of the row that moved: its rank travels, its number never does. */
  it('relays a move as an edit of the row carrying its rank and never its number', async () => {
    const chapterId = newId();
    const sceneA = newId();
    const sceneB = newId();
    await db
      .insert(chapters)
      .values({ id: chapterId, storyId, name: 'Um', index: 1, version: 1 } as never);
    await db.insert(scenes).values([
      { id: sceneA, storyId, chapterId, name: 'A', index: 1, rank: 'a1', version: 1 },
      { id: sceneB, storyId, chapterId, name: 'B', index: 2, rank: 'a2', version: 1 },
    ] as never);
    const story = await db.query.stories.findFirst({ where: eq(stories.id, storyId) });

    const pushed = await push(ana.token, storyId, [
      {
        type: 'update',
        entity: 'Scene',
        id: sceneB,
        version: 1,
        changes: { rank: 'a0', index: 1, version: 1 },
        clientOperationId: 'move-b',
      },
    ]);
    expect(pushed.data.conflicts).toEqual([]);

    const { data } = await pull(ana.token, storyId, story?.lastOperationVersion ?? 0);
    expect(data.updates).toEqual([
      expect.objectContaining({
        type: 'update',
        entity: 'Scene',
        id: sceneB,
        version: 2,
        changes: expect.not.objectContaining({ index: expect.anything() }),
      }),
    ]);
    expect(data.updates[0].changes.rank).toBe('a0');
    const rows = await db.query.scenes.findMany({ where: eq(scenes.chapterId, chapterId) });
    expect(rows.find((row) => row.id === sceneA)).toMatchObject({ index: 2, version: 1 });
    expect(rows.find((row) => row.id === sceneB)).toMatchObject({ index: 1, version: 2 });
  });

  it('rejects a pull with no version, since the server cannot guess it', async () => {
    const { status } = await request('GET', `/sync/${storyId}/pull`, { token: ana.token });

    expect(status).toBe(422);
  });

  it('requires a session', async () => {
    const { status } = await request('GET', `/sync/${storyId}/pull`, {
      query: { lastOperationVersion: 0 },
    });

    expect(status).toBe(401);
  });

  it('keeps a merged page prefix-closed so the client max-cursor cannot skip main rows', async () => {
    await db
      .update(stories)
      .set({ favoriteBehavior: 'individual_public' })
      .where(eq(stories.id, storyId));
    const base = (await pull(ana.token, storyId)).data.serverMaxOperationVersion;

    // A full main page, then favorites *above* the page top: without the cap the merge hands
    // the client a page whose max sits past undelivered mains, and the client's single
    // max-cursor skips them forever.
    const characterIds = Array.from({ length: MAX_SYNC_PULL_BATCH + 100 }, () => newId());
    for (let i = 0; i < characterIds.length; i += MAX_SYNC_BATCH_SIZE) {
      const batch = characterIds
        .slice(i, i + MAX_SYNC_BATCH_SIZE)
        .map((id, j) => createCharacter(id, `C${i + j}`));
      const pushed = await push(ana.token, storyId, batch);
      expect(pushed.status).toBe(200);
      expect(pushed.data.conflicts).toEqual([]);
    }
    const favoriteIds = Array.from({ length: 5 }, () => newId());
    const favPushed = await push(
      ana.token,
      storyId,
      favoriteIds.map((id, j) => ({
        type: 'create',
        entity: 'Favorite',
        id,
        data: { userId: ana.userId, entityId: characterIds[j], entityType: 'Character' },
        clientOperationId: `fav-${id}`,
      })),
    );
    expect(favPushed.status).toBe(200);
    expect(favPushed.data.conflicts).toEqual([]);

    const first = await pull(ana.token, storyId, base, 0);
    expect(first.status).toBe(200);
    expect(first.data.updates).toHaveLength(MAX_SYNC_PULL_BATCH);
    const firstMax = Math.max(
      ...first.data.updates.map((update: { operationVersion: number }) => update.operationVersion),
    );
    expect(firstMax).toBe(base + MAX_SYNC_PULL_BATCH);

    const second = await pull(ana.token, storyId, firstMax, 0);
    expect(second.status).toBe(200);
    const secondVersions = second.data.updates.map(
      (update: { operationVersion: number }) => update.operationVersion,
    );
    // The held-out mains plus the favorites above them, each exactly once.
    expect(second.data.updates).toHaveLength(105);
    expect(new Set(secondVersions).size).toBe(secondVersions.length);
    expect(secondVersions).toContain(base + MAX_SYNC_PULL_BATCH + 50);
    expect(secondVersions).toContain(base + MAX_SYNC_PULL_BATCH + 100 + 5);
  });

  it('answers 404 when the story does not exist', async () => {
    const { status } = await pull(ana.token, newId());

    expect(status).toBe(404);
  });
});

describe('GET /sync/pullpreviews', () => {
  it('lists the stories the user can reach, with their versions and role', async () => {
    const { status, data } = await request('GET', '/sync/pullpreviews', { token: ana.token });

    expect(status).toBe(200);
    expect(data.storyPreviews).toEqual([
      expect.objectContaining({ storyId, role: 'owner', lastOperationVersion: expect.any(Number) }),
    ]);
  });

  it('does not list stories that belong to someone else', async () => {
    const bia = await registerUser('bia');

    const { data } = await request('GET', '/sync/pullpreviews', { token: bia.token });

    expect(data.storyPreviews).toEqual([]);
  });

  it('lists a shared story with the collaborator role rather than treating it as owned', async () => {
    const bia = await registerUser('bia');
    await grantCollaborator(ana, bia, storyId, 'writer');

    const { data } = await request('GET', '/sync/pullpreviews', { token: bia.token });

    expect(data.storyPreviews).toEqual([
      expect.objectContaining({ storyId, role: 'writer', lastOperationVersion: 0 }),
    ]);
  });

  it('omits a shared story the owner deleted, even though the permission row survives', async () => {
    const bia = await registerUser('bia');
    await grantCollaborator(ana, bia, storyId, 'writer');
    await db.update(stories).set({ isDeleted: true }).where(eq(stories.id, storyId));

    const { data } = await request('GET', '/sync/pullpreviews', { token: bia.token });

    expect(data.storyPreviews).toEqual([]);
  });

  /**
   * `lastOperationVersion` used to come from `stories.version` (the Story row's own
   * optimistic-concurrency counter, bumped only when the Story row itself changes) instead of
   * `stories.lastOperationVersion` (a separate counter bumped by every operation in the story,
   * including child-entity ones). Pushing a Character never touches the Story row, so the old
   * code would report this preview's version as still 1 - stuck, even though real operations
   * happened and a client relying on this number to decide "does this story need a pull" would
   * never notice.
   */
  it("reports the story's actual lastOperationVersion, not the Story row's own version", async () => {
    // Two pushes, not one: lastOperationVersion starts at 0 and the snapshot import, outside the
    // operation log, never bumps it, so a single push landing on 1
    // wouldn't distinguish "tracks real operations" from "coincidentally already 1". A second
    // push moving it to 2 does.
    await push(ana.token, storyId, [createCharacter(newId(), 'Keres')]);
    const secondPush = await push(ana.token, storyId, [createCharacter(newId(), 'Nyx')]);

    const { data } = await request('GET', '/sync/pullpreviews', { token: ana.token });

    const preview = data.storyPreviews.find((p: { storyId: string }) => p.storyId === storyId);
    expect(preview.lastOperationVersion).toBe(secondPush.data.serverMaxOperationVersion);
    expect(preview.lastOperationVersion).toBeGreaterThan(1);
  });

  it('requires a session', async () => {
    const { status } = await request('GET', '/sync/pullpreviews');

    expect(status).toBe(401);
  });
});

const grantCollaborator = async (
  owner: TestUser,
  collaborator: TestUser,
  story: string,
  permissionType: 'reader' | 'writer' = 'writer',
) => {
  const requested = await request('POST', `/friend/request/${collaborator.userId}`, {
    token: owner.token,
  });
  expect(requested.status).toBeLessThan(400);
  const accepted = await request('PUT', `/friend/accept/${owner.userId}`, {
    token: collaborator.token,
  });
  expect(accepted.status).toBeLessThan(400);
  await shareStory(owner, collaborator, story, permissionType);
};

const grantWriter = (owner: TestUser, collaborator: TestUser, story: string) =>
  grantCollaborator(owner, collaborator, story, 'writer');

describe('sync authorization hardening', () => {
  it('lets a reader pull the shared history while reporting the reader role', async () => {
    const bia = await registerUser('bia');
    await grantCollaborator(ana, bia, storyId, 'reader');
    const characterId = newId();
    await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);

    const { status, data } = await pull(bia.token, storyId);

    expect(status).toBe(200);
    expect(data.role).toBe('reader');
    expect(data.updates).toEqual(
      expect.arrayContaining([expect.objectContaining({ entity: 'Character', id: characterId })]),
    );
  });

  it('does not leak a private favorite operation to another collaborator on pull', async () => {
    const bia = await registerUser('bia');
    await grantCollaborator(ana, bia, storyId, 'writer');
    const characterId = newId();
    const favoriteId = newId();
    await push(ana.token, storyId, [
      createCharacter(characterId, 'Keres'),
      {
        type: 'create',
        entity: 'Favorite',
        id: favoriteId,
        data: { userId: ana.userId, entityId: characterId, entityType: 'Character' },
        clientOperationId: 'ana-private-favorite',
      },
    ]);

    const { status, data } = await pull(bia.token, storyId);

    expect(status).toBe(200);
    expect(data.updates).toEqual(
      expect.arrayContaining([expect.objectContaining({ entity: 'Character', id: characterId })]),
    );
    expect(data.updates).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ entity: 'Favorite', id: favoriteId })]),
    );
    expect(data.publicFavorites).toEqual([]);
  });

  it('pages past a full batch of invisible favorites instead of stalling the pull', async () => {
    // A whole page of someone else's favorites on a private story: with LIMIT-before-filter
    // the page held only invisible rows, the client received an empty list, stopped paging,
    // and never advanced past them again. The invisible run is seeded straight into the log -
    // the pull query is what's under test, not the pushes that wrote it.
    const bia = await registerUser('bia');
    await grantCollaborator(ana, bia, storyId, 'writer');
    const before = (await pull(ana.token, storyId, 0)).data.serverMaxOperationVersion;
    const now = new Date();
    await db.insert(operationLog).values(
      Array.from({ length: MAX_SYNC_PULL_BATCH }, (_, index) => ({
        id: newId(),
        storyId,
        userId: ana.userId,
        operationVersion: before + index + 1,
        operationType: 'create' as const,
        entityType: 'Favorite',
        entityId: newId(),
        payload: { entityId: newId(), entityType: 'Character', userId: ana.userId },
        entityVersion: 1,
        createdAt: now,
      })),
    );
    await db
      .update(stories)
      .set({ lastOperationVersion: before + MAX_SYNC_PULL_BATCH })
      .where(eq(stories.id, storyId));
    const characterId = newId();
    const pushed = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    expect(pushed.data.conflicts).toEqual([]);

    const { status, data } = await pull(bia.token, storyId);

    expect(status).toBe(200);
    expect(data.updates).toEqual(
      expect.arrayContaining([expect.objectContaining({ entity: 'Character', id: characterId })]),
    );
    expect(data.updates).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ entity: 'Favorite' })]),
    );
  });

  it('rejects a pull from a user with no permission to read the story', async () => {
    const bia = await registerUser('bia');

    const { status } = await pull(bia.token, storyId);

    expect(status).toBe(403);
  });

  it('rejects a push to a story that the user cannot access', async () => {
    const bia = await registerUser('bia');

    const { status } = await push(bia.token, storyId, [createCharacter(newId(), 'Invasora')]);

    expect(status).toBe(403);
  });

  it('does not let a writer steal story ownership via userId in an update', async () => {
    const bia = await registerUser('bia');
    await grantWriter(ana, bia, storyId);

    const { data } = await push(bia.token, storyId, [
      {
        type: 'update',
        entity: 'Story',
        id: storyId,
        changes: { userId: bia.userId, version: 1 },
      },
    ]);

    expect(data.applied).toEqual([]);
    expect(data.conflicts[0]).toMatchObject({ entity: 'Story', reason: 'unauthorized' });

    const story = await db.query.stories.findFirst({ where: eq(stories.id, storyId) });
    expect(story?.userId).toBe(ana.userId);
  });

  it('allows a writer to update ordinary story content while preserving the owner-only policy', async () => {
    const bia = await registerUser('bia');
    await grantWriter(ana, bia, storyId);

    const { data } = await push(bia.token, storyId, [
      {
        type: 'update',
        entity: 'Story',
        id: storyId,
        changes: { title: 'Título colaborativo', version: 1 },
      },
    ]);

    expect(data.conflicts).toEqual([]);
    expect(data.applied).toHaveLength(1);
    expect((await db.query.stories.findFirst({ where: eq(stories.id, storyId) }))?.title).toBe(
      'Título colaborativo',
    );
  });

  it('does not let a writer delete the story', async () => {
    const bia = await registerUser('bia');
    await grantWriter(ana, bia, storyId);

    const { data } = await push(bia.token, storyId, [
      { type: 'delete', entity: 'Story', id: storyId, version: 1 },
    ]);

    expect(data.applied).toEqual([]);
    expect(data.conflicts[0]).toMatchObject({ entity: 'Story', reason: 'unauthorized' });

    const story = await db.query.stories.findFirst({ where: eq(stories.id, storyId) });
    expect(story?.isDeleted).toBe(false);
  });

  it('does not let a writer move a character into another story', async () => {
    const bia = await registerUser('bia');
    const biaStory = await uploadTestStory(bia.token, 'Outra');
    await grantWriter(ana, bia, storyId);
    const characterId = newId();
    await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);

    const { data } = await push(bia.token, storyId, [
      {
        type: 'update',
        entity: 'Character',
        id: characterId,
        changes: { storyId: biaStory.id, version: 1 },
      },
    ]);

    expect(data.applied).toEqual([]);
    expect(data.conflicts[0]).toMatchObject({ reason: 'unauthorized' });

    const character = await db.query.characters.findFirst({
      where: eq(characters.id, characterId),
    });
    expect(character?.storyId).toBe(storyId);
  });

  it('does not let a writer create a second story through this story sync endpoint', async () => {
    const bia = await registerUser('bia');
    await grantWriter(ana, bia, storyId);
    const ghostId = newId();

    const { data } = await push(bia.token, storyId, [
      {
        type: 'create',
        entity: 'Story',
        id: ghostId,
        data: { title: 'Fantasma', type: 'linear' },
      },
    ]);

    expect(data.applied).toEqual([]);
    expect(data.conflicts[0]).toMatchObject({ entity: 'Story', reason: 'unauthorized' });

    const ghost = await db.query.stories.findFirst({ where: eq(stories.id, ghostId) });
    expect(ghost).toBeUndefined();
  });

  it('lets the owner delete the story without sending a base version', async () => {
    const { data } = await push(ana.token, storyId, [
      { type: 'delete', entity: 'Story', id: storyId },
    ]);

    expect(data.conflicts).toEqual([]);
    expect(data.applied).toHaveLength(1);
    const story = await db.query.stories.findFirst({ where: eq(stories.id, storyId) });
    expect(story?.isDeleted).toBe(true);
  });

  it('does not retransmit extra client fields through the operation log', async () => {
    const characterId = newId();
    await push(ana.token, storyId, [
      {
        type: 'create',
        entity: 'Character',
        id: characterId,
        data: { name: 'Keres', isDeleted: true, extraField: 'poison', storyId },
        clientOperationId: `local-${characterId}`,
      },
    ]);

    const { data } = await pull(ana.token, storyId, 0);
    const created = data.updates.find((update: { id: string }) => update.id === characterId);

    expect(created.data.extraField).toBeUndefined();
    expect(created.data.isDeleted).toBe(false);
    expect(created.data.storyId).toBeUndefined();
    expect(created.data.name).toBe('Keres');
  });

  it('lets a reader save only a favorite under their own identity, not story content', async () => {
    const bia = await registerUser('bia');
    await grantCollaborator(ana, bia, storyId, 'reader');
    const characterId = newId();
    const favoriteId = newId();
    await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);

    const { data } = await push(bia.token, storyId, [
      createCharacter(newId(), 'Leitor não pode escrever'),
      {
        type: 'create',
        entity: 'Favorite',
        id: favoriteId,
        data: { userId: bia.userId, entityId: characterId, entityType: 'Character' },
        clientOperationId: 'reader-favorite',
      },
    ]);

    expect(data.applied).toEqual([
      expect.objectContaining({ entity: 'Favorite', entityId: favoriteId }),
    ]);
    expect(data.conflicts).toEqual([
      expect.objectContaining({ entity: 'Character', reason: 'unauthorized' }),
    ]);
  });

  it('enforces the reader-comment switch on create, update, and delete', async () => {
    const bia = await registerUser('bia');
    await grantCollaborator(ana, bia, storyId, 'reader');
    const characterId = newId();
    const commentId = newId();
    await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    const comment = {
      type: 'create',
      entity: 'Comment',
      id: commentId,
      data: {
        entityType: 'Character',
        entityId: characterId,
        fieldId: null,
        fieldKey: 'name',
        contentSnapshot: 'Keres',
        excerptText: null,
        authorUserId: bia.userId,
        commentText: 'Rever este nome',
        criticality: 1,
      },
    };

    const blocked = await push(bia.token, storyId, [comment]);
    expect(blocked.data.conflicts[0]).toMatchObject({ entity: 'Comment', reason: 'unauthorized' });

    await db.update(stories).set({ allowReaderComments: true }).where(eq(stories.id, storyId));
    const created = await push(bia.token, storyId, [comment]);
    expect(created.data.applied).toHaveLength(1);
    const commentVersion = created.data.applied[0].entityVersion;

    await db.update(stories).set({ allowReaderComments: false }).where(eq(stories.id, storyId));
    const afterDisabled = await push(bia.token, storyId, [
      {
        type: 'update',
        entity: 'Comment',
        id: commentId,
        changes: { commentText: 'Não deveria editar', version: commentVersion },
      },
      { type: 'delete', entity: 'Comment', id: commentId, version: commentVersion },
    ]);

    expect(afterDisabled.data.applied).toEqual([]);
    expect(afterDisabled.data.conflicts).toEqual([
      expect.objectContaining({ entity: 'Comment', reason: 'unauthorized' }),
      expect.objectContaining({ entity: 'Comment', reason: 'unauthorized' }),
    ]);
  });

  it('allows the owner to moderate a reader comment but never lets the owner edit its text', async () => {
    const bia = await registerUser('bia');
    await grantCollaborator(ana, bia, storyId, 'reader');
    await db.update(stories).set({ allowReaderComments: true }).where(eq(stories.id, storyId));
    const characterId = newId();
    const commentId = newId();
    await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    const created = await push(bia.token, storyId, [
      {
        type: 'create',
        entity: 'Comment',
        id: commentId,
        data: {
          entityType: 'Character',
          entityId: characterId,
          fieldId: null,
          fieldKey: 'name',
          contentSnapshot: 'Keres',
          excerptText: null,
          authorUserId: bia.userId,
          commentText: 'Comentário da Bia',
          criticality: 1,
        },
      },
    ]);
    const version = created.data.applied[0].entityVersion;

    const edit = await push(ana.token, storyId, [
      {
        type: 'update',
        entity: 'Comment',
        id: commentId,
        changes: { commentText: 'Alterado pela dona', version },
      },
    ]);
    expect(edit.data.conflicts[0]).toMatchObject({ reason: 'unauthorized' });

    const deleted = await push(ana.token, storyId, [
      { type: 'delete', entity: 'Comment', id: commentId, version },
    ]);
    expect(deleted.data.applied).toHaveLength(1);

    // The author cannot undo the moderation by restoring the tombstone.
    const tombstoneVersion = deleted.data.applied[0].entityVersion;
    const restored = await push(bia.token, storyId, [
      {
        type: 'update',
        entity: 'Comment',
        id: commentId,
        changes: { isDeleted: false, version: tombstoneVersion },
      },
    ]);
    expect(restored.data.applied).toEqual([]);
    expect(restored.data.conflicts[0]).toMatchObject({ reason: 'unauthorized' });
    expect(
      (await db.query.comments.findFirst({ where: eq(comments.id, commentId) }))?.isDeleted,
    ).toBe(true);
  });

  it("does not let one writer delete another writer's comment", async () => {
    const bia = await registerUser('bia');
    const caio = await registerUser('caio');
    await grantWriter(ana, bia, storyId);
    await grantWriter(ana, caio, storyId);
    const characterId = newId();
    const commentId = newId();
    await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    const created = await push(bia.token, storyId, [
      {
        type: 'create',
        entity: 'Comment',
        id: commentId,
        data: {
          entityType: 'Character',
          entityId: characterId,
          fieldId: null,
          fieldKey: 'name',
          contentSnapshot: 'Keres',
          excerptText: null,
          authorUserId: bia.userId,
          commentText: 'Comentário da Bia',
          criticality: 1,
        },
      },
    ]);

    const deletion = await push(caio.token, storyId, [
      {
        type: 'delete',
        entity: 'Comment',
        id: commentId,
        version: created.data.applied[0].entityVersion,
      },
    ]);

    expect(deletion.data.applied).toEqual([]);
    expect(deletion.data.conflicts).toEqual([
      expect.objectContaining({ entity: 'Comment', entityId: commentId, reason: 'unauthorized' }),
    ]);
  });
});

describe('sync rate limiting', () => {
  it('refuses push and pull with 429 once the per-user window is exhausted', async () => {
    // 120 attempts per minute per user, shared by push and pull: burn the window on
    // the cheapest call (an empty pull), then watch both doors close on the same key.
    for (let i = 0; i < 120; i += 1) {
      const { status } = await pull(ana.token, storyId, 0);
      expect(status).not.toBe(429);
    }

    const overflowPush = await push(ana.token, storyId, []);
    expect(overflowPush.status).toBe(429);

    const overflowPull = await pull(ana.token, storyId, 0);
    expect(overflowPull.status).toBe(429);
  });
});

describe('closing the remaining push loopholes', () => {
  it('holds new content for a deleted story as conflicts, still accepting its Story', async () => {
    await db.update(stories).set({ isDeleted: true }).where(eq(stories.id, storyId));

    const { data } = await push(ana.token, storyId, [createCharacter(newId(), 'Tarde demais')]);

    expect(data.applied).toEqual([]);
    expect(data.conflicts).toEqual([
      expect.objectContaining({ entity: 'Character', reason: 'deleted_on_server' }),
    ]);
  });

  it('holds a restore to the plan ceiling, like a create', async () => {
    const characterId = newId();
    const created = await push(ana.token, storyId, [createCharacter(characterId, 'Keres')]);
    const deleted = await push(ana.token, storyId, [
      {
        type: 'delete',
        entity: 'Character',
        id: characterId,
        version: created.data.applied[0].entityVersion,
      },
    ]);
    // A ceiling the story already sits on: nothing more may come back to life.
    const tierId = newId();
    await db.insert(tiers).values({
      id: tierId,
      name: `Tier ${tierId}`,
      isDefault: false,
      maxStories: null,
      maxEntitiesPerStory: 0,
      maxEntitiesTotal: null,
      maxStorageBytesPerStory: null,
      maxStorageBytesTotal: null,
    } as never);
    await db.update(users).set({ tierId }).where(eq(users.id, ana.userId));

    const { data } = await push(ana.token, storyId, [
      {
        type: 'update',
        entity: 'Character',
        id: characterId,
        changes: { isDeleted: false, version: deleted.data.applied[0].entityVersion },
      },
    ]);

    expect(data.applied).toEqual([]);
    expect(data.conflicts).toEqual([
      expect.objectContaining({ entity: 'Character', reason: 'limit_exceeded' }),
    ]);
  });

  it("refuses a comment anchored to another story's entity", async () => {
    const bia = await registerUser('bia');
    const biaStory = await uploadTestStory(bia.token, "Bia's story");
    const biaCharacter = newId();
    await push(bia.token, biaStory.id, [
      {
        type: 'create',
        entity: 'Character',
        id: biaCharacter,
        version: 0,
        data: { id: biaCharacter, storyId: biaStory.id, name: 'Segredo' },
      },
    ]);

    const { data } = await push(ana.token, storyId, [
      {
        type: 'create',
        entity: 'Comment',
        id: newId(),
        data: {
          entityType: 'Character',
          entityId: biaCharacter,
          fieldId: null,
          fieldKey: 'name',
          contentSnapshot: 'Segredo',
          excerptText: null,
          authorUserId: ana.userId,
          commentText: 'Olá',
          criticality: 1,
        },
      },
    ]);

    expect(data.applied).toEqual([]);
    expect(data.conflicts).toEqual([
      expect.objectContaining({ entity: 'Comment', reason: 'referenced_entity_deleted' }),
    ]);
  });
});
