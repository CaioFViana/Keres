import { beforeEach, describe, expect, it } from 'vitest';
import type { CreateStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { db } from '@/db';
import { stories, users } from '@/db/schema';
import { LocationRelationSyncHandler } from '@/services/entity-sync-handlers/LocationRelationSyncHandler';
import { LocationSyncHandler } from '@/services/entity-sync-handlers/LocationSyncHandler';
import { newId } from '@test/helpers/app';
import { truncateAll } from '@test/helpers/database';

let userId: string;
let storyId: string;
let olympusId: string;
let palaceId: string;
let hallId: string;

const create = (entity: string, id: string, data: Record<string, unknown>) =>
  ({ type: 'create', entity, id, data }) as CreateStoryUpdate;

beforeEach(async () => {
  await truncateAll();
  userId = newId();
  storyId = newId();
  const now = new Date();
  olympusId = newId();
  palaceId = newId();
  hallId = newId();
  await db
    .insert(users)
    .values({ id: userId, username: 'ana', tag: 'ana', password: 'x' } as never);
  await db.insert(stories).values({
    id: storyId,
    userId,
    title: 'A Queda',
    type: 'linear',
    createdAt: now,
    updatedAt: now,
    version: 1,
    isDeleted: false,
  } as never);
  const locations = new LocationSyncHandler();
  for (const [id, name] of [
    [olympusId, 'Olimpo'],
    [palaceId, 'Palácio'],
    [hallId, 'Salão'],
  ] as const) {
    await locations.create(
      create('Location', id, {
        name,
        description: null,
        climate: null,
        culture: null,
        politics: null,
        isFavorite: false,
        extraNotes: null,
      }),
      { userId, storyId },
    );
  }
});

describe('location hierarchy sync handler', () => {
  it('keeps contains relations directed, single-parent, and acyclic', async () => {
    const handler = new LocationRelationSyncHandler();
    const olympusContainsPalace = newId();
    const palaceContainsHall = newId();
    await handler.create(
      create('LocationRelation', olympusContainsPalace, {
        locationAId: olympusId,
        locationBId: palaceId,
        relationType: 'contains',
      }),
      { userId, storyId },
    );
    await handler.create(
      create('LocationRelation', palaceContainsHall, {
        locationAId: palaceId,
        locationBId: hallId,
        relationType: 'contains',
      }),
      { userId, storyId },
    );
    expect(await handler.findByIdOrThrow(palaceContainsHall)).toMatchObject({
      locationAId: palaceId,
      locationBId: hallId,
      relationType: 'contains',
    });

    await expect(
      handler.create(
        create('LocationRelation', newId(), {
          locationAId: hallId,
          locationBId: olympusId,
          relationType: 'contains',
        }),
        { userId, storyId },
      ),
    ).rejects.toThrow(/cycle/i);
    await expect(
      handler.create(
        create('LocationRelation', newId(), {
          locationAId: olympusId,
          locationBId: hallId,
          relationType: 'contains',
        }),
        { userId, storyId },
      ),
    ).rejects.toThrow(/already has a parent/i);
  });

  it('normalizes connected locations during an update', async () => {
    const handler = new LocationRelationSyncHandler();
    const id = newId();
    await handler.create(
      create('LocationRelation', id, {
        locationAId: olympusId,
        locationBId: palaceId,
        relationType: 'contains',
      }),
      { userId, storyId },
    );
    const current = await handler.findByIdOrThrow(id);
    await handler.update(
      {
        type: 'update',
        entity: 'LocationRelation',
        id,
        changes: {
          locationAId: hallId,
          locationBId: olympusId,
          relationType: 'connected_to',
          version: 1,
        },
      } as UpdateStoryUpdate,
      current,
      { userId, storyId },
    );
    const updated = await handler.findByIdOrThrow(id);
    expect(updated).toMatchObject({
      relationType: 'connected_to',
      locationAId: [hallId, olympusId].sort()[0],
      locationBId: [hallId, olympusId].sort()[1],
      version: 2,
    });
  });

  it('keeps a single canonical connected edge', async () => {
    const handler = new LocationRelationSyncHandler();
    const firstId = newId();
    await handler.create(
      create('LocationRelation', firstId, {
        locationAId: palaceId,
        locationBId: olympusId,
        relationType: 'connected_to',
      }),
      { userId, storyId },
    );
    await expect(
      handler.create(
        create('LocationRelation', newId(), {
          locationAId: olympusId,
          locationBId: palaceId,
          relationType: 'connected_to',
        }),
        { userId, storyId },
      ),
    ).rejects.toThrow(/already exists/i);
  });

  it('findLiveTwin names an existing connection or parent edge, not the row itself', async () => {
    const handler = new LocationRelationSyncHandler();
    const connectionId = newId();
    await handler.create(
      create('LocationRelation', connectionId, {
        locationAId: palaceId,
        locationBId: olympusId,
        relationType: 'connected_to',
      }),
      { userId, storyId },
    );
    const parentEdgeId = newId();
    await handler.create(
      create('LocationRelation', parentEdgeId, {
        locationAId: olympusId,
        locationBId: hallId,
        relationType: 'contains',
      }),
      { userId, storyId },
    );

    // A connection is one unordered pair: the same two locations in the other order are its twin.
    await expect(
      handler.findLiveTwin(storyId, {
        id: newId(),
        version: 1,
        locationAId: olympusId,
        locationBId: palaceId,
        relationType: 'connected_to',
      }),
    ).resolves.toMatchObject({ id: connectionId });
    // The row itself is not its own twin: an update re-checking its pair finds no other row.
    await expect(
      handler.findLiveTwin(storyId, {
        id: connectionId,
        version: 2,
        locationAId: olympusId,
        locationBId: palaceId,
        relationType: 'connected_to',
      }),
    ).resolves.toBeUndefined();
    // A containment's twin is the child's existing parent edge, whoever the candidate parent is.
    await expect(
      handler.findLiveTwin(storyId, {
        id: newId(),
        version: 1,
        locationAId: palaceId,
        locationBId: hallId,
        relationType: 'contains',
      }),
    ).resolves.toMatchObject({ id: parentEdgeId });
    // A row naming no pair has no twin.
    await expect(handler.findLiveTwin(storyId, { version: 1 })).resolves.toBeUndefined();
  });

  it('rejects invalid endpoints and prevents an update from assigning a second parent', async () => {
    const handler = new LocationRelationSyncHandler();
    await expect(
      handler.create(
        create('LocationRelation', newId(), {
          locationAId: olympusId,
          locationBId: olympusId,
          relationType: 'contains',
        }),
        { userId, storyId },
      ),
    ).rejects.toThrow(/cannot be identical/i);
    await expect(
      handler.create(
        create('LocationRelation', newId(), {
          locationAId: olympusId,
          locationBId: newId(),
          relationType: 'connected_to',
        }),
        { userId, storyId },
      ),
    ).rejects.toMatchObject({ reason: 'referenced_entity_deleted' });

    const olympusContainsPalace = newId();
    const hallContainsOlympus = newId();
    await handler.create(
      create('LocationRelation', olympusContainsPalace, {
        locationAId: olympusId,
        locationBId: palaceId,
        relationType: 'contains',
      }),
      { userId, storyId },
    );
    await handler.create(
      create('LocationRelation', hallContainsOlympus, {
        locationAId: hallId,
        locationBId: olympusId,
        relationType: 'contains',
      }),
      { userId, storyId },
    );
    const current = await handler.findByIdOrThrow(hallContainsOlympus);
    await expect(
      handler.update(
        {
          type: 'update',
          entity: 'LocationRelation',
          id: hallContainsOlympus,
          changes: { locationBId: palaceId, version: current.version },
        } as UpdateStoryUpdate,
        current,
        { userId, storyId },
      ),
    ).rejects.toThrow(/already has a parent/i);
  });
});
