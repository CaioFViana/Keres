import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { db } from '@/db';
import {
  closeRealtimeEvents,
  createWebSocketTicket,
  openRealtimeEvents,
} from '@/modules/web-socket/webSocket.route';
import type { RealtimeSocket } from '@/services/sync/RealtimeSessionService';
import { storyPermissions, stories, users } from '@/db/schema';
import { storyNsfwService } from '@/services/stories/StoryNsfwService';
import { eq } from 'drizzle-orm';
import { MAX_SYNC_PULL_BATCH, SYNC_PROTOCOL_HEADER } from '@keres/shared';
import { compactStoryUpdateHistory } from '@/services/sync/SyncHistoryCompaction';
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
let bia: TestUser;
let storyId: string;

const grant = (token: string, targetUserId: string, permissionType: string, story = storyId) =>
  request('POST', '/story-permissions/', {
    token,
    body: { storyId: story, targetUserId, permissionType },
  });

const revoke = (token: string, targetUserId: string, story = storyId) =>
  request('DELETE', `/story-permissions/story/${story}/user/${targetUserId}`, { token });

const listFor = (token: string, story = storyId) =>
  request('GET', `/story-permissions/story/${story}`, { token });

const pull = (token: string, story = storyId) =>
  request('GET', `/sync/${story}/pull`, { token, query: { lastOperationVersion: 0 } });

/** Sharing a story is only allowed between friends, so the friendship comes first. */
async function befriend(a: TestUser, b: TestUser) {
  const requested = await request('POST', `/friend/request/${b.userId}`, { token: a.token });
  if (requested.status >= 400) {
    throw new Error(
      `Falha ao pedir amizade (${requested.status}): ${JSON.stringify(requested.data)}`,
    );
  }
  const accepted = await request('PUT', `/friend/accept/${a.userId}`, { token: b.token });
  if (accepted.status >= 400) {
    throw new Error(
      `Falha ao aceitar amizade (${accepted.status}): ${JSON.stringify(accepted.data)}`,
    );
  }
}

beforeEach(async () => {
  await truncateAll();
  ana = await registerUser('ana');
  bia = await registerUser('bia');
  await befriend(ana, bia);
  storyId = (await uploadTestStory(ana.token)).id;
});

describe('POST /story-permissions/', () => {
  it('never gives access to a friend who was not invited', async () => {
    const { status, data } = await grant(ana.token, bia.userId, 'writer');

    expect(status).toBe(409);
    expect(data.message).toMatch(/invite them/);
    expect((await listFor(ana.token)).data).toEqual([]);
  });

  it('lists a collaborator once they accept the invitation', async () => {
    await shareStory(ana, bia, storyId, 'reader');

    const { data } = await listFor(ana.token);
    expect(data.some((permission: any) => permission.userId === bia.userId)).toBe(true);
    // The collaborator list carries the avatar the person picked, for the shared Avatar to draw.
    expect(data.find((permission: any) => permission.userId === bia.userId).user).toMatchObject({
      avatarColor: null,
      avatarIcon: null,
    });
  });

  it('makes the story reachable for the person it was shared with', async () => {
    const before = await request('GET', '/sync/pullpreviews', { token: bia.token });
    expect(before.data.storyPreviews).toEqual([]);

    await shareStory(ana, bia, storyId, 'reader');

    const after = await request('GET', '/sync/pullpreviews', { token: bia.token });
    expect(after.data.storyPreviews).toEqual([
      expect.objectContaining({ storyId, role: 'reader' }),
    ]);
  });

  it('still reports the owner as owner when a stale permission row names them', async () => {
    // The grant endpoint refuses the owner, so this row can only exist from legacy data or a
    // manual insert - but if it does, it must not downgrade the owner's role.
    await db.insert(storyPermissions).values({
      id: newId(),
      storyId,
      userId: ana.userId,
      permissionType: 'reader',
    });

    const { data } = await request('GET', '/sync/pullpreviews', { token: ana.token });

    expect(data.storyPreviews).toEqual([expect.objectContaining({ storyId, role: 'owner' })]);
  });

  it.each(['reader', 'writer'])(
    'reports the granted %s role back to the collaborator',
    async (permissionType) => {
      await shareStory(ana, bia, storyId, permissionType as 'reader' | 'writer');

      const { data } = await pull(bia.token);

      expect(data.role).toBe(permissionType);
    },
  );

  it('updates an existing grant instead of duplicating it', async () => {
    await shareStory(ana, bia, storyId, 'reader');
    const changed = await grant(ana.token, bia.userId, 'writer');
    expect(changed.status).toBe(200);

    const { data } = await listFor(ana.token);

    expect(data.filter((permission: any) => permission.userId === bia.userId)).toHaveLength(1);
    expect((await pull(bia.token)).data.role).toBe('writer');
  });

  it('refuses to let a collaborator share the story onward', async () => {
    await shareStory(ana, bia, storyId, 'writer');
    const carla = await registerUser('carla');
    await befriend(bia, carla);

    const { status } = await grant(bia.token, carla.userId, 'reader');

    expect(status).toBe(403);
  });

  it('refuses to share a story with someone who is not a friend', async () => {
    const estranha = await registerUser('estranha');

    const { status, data } = await grant(ana.token, estranha.userId, 'reader');

    expect(status).toBe(403);
    expect(data.message).toBe('Permission can only be granted to friends.');
  });

  it('refuses to grant the owner a permission on their own story', async () => {
    const { status, data } = await grant(ana.token, ana.userId, 'writer');

    expect(status).toBe(400);
    expect(data.message).toMatch(/already has full permissions/);
  });

  it('refuses a grant on a story the caller does not own', async () => {
    const outra = await uploadTestStory(bia.token, 'Outra');

    const { status } = await grant(ana.token, bia.userId, 'reader', outra.id);

    expect(status).toBeGreaterThanOrEqual(400);
  });

  it('rejects a permission type that does not exist', async () => {
    const { status } = await grant(ana.token, bia.userId, 'dono');

    expect(status).toBe(422);
  });

  it('requires a session', async () => {
    const { status } = await request('POST', '/story-permissions/', {
      body: { storyId, targetUserId: bia.userId, permissionType: 'reader' },
    });

    expect(status).toBe(401);
  });
});

