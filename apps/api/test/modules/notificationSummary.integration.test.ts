import { eq } from 'drizzle-orm';
import { ulid } from 'ulid';
import { beforeEach, describe, expect, it } from 'vitest';
import { FriendStatus } from '@keres/shared';
import type { NotificationSummary } from '@keres/shared';
import { db } from '@/db';
import {
  friendships,
  messages,
  newsPosts,
  operationLog,
  stories,
  storyInvitations,
  timelineFavorites,
  users,
} from '@/db/schema';
import { registerUser, request, uploadTestStory, type TestUser } from '@test/helpers/app';
import { truncateAll } from '@test/helpers/database';

let ana: TestUser;
let bia: TestUser;
let caio: TestUser;
let storyId: string;

/** Fixed instants so `since` comparisons are deterministic, never clock-dependent. */
const BEFORE = new Date('2026-01-01T00:00:00.000Z');
const AFTER = new Date('2026-01-02T00:00:00.000Z');
const LATER = new Date('2026-01-03T00:00:00.000Z');

async function summary(body: unknown, token = ana.token) {
  return request<NotificationSummary>('POST', '/notifications/summary', { token, body });
}

beforeEach(async () => {
  await truncateAll();
  ana = await registerUser('ana');
  bia = await registerUser('bia');
  caio = await registerUser('caio');
  storyId = (await uploadTestStory(ana.token)).id;
});

describe('POST /notifications/summary', () => {
  it('refuses an unauthenticated caller', async () => {
    const response = await request('POST', '/notifications/summary', {
      body: { since: null, stories: [] },
    });
    expect(response.status).toBe(401);
  });

  it('reports stories as new when the manifest does not hold them yet', async () => {
    const response = await summary({ since: null, stories: [] });
    expect(response.status).toBe(200);
    expect(response.data.newStories).toContain(storyId);
    expect(response.data.missingStories).toEqual([]);
  });

  it('computes pending against the manifest versions and flags missing stories', async () => {
    // One server operation past the uploaded snapshot, as a collaborator push would leave it.
    await db.insert(operationLog).values({
      id: ulid(),
      storyId,
      userId: ana.userId,
      operationVersion: 1,
      operationType: 'update',
      entityType: 'chapter',
      entityId: ulid(),
      payload: {},
    });
    await db.update(stories).set({ lastOperationVersion: 1 }).where(eq(stories.id, storyId));

    const behind = await summary({
      since: null,
      stories: [
        { storyId, localVersion: 0 },
        { storyId: 'story-she-no-longer-holds', localVersion: 3 },
      ],
    });
    expect(behind.data.stories).toEqual([{ storyId, pending: 1 }]);
    expect(behind.data.missingStories).toEqual(['story-she-no-longer-holds']);
    expect(behind.data.newStories).toEqual([]);

    const caughtUp = await summary({ since: null, stories: [{ storyId, localVersion: 1 }] });
    expect(caughtUp.data.stories).toEqual([]);
  });

  it('counts news since the watermark and baselines on a null watermark', async () => {
    await db.insert(newsPosts).values({
      id: ulid(),
      authorUserId: ana.userId,
      kind: 'official',
      title: 'Hello',
      body: 'Body',
      status: 'published',
      publishedAt: AFTER,
    });

    const baselined = await summary({ since: null, stories: [] });
    expect(baselined.data.news).toEqual({ count: 0, newestAt: null });

    const sinceBefore = await summary({ since: BEFORE.toISOString(), stories: [] });
    expect(sinceBefore.data.news.count).toBe(1);
    expect(sinceBefore.data.news.newestAt).toBe(AFTER.toISOString());

    const sinceAt = await summary({ since: AFTER.toISOString(), stories: [] });
    expect(sinceAt.data.news.count).toBe(0);
  });

  it('counts timeline posts only from favourited authors', async () => {
    await db
      .insert(timelineFavorites)
      .values({ id: ulid(), userId: ana.userId, authorUserId: bia.userId });
    await db.insert(newsPosts).values([
      {
        id: ulid(),
        authorUserId: bia.userId,
        kind: 'user',
        title: 'Favourited',
        body: 'Body',
        status: 'published',
        publishedAt: AFTER,
      },
      {
        id: ulid(),
        authorUserId: caio.userId,
        kind: 'user',
        title: 'Stranger',
        body: 'Body',
        status: 'published',
        publishedAt: AFTER,
      },
    ]);

    const response = await summary({ since: BEFORE.toISOString(), stories: [] });
    expect(response.data.timeline.count).toBe(1);
  });

  it('returns social references and message arrivals without bodies, newest per peer', async () => {
    await db.insert(storyInvitations).values({
      id: ulid(),
      storyId,
      inviterId: bia.userId,
      inviteeId: ana.userId,
      permissionType: 'reader',
      createdAt: AFTER,
      updatedAt: AFTER,
    });
    await db.insert(friendships).values({
      id: ulid(),
      senderId: bia.userId,
      receiverId: ana.userId,
      status: FriendStatus.PENDING,
      createdAt: AFTER,
      updatedAt: AFTER,
    });
    const firstId = ulid();
    const secondId = ulid();
    await db.insert(messages).values([
      {
        id: firstId,
        channel: 'direct',
        senderId: bia.userId,
        recipientId: ana.userId,
        body: 'hi',
        createdAt: AFTER,
      },
      {
        id: secondId,
        channel: 'direct',
        senderId: bia.userId,
        recipientId: ana.userId,
        body: 'hi again',
        createdAt: LATER,
      },
      {
        id: ulid(),
        channel: 'direct',
        senderId: ana.userId,
        recipientId: bia.userId,
        body: 'mine',
        createdAt: LATER,
      },
    ]);

    const response = await summary({ since: BEFORE.toISOString(), stories: [] });
    expect(response.data.social.invitations).toEqual([
      { id: expect.any(String), fromUserId: bia.userId },
    ]);
    expect(response.data.social.friendships).toEqual([
      { id: expect.any(String), fromUserId: bia.userId, status: 'pending' },
    ]);
    expect(response.data.messages).toEqual([
      { peerUserId: bia.userId, lastMessageId: secondId, at: LATER.toISOString() },
    ]);
    // The summary is references only: no body may ride along.
    expect(JSON.stringify(response.data)).not.toContain('hi again');
    expect(
      await db.select({ id: users.id }).from(users).where(eq(users.id, ana.userId)),
    ).toHaveLength(1);
  });

  it('answers with the server clock as the next watermark', async () => {
    const response = await summary({ since: BEFORE.toISOString(), stories: [] });
    expect(new Date(response.data.serverNow).getTime()).toBeGreaterThan(0);
    expect(response.data.serverNow.startsWith('20')).toBe(true);
  });
});
