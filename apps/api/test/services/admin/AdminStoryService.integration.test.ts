import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { operationLog, stories, storyInvitations, storyPermissions, users } from '@/db/schema';
import { adminStoryService } from '@/services/admin/AdminStoryService';
import { newId } from '@test/helpers/app';
import { truncateAll } from '@test/helpers/database';

const ids = {
  admin: '',
  owner: '',
  collaborator: '',
  story: '',
  permission: '',
  invitation: '',
};

beforeEach(async () => {
  await truncateAll();
  for (const key of Object.keys(ids) as Array<keyof typeof ids>) ids[key] = newId();

  await db.insert(users).values([
    { id: ids.admin, username: 'admin', tag: 'admin', password: 'x' },
    { id: ids.owner, username: 'owner', tag: 'owner', password: 'x' },
    { id: ids.collaborator, username: 'collab', tag: 'collab', password: 'x' },
  ] as never);
  await db.insert(stories).values({
    id: ids.story,
    userId: ids.owner,
    title: 'Moderated',
    type: 'linear',
    version: 3,
    lastOperationVersion: 0,
  } as never);
  await db.insert(storyPermissions).values({
    id: ids.permission,
    storyId: ids.story,
    userId: ids.collaborator,
    permissionType: 'writer',
    version: 2,
  } as never);
  await db.insert(storyInvitations).values({
    id: ids.invitation,
    storyId: ids.story,
    inviterId: ids.owner,
    inviteeId: ids.collaborator,
    permissionType: 'writer',
  } as never);
});

describe('AdminStoryService.setNsfw', () => {
  it('writes the flag through the sync handler and records the operation', async () => {
    const updated = await adminStoryService.setNsfw(ids.story, true, ids.admin);

    expect(updated).toMatchObject({ id: ids.story, title: 'Moderated', isNsfw: true });
    const [story] = await db.select().from(stories).where(eq(stories.id, ids.story));
    expect(story.isNsfw).toBe(true);
    expect(story.version).toBe(4);
    expect(story.lastOperationVersion).toBe(1);

    const [log] = await db.select().from(operationLog).where(eq(operationLog.storyId, ids.story));
    expect(log).toMatchObject({
      userId: ids.admin,
      operationVersion: 1,
      operationType: 'update',
      entityType: 'Story',
      entityId: ids.story,
      entityVersion: 4,
    });
    expect(log.payload).toMatchObject({ isNsfw: true });
  });

  it('records turning the flag off as well', async () => {
    await adminStoryService.setNsfw(ids.story, true, ids.admin);
    await adminStoryService.setNsfw(ids.story, false, ids.admin);

    const [story] = await db.select().from(stories).where(eq(stories.id, ids.story));
    expect(story.isNsfw).toBe(false);
    expect(story.version).toBe(5);
    expect(story.lastOperationVersion).toBe(2);
  });

  it('throws 404 for a missing story and writes no log row', async () => {
    await expect(adminStoryService.setNsfw(newId(), true, ids.admin)).rejects.toMatchObject({
      status: 404,
      message: 'Story not found.',
    });
    expect(await db.select().from(operationLog)).toEqual([]);
  });
});

describe('AdminStoryService.removeCollaborator', () => {
  it('tombstones the permission and drops the open invitation together', async () => {
    await adminStoryService.removeCollaborator(ids.story, ids.collaborator);

    const [permission] = await db
      .select()
      .from(storyPermissions)
      .where(eq(storyPermissions.id, ids.permission));
    expect(permission.isDeleted).toBe(true);
    expect(permission.deletedAt).not.toBeNull();
    expect(permission.version).toBe(3);
    expect(
      await db.select().from(storyInvitations).where(eq(storyInvitations.id, ids.invitation)),
    ).toEqual([]);
  });

  it('refuses to remove the owner', async () => {
    await expect(adminStoryService.removeCollaborator(ids.story, ids.owner)).rejects.toMatchObject({
      status: 400,
      message: 'The owner cannot be removed from their own story.',
    });
  });
});