describe('DELETE /story-permissions/story/:storyId/user/:targetUserId', () => {
  it('takes the story away from the collaborator', async () => {
    await shareStory(ana, bia, storyId, 'reader');

    const { status } = await revoke(ana.token, bia.userId);

    expect(status).toBe(200);
    const { data } = await request('GET', '/sync/pullpreviews', { token: bia.token });
    expect(data.storyPreviews).toEqual([]);
    expect((await listFor(ana.token)).data).toEqual([]);
  });

  it('refuses a revoke from someone who does not own the story', async () => {
    await shareStory(ana, bia, storyId, 'writer');

    const { status } = await revoke(bia.token, bia.userId);

    expect(status).toBe(403);
  });

  it('requires a session', async () => {
    const { status } = await request(
      'DELETE',
      `/story-permissions/story/${storyId}/user/${bia.userId}`,
    );

    expect(status).toBe(401);
  });

  /**
   * `StoryPermissionService` used to throw a plain `Error` here (message not prefixed with
   * "Unauthorized", the only prefix the route's error-mapping translates to a status) - it
   * fell through to Elysia's generic 500 fallback instead of the 404 a "not found" case should
   * be. No prior grant exists for bia on this story, so the permission lookup finds nothing.
   */
  it('answers 404, not a generic 500, when revoking a permission that was never granted', async () => {
    const { status, data } = await revoke(ana.token, bia.userId);

    expect(status).toBe(404);
    expect(data.message).toBe('Story permission not found for this user on this story.');
  });
});

describe('DELETE /story-permissions/story/:storyId/me', () => {
  const leave = (token: string, story = storyId) =>
    request('DELETE', `/story-permissions/story/${story}/me`, { token });

  it('lets a collaborator give up their own access: the story leaves their catalog and the owner list', async () => {
    await shareStory(ana, bia, storyId, 'writer');

    const { status } = await leave(bia.token);

    expect(status).toBe(200);
    const { data } = await request('GET', '/sync/pullpreviews', { token: bia.token });
    expect(data.storyPreviews).toEqual([]);
    expect((await listFor(ana.token)).data).toEqual([]);
    expect((await pull(bia.token)).status).toBe(403);
    expect((await request('GET', `/stories/${storyId}/export`, { token: bia.token })).status).toBe(
      404,
    );
  });

  it('keeps the row as a tombstone, so sync can carry the loss of access', async () => {
    await shareStory(ana, bia, storyId, 'reader');

    await leave(bia.token);

    const [row] = await db.select().from(storyPermissions);
    expect(row.isDeleted).toBe(true);
    expect(row.version).toBeGreaterThan(1);
  });

  it('can be undone by the owner inviting again', async () => {
    await shareStory(ana, bia, storyId, 'reader');
    await leave(bia.token);
    await shareStory(ana, bia, storyId, 'writer');

    expect((await request('GET', `/stories/${storyId}/export`, { token: bia.token })).status).toBe(
      200,
    );
    expect((await listFor(ana.token)).data).toHaveLength(1);
  });

  it('refuses the owner: the story is theirs, and ending it is deleting it', async () => {
    const { status, data } = await leave(ana.token);

    expect(status).toBe(400);
    expect(data.message).toMatch(/owner cannot leave/i);
  });

  it('answers 404 to somebody who never collaborated, or already left', async () => {
    expect((await leave(bia.token)).status).toBe(404);

    await shareStory(ana, bia, storyId, 'reader');
    await leave(bia.token);
    expect((await leave(bia.token)).status).toBe(404);
  });

  it('requires a session', async () => {
    const { status } = await request('DELETE', `/story-permissions/story/${storyId}/me`);

    expect(status).toBe(401);
  });
});

describe('GET /story-permissions/story/:storyId', () => {
  it('starts empty for a story that was never shared', async () => {
    const { status, data } = await listFor(ana.token);

    expect(status).toBe(200);
    expect(data).toEqual([]);
  });

  it('refuses to show the collaborator list to a collaborator', async () => {
    await shareStory(ana, bia, storyId, 'writer');

    const { status } = await listFor(bia.token);

    expect(status).toBeGreaterThanOrEqual(400);
  });

  it('refuses to show the list for a story that does not exist', async () => {
    const { status } = await listFor(ana.token, newId());

    expect(status).toBeGreaterThanOrEqual(400);
  });

  it('requires a session', async () => {
    const { status } = await request('GET', `/story-permissions/story/${storyId}`);

    expect(status).toBe(401);
  });
});

describe('what a collaborator can do with the story', () => {
  it('lets a reader export it', async () => {
    await shareStory(ana, bia, storyId, 'reader');

    const { status } = await request('GET', `/stories/${storyId}/export`, { token: bia.token });

    expect(status).toBe(200);
  });

  /**
   * Revocation is a soft delete (the row survives to become a tombstone in sync), so access only really
   * goes away if every permission reader discards the deleted row.
   */
  it('stops a former collaborator from exporting it', async () => {
    await shareStory(ana, bia, storyId, 'reader');
    await revoke(ana.token, bia.userId);

    const { status } = await request('GET', `/stories/${storyId}/export`, { token: bia.token });

    expect(status).toBe(404);
  });

  it('stops a former collaborator from pulling it', async () => {
    await shareStory(ana, bia, storyId, 'writer');
    await revoke(ana.token, bia.userId);

    const { status } = await pull(bia.token);

    expect(status).toBe(403);
  });

  it('stops a former collaborator from pushing to it', async () => {
    await shareStory(ana, bia, storyId, 'writer');
    await revoke(ana.token, bia.userId);
    const characterId = newId();

    const { status, data } = await request('POST', `/sync/${storyId}`, {
      token: bia.token,
      body: [
        {
          type: 'create',
          entity: 'Character',
          id: characterId,
          data: { id: characterId, storyId, name: 'Nyx' },
        },
      ],
    });

    expect(status === 403 || data?.applied?.length === 0).toBe(true);
  });

  it('restores access when the owner shares the story again', async () => {
    await shareStory(ana, bia, storyId, 'reader');
    await revoke(ana.token, bia.userId);
    await shareStory(ana, bia, storyId, 'reader');

    const { status } = await request('GET', `/stories/${storyId}/export`, { token: bia.token });

    expect(status).toBe(200);
  });

  it('lets a writer push a change', async () => {
    await shareStory(ana, bia, storyId, 'writer');
    const characterId = newId();

    const { data } = await request('POST', `/sync/${storyId}`, {
      token: bia.token,
      body: [
        {
          type: 'create',
          entity: 'Character',
          id: characterId,
          data: { id: characterId, storyId, name: 'Nyx' },
        },
      ],
    });

    expect(data.conflicts).toEqual([]);
    expect(data.applied).toHaveLength(1);
  });

  it('refuses a write from a reader', async () => {
    await shareStory(ana, bia, storyId, 'reader');
    const characterId = newId();

    const { status, data } = await request('POST', `/sync/${storyId}`, {
      token: bia.token,
      body: [
        {
          type: 'create',
          entity: 'Character',
          id: characterId,
          data: { id: characterId, storyId, name: 'Nyx' },
        },
      ],
    });

    if (status === 200) {
      expect(data.applied).toEqual([]);
      expect(data.conflicts).toHaveLength(1);
      expect(data.conflicts[0].reason).toBe('unauthorized');
    } else {
      expect(status).toBeGreaterThanOrEqual(400);
    }
  });
});

/**
 * Every change to who collaborates on a story is something the people involved have to see without asking:
 * the collaborator's copy has to go, and the owner's list - on every device - has to change.
 */
describe('realtime notifications of collaboration changes', () => {
  type Socket = RealtimeSocket & { send: Mock; close: Mock };
  const sockets: Socket[] = [];
  const connect = async (user: TestUser): Promise<Socket> => {
    const socket = { send: vi.fn(), close: vi.fn() } as unknown as Socket;
    sockets.push(socket);
    await openRealtimeEvents(
      socket,
      createWebSocketTicket({ userId: user.userId, username: user.username }),
    );
    return socket;
  };
  const events = (socket: Socket) =>
    socket.send.mock.calls.map(
      ([message]) => JSON.parse(String(message)) as { type: string; storyId?: string },
    );
  const heard = (socket: Socket, type: string) =>
    events(socket).filter((event) => event.type === type);

  afterEach(() => {
    while (sockets.length) closeRealtimeEvents(sockets.pop()!);
  });

  it('tells the owner, on every device, when a collaborator leaves - and the collaborator to drop the story', async () => {
    await shareStory(ana, bia, storyId, 'writer');
    const owner = await connect(ana);
    const ownerOtherDevice = await connect(ana);
    const collaborator = await connect(bia);

    await request('DELETE', `/story-permissions/story/${storyId}/me`, { token: bia.token });

    for (const device of [owner, ownerOtherDevice]) {
      expect(heard(device, 'story.collaborators-changed')).toEqual([
        { type: 'story.collaborators-changed', storyId },
      ]);
    }
    expect(heard(collaborator, 'stories.catalog-changed')).toHaveLength(1);
  });

  it("tells the collaborator to drop the story when the owner removes them, and the owner's other devices", async () => {
    await shareStory(ana, bia, storyId, 'reader');
    const owner = await connect(ana);
    const collaborator = await connect(bia);

    await revoke(ana.token, bia.userId);

    expect(heard(collaborator, 'stories.catalog-changed')).toHaveLength(1);
    expect(heard(owner, 'story.collaborators-changed')).toHaveLength(1);
  });

  it('tells both sides when a role changes', async () => {
    await shareStory(ana, bia, storyId, 'reader');
    const owner = await connect(ana);
    const collaborator = await connect(bia);

    await grant(ana.token, bia.userId, 'writer');

    expect(heard(collaborator, 'stories.catalog-changed')).toHaveLength(1);
    expect(heard(owner, 'story.collaborators-changed')).toHaveLength(1);
  });

  it('tells the owner when an invitation is accepted', async () => {
    const owner = await connect(ana);

    await shareStory(ana, bia, storyId, 'reader');

    expect(heard(owner, 'story.collaborators-changed')).toEqual([
      { type: 'story.collaborators-changed', storyId },
    ]);
  });

  it('tells both sides when the end of a friendship takes the access with it', async () => {
    await shareStory(ana, bia, storyId, 'writer');
    const owner = await connect(ana);
    const collaborator = await connect(bia);

    await request('DELETE', `/friend/unfriend/${ana.userId}`, { token: bia.token });

    expect(heard(collaborator, 'stories.catalog-changed').length).toBeGreaterThanOrEqual(1);
    expect(heard(owner, 'story.collaborators-changed')).toEqual([
      { type: 'story.collaborators-changed', storyId },
    ]);
  });

  it('says nothing to anybody when the owner tries to leave, or a stranger does', async () => {
    const owner = await connect(ana);
    const stranger = await connect(bia);

    await request('DELETE', `/story-permissions/story/${storyId}/me`, { token: ana.token });
    await request('DELETE', `/story-permissions/story/${storyId}/me`, { token: bia.token });

    expect(heard(owner, 'story.collaborators-changed')).toEqual([]);
    expect(heard(stranger, 'stories.catalog-changed')).toEqual([]);
  });
});

describe('custom story roles', () => {
  const createRole = (token: string, grants: Record<string, string>, name = 'Editor') =>
    request('POST', '/story-permissions/roles', {
      token,
      body: { storyId, name, grants },
    });

  it('only the owner defines roles, and grants must name syncable entities', async () => {
    const created = await createRole(ana.token, { Character: 'write', Tag: 'none' });
    expect(created.status).toBe(200);
    expect(created.data).toMatchObject({ name: 'Editor', grants: { Character: 'write' } });

    expect((await createRole(bia.token, { Character: 'read' })).status).toBe(403);
    expect((await createRole(ana.token, { Nope: 'write' })).status).toBe(400);

    // Every other role surface is owner-only too, not just creation.
    const roleId = created.data.id;
    expect(
      (await request('GET', `/story-permissions/story/${storyId}/roles`, { token: bia.token }))
        .status,
    ).toBe(403);
    expect(
      (
        await request('PUT', `/story-permissions/story/${storyId}/roles/${roleId}`, {
          token: bia.token,
          body: { grants: { Character: 'write', Tag: 'write' } },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request('DELETE', `/story-permissions/story/${storyId}/roles/${roleId}`, {
          token: bia.token,
        })
      ).status,
    ).toBe(403);
  });

  it('refuses a role defined on another story, on both grant paths', async () => {
    const otherStoryId = (await uploadTestStory(ana.token)).id;
    const foreign = (
      await request('POST', '/story-permissions/roles', {
        token: ana.token,
        body: { storyId: otherStoryId, name: 'Foreign', grants: { Character: 'write' } },
      })
    ).data;

    // Invitation path: the offered role must belong to the invited story.
    const invited = await request('POST', '/friend/story-invitations/', {
      token: ana.token,
      body: {
        storyId,
        targetUserId: bia.userId,
        permissionType: 'reader',
        roleId: foreign.id,
      },
    });
    expect(invited.status).toBe(404);

    // Direct grant path: re-roling an existing collaborator with a foreign role.
    await shareStory(ana, bia, storyId, 'reader');
    const granted = await request('POST', '/story-permissions/', {
      token: ana.token,
      body: { storyId, targetUserId: bia.userId, permissionType: 'reader', roleId: foreign.id },
    });
    expect(granted.status).toBe(404);
  });

  it('enforces the grants on push and pull, and snapshots them for a v7 client', async () => {
    const role = (await createRole(ana.token, { Character: 'write', Tag: 'none' })).data;
    await shareStory(ana, bia, storyId, 'reader', role.id);

    // The granted type writes; the hidden type is refused as permission_revoked (protocol 7).
    const characterId = newId();
    const deniedTagId = newId();
    const pushed = await request('POST', `/sync/${storyId}`, {
      token: bia.token,
      body: [
        {
          type: 'create',
          entity: 'Character',
          id: characterId,
          data: { id: characterId, storyId, name: 'Nyx' },
        },
        {
          type: 'create',
          entity: 'Tag',
          id: deniedTagId,
          data: { id: deniedTagId, storyId, name: 'secret-tag' },
        },
      ],
    });
    expect(pushed.data.applied).toHaveLength(1);
    expect(pushed.data.conflicts).toEqual([
      expect.objectContaining({ entity: 'Tag', reason: 'permission_revoked' }),
    ]);

    // The owner makes a Tag; the collaborator's pull must not carry it.
    const tagId = newId();
    await request('POST', `/sync/${storyId}`, {
      token: ana.token,
      body: [
        {
          type: 'create',
          entity: 'Tag',
          id: tagId,
          data: { id: tagId, storyId, name: 'owner-tag' },
        },
      ],
    });
    const pulled = await pull(bia.token);
    expect(pulled.data.updates.some((update: any) => update.entity === 'Tag')).toBe(false);
    expect(pulled.data.updates.some((update: any) => update.entity === 'Character')).toBe(true);

    // A v7 client asking for capabilities gets the snapshot; the legacy role word degrades.
    const snap = await request('GET', `/sync/${storyId}/pull`, {
      token: bia.token,
      query: { lastOperationVersion: 0, capabilitiesVersion: 1 },
    });
    expect(snap.data.role).toBe('reader');
    expect(snap.data.capabilities).toMatchObject({
      role: `custom:${role.id}`,
      roleName: 'Editor',
      write: { Character: true, Tag: false },
      read: { Tag: 'none' },
    });
  });

  it('hides links whose endpoints are hidden, and refuses to create them', async () => {
    const first = newId();
    const second = newId();
    const link = newId();
    await request('POST', `/sync/${storyId}`, {
      token: ana.token,
      body: [
        {
          type: 'create',
          entity: 'Character',
          id: first,
          data: { id: first, storyId, name: 'One' },
        },
        {
          type: 'create',
          entity: 'Character',
          id: second,
          data: { id: second, storyId, name: 'Two' },
        },
        {
          type: 'create',
          entity: 'CharacterRelation',
          id: link,
          data: {
            id: link,
            storyId,
            character1Id: first,
            character2Id: second,
            relationType: 'rivals',
          },
        },
      ],
    });

    // The role may write the link type but cannot see characters at all.
    const role = (await createRole(ana.token, { Character: 'none', CharacterRelation: 'write' }))
      .data;
    await shareStory(ana, bia, storyId, 'reader', role.id);

    const pulled = await pull(bia.token);
    expect(pulled.data.updates.some((update: any) => update.entity === 'CharacterRelation')).toBe(
      false,
    );
    expect(pulled.data.updates.some((update: any) => update.entity === 'Character')).toBe(false);

    const deniedLink = newId();
    const pushed = await request('POST', `/sync/${storyId}`, {
      token: bia.token,
      body: [
        {
          type: 'create',
          entity: 'CharacterRelation',
          id: deniedLink,
          data: {
            id: deniedLink,
            storyId,
            character1Id: first,
            character2Id: second,
            relationType: 'friends',
          },
        },
      ],
    });
    expect(pushed.data.applied).toHaveLength(0);
    expect(pushed.data.conflicts).toEqual([
      expect.objectContaining({ entity: 'CharacterRelation', reason: 'unauthorized' }),
    ]);
  });

  it('refuses to delete a role still assigned, and edits take effect on the next push', async () => {
    const role = (await createRole(ana.token, { Tag: 'none' })).data;
    await shareStory(ana, bia, storyId, 'reader', role.id);

    const refused = await request(
      'DELETE',
      `/story-permissions/story/${storyId}/roles/${role.id}`,
      { token: ana.token },
    );
    expect(refused.status).toBe(409);

    const updated = await request('PUT', `/story-permissions/story/${storyId}/roles/${role.id}`, {
      token: ana.token,
      body: { grants: { Tag: 'write' }, version: role.version },
    });
    expect(updated.status).toBe(200);

    const tagId = newId();
    const pushed = await request('POST', `/sync/${storyId}`, {
      token: bia.token,
      body: [
        {
          type: 'create',
          entity: 'Tag',
          id: tagId,
          data: { id: tagId, storyId, name: 'now-allowed' },
        },
      ],
    });
    expect(pushed.data.conflicts).toEqual([]);
    expect(pushed.data.applied).toHaveLength(1);
  });

  it('refuses to delete a role still offered in a pending invitation, and names it on the wire', async () => {
    const role = (await createRole(ana.token, { Tag: 'none' })).data;
    const invited = await request('POST', '/friend/story-invitations/', {
      token: ana.token,
      body: { storyId, targetUserId: bia.userId, permissionType: 'reader', roleId: role.id },
    });
    expect(invited.status).toBe(200);
    expect(invited.data.roleId).toBe(role.id);

    const refused = await request(
      'DELETE',
      `/story-permissions/story/${storyId}/roles/${role.id}`,
      {
        token: ana.token,
      },
    );
    expect(refused.status).toBe(409);
  });

  it('clears a custom role back to the plain tier when the grant sends roleId null', async () => {
    const role = (await createRole(ana.token, { Tag: 'none' })).data;
    await shareStory(ana, bia, storyId, 'reader', role.id);
    const snap = () =>
      request('GET', `/sync/${storyId}/pull`, {
        token: bia.token,
        query: { lastOperationVersion: 0, capabilitiesVersion: 1 },
      });
    expect((await snap()).data.capabilities.role).toBe(`custom:${role.id}`);

    const cleared = await request('POST', '/story-permissions/', {
      token: ana.token,
      body: { storyId, targetUserId: bia.userId, permissionType: 'writer', roleId: null },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.data.roleId).toBeNull();
    expect((await snap()).data.role).toBe('writer');
    expect((await snap()).data.capabilities.role).toBe('writer');
  });

  it('keeps hidden types filtered after compaction, and still reveals them on re-grant', async () => {
    const role = (await createRole(ana.token, { Character: 'write', Tag: 'none' })).data;
    await shareStory(ana, bia, storyId, 'reader', role.id);

    const tagId = newId();
    const characterId = newId();
    const pushOps = (ops: unknown[]) =>
      request('POST', `/sync/${storyId}`, { token: ana.token, body: ops });
    await pushOps([
      { type: 'create', entity: 'Tag', id: tagId, data: { id: tagId, storyId, name: 'kept-tag' } },
      {
        type: 'create',
        entity: 'Character',
        id: characterId,
        data: { id: characterId, storyId, name: 'v0' },
      },
    ]);
    let base = 1;
    for (let round = 1; round <= 25; round += 1) {
      const edited = await pushOps([
        {
          type: 'update',
          entity: 'Character',
          id: characterId,
          version: base,
          changes: { name: `v${round}`, version: base },
          clientOperationId: `local-${characterId}-r${round}`,
        },
      ]);
      expect(edited.data.conflicts).toEqual([]);
      base = edited.data.applied[0].entityVersion;
    }

    const compacted = await compactStoryUpdateHistory(
      storyId,
      { olderThan: new Date(Date.now() + 60_000), keepRecentPerEntity: 1 },
      db,
    );
    expect(compacted.removedRows).toBeGreaterThan(0);

    // The collaborator's pull crosses the squashed range honestly: no Tag ops, the final
    // character state, and a cursor resting on the same max as the owner's.
    const first = await request('GET', `/sync/${storyId}/pull`, {
      token: bia.token,
      query: { lastOperationVersion: 0, capabilitiesVersion: 1 },
    });
    expect(first.data.updates.some((update: any) => update.entity === 'Tag')).toBe(false);
    const characterOps = first.data.updates.filter((update: any) => update.entity === 'Character');
    expect(characterOps[characterOps.length - 1].changes).toMatchObject({ name: 'v25' });
    const ownerView = await pull(ana.token);
    expect(first.data.serverMaxOperationVersion).toBe(ownerView.data.serverMaxOperationVersion);
    const epochBefore = first.data.capabilities.epoch;

    // Re-granting the type reveals its current rows even though their operations were
    // compacted away — the reveal reads rows, not history.
    const updated = await request('PUT', `/story-permissions/story/${storyId}/roles/${role.id}`, {
      token: ana.token,
      body: { grants: { Character: 'write', Tag: 'read' }, version: role.version },
    });
    expect(updated.status).toBe(200);
    const revealed = await request('GET', `/sync/${storyId}/pull`, {
      token: bia.token,
      query: {
        lastOperationVersion: first.data.serverMaxOperationVersion,
        capabilitiesVersion: 1,
        lastCapabilityEpoch: epochBefore,
        hiddenTypes: 'Tag',
      },
    });
    expect(revealed.data.revealedRows?.Tag).toEqual([
      expect.objectContaining({ id: tagId, name: 'kept-tag' }),
    ]);
    expect(revealed.data.capabilities.read.Tag).toBe('all');
  });

  it('bumps the capability epoch on every grant change, however fast they land', async () => {
    const role = (await createRole(ana.token, { Character: 'write' })).data;
    await shareStory(ana, bia, storyId, 'reader', role.id);
    const epochNow = async () =>
      (
        await request('GET', `/sync/${storyId}/pull`, {
          token: bia.token,
          query: { lastOperationVersion: 0, capabilitiesVersion: 1 },
        })
      ).data.capabilities.epoch;

    let previous = await epochNow();
    let version = role.version;
    for (const grants of [{ Character: 'read' }, { Tag: 'write' }, { Character: 'none' }]) {
      const updated = await request('PUT', `/story-permissions/story/${storyId}/roles/${role.id}`, {
        token: ana.token,
        body: { grants, version },
      });
      expect(updated.status).toBe(200);
      version = updated.data.version;
      const next = await epochNow();
      expect(next).toBeGreaterThan(previous);
      previous = next;
    }
  });

  it('pages past a hidden type interleaved through the whole backlog', async () => {
    const role = (await createRole(ana.token, { Character: 'write', Tag: 'none' })).data;
    await shareStory(ana, bia, storyId, 'reader', role.id);

    const characterIds = Array.from({ length: 501 }, () => newId());
    const tagIds = Array.from({ length: 250 }, () => newId());
    const ops: unknown[] = [];
    characterIds.forEach((id, index) => {
      ops.push({
        type: 'create',
        entity: 'Character',
        id,
        data: { id, storyId, name: `C${index}` },
      });
      const tagId = tagIds[Math.floor(index / 2)];
      if (index % 2 === 0 && tagId) {
        ops.push({
          type: 'create',
          entity: 'Tag',
          id: tagId,
          data: { id: tagId, storyId, name: `T${tagId}` },
        });
      }
    });
    for (let at = 0; at < ops.length; at += 200) {
      const pushed = await request('POST', `/sync/${storyId}`, {
        token: ana.token,
        body: ops.slice(at, at + 200),
      });
      expect(pushed.data.conflicts).toEqual([]);
    }

    const seen: any[] = [];
    let cursor = 0;
    for (let page = 0; page < 5; page += 1) {
      const next = await request('GET', `/sync/${storyId}/pull`, {
        token: bia.token,
        query: { lastOperationVersion: cursor },
      });
      seen.push(...next.data.updates);
      if (next.data.updates.length === 0) break;
      cursor = Math.max(...next.data.updates.map((op: any) => op.operationVersion));
      if (next.data.updates.length < MAX_SYNC_PULL_BATCH) break;
    }

    expect(seen.some((update) => update.entity === 'Tag')).toBe(false);
    const characterOps = seen.filter((update) => update.entity === 'Character');
    expect(new Set(characterOps.map((op) => op.id))).toEqual(new Set(characterIds));
    expect(new Set(seen.map((op) => op.operationId)).size).toBe(seen.length);
    const ownerView = await pull(ana.token);
    expect(cursor).toBe(ownerView.data.serverMaxOperationVersion);
  });

  it('speaks protocol 6 to a custom-role member: degraded refusal, no snapshot, still filtered', async () => {
    const role = (await createRole(ana.token, { Character: 'write', Tag: 'none' })).data;
    await shareStory(ana, bia, storyId, 'reader', role.id);
    const v6 = { [SYNC_PROTOCOL_HEADER]: '6' };
    const v7 = { [SYNC_PROTOCOL_HEADER]: '7' };

    const tagId = newId();
    const denied = await request('POST', `/sync/${storyId}`, {
      token: bia.token,
      headers: v6,
      body: [
        { type: 'create', entity: 'Tag', id: tagId, data: { id: tagId, storyId, name: 'v6-tag' } },
      ],
    });
    expect(denied.data.conflicts).toEqual([
      expect.objectContaining({ entity: 'Tag', reason: 'unauthorized' }),
    ]);

    const characterId = newId();
    const allowed = await request('POST', `/sync/${storyId}`, {
      token: bia.token,
      headers: v7,
      body: [
        {
          type: 'create',
          entity: 'Character',
          id: characterId,
          data: { id: characterId, storyId, name: 'v7-character' },
        },
      ],
    });
    expect(allowed.data.conflicts).toEqual([]);

    const ownerTagId = newId();
    await request('POST', `/sync/${storyId}`, {
      token: ana.token,
      body: [
        {
          type: 'create',
          entity: 'Tag',
          id: ownerTagId,
          data: { id: ownerTagId, storyId, name: 'owner-tag' },
        },
      ],
    });

    const v6Pull = await request('GET', `/sync/${storyId}/pull`, {
      token: bia.token,
      headers: v6,
      query: { lastOperationVersion: 0 },
    });
    expect(v6Pull.data.capabilities).toBeUndefined();
    expect(v6Pull.data.updates.some((update: any) => update.entity === 'Tag')).toBe(false);
    expect(v6Pull.data.updates.some((update: any) => update.entity === 'Character')).toBe(true);

    const v7Pull = await request('GET', `/sync/${storyId}/pull`, {
      token: bia.token,
      headers: v7,
      query: { lastOperationVersion: 0, capabilitiesVersion: 1 },
    });
    expect(v7Pull.data.capabilities).toMatchObject({ write: { Character: true, Tag: false } });
  });
});

describe('multi-user sync aftermath', () => {
  const push = (token: string, ops: unknown[]) =>
    request('POST', `/sync/${storyId}`, { token, body: ops });
  const createCharacter = (id: string, name: string) => ({
    type: 'create',
    entity: 'Character',
    id,
    data: { id, storyId, name },
  });

  async function thirdWriter() {
    const carla = await registerUser('carla');
    await befriend(ana, carla);
    await shareStory(ana, carla, storyId, 'writer');
    return carla;
  }

  it('a revoked user stops syncing, then resumes from its cursor with the backlog on re-add', async () => {
    const carla = await thirdWriter();
    const before = await pull(carla.token);
    const cursor = before.data.serverMaxOperationVersion;

    const firstId = newId();
    await push(ana.token, [createCharacter(firstId, 'before-revoke')]);

    expect((await revoke(ana.token, carla.userId)).status).toBe(200);
    const previews = await request('GET', '/sync/pullpreviews', { token: carla.token });
    expect(previews.data.storyPreviews ?? []).toEqual([]);
    expect((await pull(carla.token)).status).toBe(403);

    const denied = await push(carla.token, [createCharacter(newId(), 'while-revoked')]);
    expect(denied.status).toBe(403);

    const secondId = newId();
    await push(ana.token, [createCharacter(secondId, 'while-revoked-owner')]);

    // Re-adding goes through a fresh invitation, like the first share.
    await shareStory(ana, carla, storyId, 'writer');
    const resumed = await request('GET', `/sync/${storyId}/pull`, {
      token: carla.token,
      query: { lastOperationVersion: cursor },
    });
    const deliveredIds = resumed.data.updates.map((update: any) => update.id);
    expect(deliveredIds).toContain(firstId);
    expect(deliveredIds).toContain(secondId);
  });

  it('merges a three-way edit war on one character across owner and two collaborators', async () => {
    const carla = await thirdWriter();
    await shareStory(ana, bia, storyId, 'writer');
    const characterId = newId();
    const created = await push(ana.token, [
      {
        type: 'create',
        entity: 'Character',
        id: characterId,
        data: { id: characterId, storyId, name: 'Base', description: 'base-desc' },
      },
    ]);
    expect(created.data.conflicts).toEqual([]);
    const baseVersion = created.data.applied[0].entityVersion;

    const biaEdit = await push(bia.token, [
      {
        type: 'update',
        entity: 'Character',
        id: characterId,
        version: baseVersion,
        changes: { name: 'Bia Name', version: baseVersion },
        clientOperationId: `local-${characterId}-bia`,
      },
    ]);
    expect(biaEdit.data.conflicts).toEqual([]);
    const afterBia = biaEdit.data.applied[0].entityVersion;

    const carlaEdit = await push(carla.token, [
      {
        type: 'update',
        entity: 'Character',
        id: characterId,
        version: baseVersion,
        changes: { description: 'Carla Desc', version: baseVersion },
        clientOperationId: `local-${characterId}-carla`,
      },
    ]);
    expect(carlaEdit.data.conflicts).toEqual([
      expect.objectContaining({ entity: 'Character', reason: 'version_conflict' }),
    ]);

    const rebased = await push(carla.token, [
      {
        type: 'update',
        entity: 'Character',
        id: characterId,
        version: afterBia,
        changes: { description: 'Carla Desc', version: afterBia },
        clientOperationId: `local-${characterId}-carla-rebased`,
      },
    ]);
    expect(rebased.data.conflicts).toEqual([]);

    const view = await pull(ana.token);
    const merged = view.data.updates
      .filter((update: any) => update.id === characterId)
      .reduce(
        (acc: any, update: any) => ({ ...acc, ...(update.changes ?? update.data ?? {}) }),
        {},
      );
    expect(merged).toMatchObject({ name: 'Bia Name', description: 'Carla Desc' });
  });

  it('refuses the second cross-user create of a duplicate tag name', async () => {
    const carla = await thirdWriter();
    await shareStory(ana, bia, storyId, 'writer');
    const firstId = newId();
    const secondId = newId();
    const createTag = (id: string) => ({
      type: 'create',
      entity: 'Tag',
      id,
      data: { id, storyId, name: 'shared-name' },
    });

    expect((await push(bia.token, [createTag(firstId)])).data.conflicts).toEqual([]);

    const duplicate = await push(carla.token, [createTag(secondId)]);
    expect(duplicate.data.conflicts).toEqual([expect.objectContaining({ entity: 'Tag' })]);

    const view = await pull(ana.token);
    const tags = view.data.updates.filter(
      (update: any) =>
        update.entity === 'Tag' && (update.changes?.name ?? update.data?.name) === 'shared-name',
    );
    expect(tags).toHaveLength(1);
    expect(tags[0].id).toBe(firstId);
  });

  it('keeps a deleted account contributions readable by the remaining members', async () => {
    const carla = await thirdWriter();
    const characterId = newId();
    const created = await push(carla.token, [createCharacter(characterId, 'Carla Char')]);
    expect(created.data.conflicts).toEqual([]);

    const deleted = await request('DELETE', '/user/account', {
      token: carla.token,
      body: { currentPassword: 'senha-de-teste-123' },
    });
    expect(deleted.status).toBe(200);

    const login = await request('POST', '/auth/login', {
      body: { username: carla.username, password: 'senha-de-teste-123' },
    });
    expect(login.status).toBe(401);

    const view = await pull(ana.token);
    expect(view.data.updates.some((update: any) => update.id === characterId)).toBe(true);
  });

  it('expels unverified collaborators when a story is flagged NSFW, and stops their sync', async () => {
    const carla = await thirdWriter();
    await shareStory(ana, bia, storyId, 'writer');
    // Carla is age-verified; Bia (registered by the suite) is not.
    await db.update(users).set({ isAdultVerified: true }).where(eq(users.id, carla.userId));

    await db.update(stories).set({ isNsfw: true }).where(eq(stories.id, storyId));
    const expelled = await storyNsfwService.revokeUnverifiedCollaborators(storyId);
    expect(expelled).toEqual([bia.userId]);

    expect((await pull(bia.token)).status).toBe(403);
    const previews = await request('GET', '/sync/pullpreviews', { token: bia.token });
    expect((previews.data.storyPreviews ?? []).some((p: any) => p.storyId === storyId)).toBe(false);
    expect((await push(bia.token, [createCharacter(newId(), 'expelled')])).status).toBe(403);
    expect((await pull(carla.token)).status).toBe(200);

    // Losing verification now removes even the verified collaborator from the NSFW story.
    const removed = await storyNsfwService.removeUserFromNsfwStories(
      carla.userId,
      'verification-revoked',
    );
    expect(removed.map((r) => r.storyId)).toEqual([storyId]);
    expect((await pull(carla.token)).status).toBe(403);
    expect((await pull(ana.token)).status).toBe(200);
  });
});
