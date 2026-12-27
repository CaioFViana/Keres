import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { AdminNewsPost, NewsPostDetail, OwnNewsPost } from '@keres/shared';
import { createApp } from '@/index';
import { db } from '@/db';
import {
  closeRealtimeEvents,
  createWebSocketTicket,
  openRealtimeEvents,
} from '@/modules/web-socket/webSocket.route';
import type { RealtimeSocket } from '@/services/sync/RealtimeSessionService';
import { newsPosts, stories, storyShowcaseEntries, tiers, users } from '@/db/schema';
import { newId, registerUser, request, type TestUser, uploadTestStory } from '@test/helpers/app';
import { promoteToAdmin, truncateAll } from '@test/helpers/database';
import { installBunShim } from '@test/helpers/bunShim';

installBunShim();

let admin: TestUser;
let ana: TestUser;
let bia: TestUser;
let storyId: string;

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7]);
const md5 = (bytes: Uint8Array) => createHash('md5').update(Buffer.from(bytes)).digest('hex');
const PNG_HASH = md5(PNG_BYTES);

const enableShowcase = () =>
  request('PUT', '/admin/showcase-settings', {
    token: admin.token,
    body: { isShowcaseEnabled: true },
  });

const enableLanding = () =>
  request('PUT', '/admin/showcase-settings', {
    token: admin.token,
    body: { isLandingEnabled: true },
  });

async function createOfficial(fields: Record<string, unknown> = {}): Promise<AdminNewsPost> {
  const { status, data } = await request('POST', '/admin/news-posts', {
    token: admin.token,
    body: { title: 'Server news', body: 'The first official post.', ...fields },
  });
  expect(status).toBe(201);
  return data;
}

const publishOfficial = (id: string) =>
  request<AdminNewsPost>('POST', `/admin/news-posts/${id}/publish`, { token: admin.token });

async function createUserPost(
  user: TestUser,
  fields: Record<string, unknown> = {},
): Promise<OwnNewsPost> {
  const { status, data } = await request('POST', '/user/news-posts', {
    token: user.token,
    body: { title: 'Ana writes', body: 'A teaser for my story.', ...fields },
  });
  expect(status).toBe(201);
  return data;
}

const publishUser = (user: TestUser, id: string) =>
  request<OwnNewsPost>('POST', `/user/news-posts/${id}/publish`, { token: user.token });

beforeEach(async () => {
  await truncateAll();
  admin = await registerUser('root');
  await promoteToAdmin(admin.userId);
  ana = await registerUser('ana');
  bia = await registerUser('bia');
  storyId = (await uploadTestStory(ana.token)).id;
  // These suites read the feeds anonymously on purpose; the login requirement has its own suite below.
  await request('PUT', '/admin/showcase-settings', {
    token: admin.token,
    body: { isNewsTimelineLoginRequired: false },
  });
});

describe('official News', () => {
  it('keeps drafts out of the public feed and shows a published post', async () => {
    await enableLanding();
    const draft = await createOfficial();

    const before = await request<AdminNewsPost[]>('GET', '/public/news');
    expect(before.status).toBe(200);
    expect(before.data).toEqual([]);

    await publishOfficial(draft.id);
    const after = await request<NewsPostDetail[]>('GET', '/public/news');
    expect(after.data).toHaveLength(1);
    expect(after.data[0]).toMatchObject({
      id: draft.id,
      kind: 'official',
      title: 'Server news',
      author: { username: 'root', isAdmin: true },
    });
    expect(after.headers.get('x-total-count')).toBe('1');

    const detail = await request<NewsPostDetail>('GET', `/public/news/${draft.id}`);
    expect(detail.data.body).toBe('The first official post.');
  });

  it('answers with both surfaces off: News needs neither the landing nor the showcase', async () => {
    const post = await createOfficial();
    await publishOfficial(post.id);

    const { status } = await request('GET', '/public/news');
    expect(status).toBe(200);
    const detail = await request('GET', `/public/news/${post.id}`);
    expect(detail.status).toBe(200);
  });

  it('answers an empty feed with both surfaces off', async () => {
    const { status, data } = await request<AdminNewsPost[]>('GET', '/public/news');
    expect(status).toBe(200);
    expect(data).toEqual([]);
  });

  it('does not bump publishedAt on edit, only marks the post edited', async () => {
    const post = await createOfficial();
    const published = await publishOfficial(post.id);
    const publishedAt = published.data.publishedAt!;
    // The badge has a two-second clock tolerance; an edit made in the same instant is not one.
    // Backdate instead of sleeping it out: the edit then happens long after the publish instant.
    const backdated = new Date(Date.parse(publishedAt) - 3000);
    await db.update(newsPosts).set({ publishedAt: backdated }).where(eq(newsPosts.id, post.id));

    const edited = await request<OwnNewsPost>('PUT', `/admin/news-posts/${post.id}`, {
      token: admin.token,
      body: { title: 'Server news', body: 'Now with a correction.' },
    });

    expect(edited.data.publishedAt).toBe(backdated.toISOString());
    expect(edited.data.isEdited).toBe(true);
  });

  it('never lets an administrator edit a user post, only hide or delete it', async () => {
    await enableShowcase();
    const own = await createUserPost(ana);

    const refusal = await request('PUT', `/admin/news-posts/${own.id}`, {
      token: admin.token,
      body: { title: 'Changed by an admin', body: 'Nope.' },
    });
    expect(refusal.status).toBe(403);

    const hidden = await request('PATCH', `/admin/news-posts/${own.id}/moderation`, {
      token: admin.token,
      body: { hidden: true },
    });
    expect(hidden.status).toBe(200);
    expect(hidden.data.isHidden).toBe(true);
  });
});

describe('user Timeline', () => {
  it('publishes and is read back while the showcase is still off', async () => {
    const own = await createUserPost(ana);

    const published = await publishUser(ana, own.id);
    expect(published.status).toBe(200);
    expect(published.data.status).toBe('published');

    const timeline = await request<NewsPostDetail[]>('GET', '/public/timeline');
    expect(timeline.data.map((post) => post.id)).toEqual([own.id]);
    expect(timeline.data[0].kind).toBe('user');
  });

  it('serves images and reactions while the showcase is off, but keeps an author page behind it', async () => {
    const own = await createUserPost(ana, {
      attachments: [{ hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 0, sortOrder: 0 }],
    });
    const form = new FormData();
    form.append('file', new File([Buffer.from(PNG_BYTES)], 'news.png', { type: 'image/png' }));
    form.append('mimeType', 'image/png');
    const uploaded = await request('POST', `/user/news-posts/${own.id}/blobs/${PNG_HASH}`, {
      token: ana.token,
      body: form,
    });
    expect(uploaded.status).toBe(200);
    await publishUser(ana, own.id);

    const media = await request('GET', `/public/news-posts/${own.id}/media/${PNG_HASH}`);
    expect(media.status).toBe(200);

    const reacted = await request('PUT', `/public/news-posts/${own.id}/reaction`, {
      token: bia.token,
      body: { reaction: 'love' },
    });
    expect(reacted.status).toBe(200);
    expect(reacted.data).toMatchObject({ total: 1, mine: 'love' });

    // An author's page is showcase surface, unlike News itself.
    const authorPage = await request('GET', '/public/authors/ana/posts');
    expect(authorPage.status).toBe(404);
    await enableShowcase();
    const authorOn = await request('GET', '/public/authors/ana/posts');
    expect(authorOn.status).toBe(200);
  });

  it('keeps official posts out of the timeline and user posts out of News', async () => {
    await enableShowcase();
    const official = await createOfficial();
    await publishOfficial(official.id);
    const own = await createUserPost(ana);
    await publishUser(ana, own.id);

    const timeline = await request<NewsPostDetail[]>('GET', '/public/timeline');
    const news = await request<NewsPostDetail[]>('GET', '/public/news');

    expect(timeline.data.map((post) => post.id)).toEqual([own.id]);
    expect(news.data.map((post) => post.id)).toEqual([official.id]);
  });

  it('serves one author’s timeline apart from the global feed', async () => {
    await enableShowcase();
    const anaPost = await createUserPost(ana);
    await publishUser(ana, anaPost.id);
    const biaPost = await createUserPost(bia);
    await publishUser(bia, biaPost.id);

    const page = await request<NewsPostDetail[]>('GET', '/public/authors/ana/posts');
    expect(page.status).toBe(200);
    expect(page.data.map((post) => post.id)).toEqual([anaPost.id]);
    expect(page.headers.get('x-total-count')).toBe('1');
    const unknown = await request<NewsPostDetail[]>('GET', '/public/authors/nobody/posts');
    expect(unknown.status).toBe(200);
    expect(unknown.data).toEqual([]);
  });

  it('only accepts a reference to the author’s own live story', async () => {
    const own = await createUserPost(ana, { referencedStoryId: storyId });
    expect(own.referencedStoryId).toBe(storyId);

    const foreign = await request('POST', '/user/news-posts', {
      token: bia.token,
      body: { title: 'Not mine', body: 'x', referencedStoryId: storyId },
    });
    expect(foreign.status).toBe(400);

    // An official post is a shoutout: it may mark any author's live story.
    const official = await createOfficial({ referencedStoryId: storyId });
    expect(official.referencedStoryId).toBe(storyId);
  });

  it('resolves the referenced story live on the public card', async () => {
    await enableShowcase();
    const own = await createUserPost(ana, { referencedStoryId: storyId });
    await publishUser(ana, own.id);

    const timeline = await request<NewsPostDetail[]>('GET', '/public/timeline');
    expect(timeline.data[0].referencedStory).toMatchObject({
      storyId,
      title: 'A Queda',
      linkable: false,
    });
  });
});

describe('reactions', () => {
  it('toggles, replaces and counts one reaction per account', async () => {
    await enableShowcase();
    const own = await createUserPost(ana);
    await publishUser(ana, own.id);

    const anonymous = await request('PUT', `/public/news-posts/${own.id}/reaction`, {
      body: { reaction: 'like' },
    });
    expect(anonymous.status).toBe(401);

    const first = await request('PUT', `/public/news-posts/${own.id}/reaction`, {
      token: bia.token,
      body: { reaction: 'like' },
    });
    expect(first.data).toMatchObject({ total: 1, mine: 'like', counts: { like: 1 } });

    const replaced = await request('PUT', `/public/news-posts/${own.id}/reaction`, {
      token: bia.token,
      body: { reaction: 'fire' },
    });
    expect(replaced.data).toMatchObject({ total: 1, mine: 'fire', counts: { like: 0, fire: 1 } });

    const removed = await request('PUT', `/public/news-posts/${own.id}/reaction`, {
      token: bia.token,
      body: { reaction: 'fire' },
    });
    expect(removed.data).toMatchObject({ total: 0, mine: null });
  });

  it('tells watching sockets the fresh counts when somebody reacts', async () => {
    const own = await createUserPost(ana);
    await publishUser(ana, own.id);

    const socket = { send: vi.fn(), close: vi.fn() } as RealtimeSocket & { send: Mock };
    await openRealtimeEvents(
      socket,
      createWebSocketTicket({ userId: bia.userId, username: bia.username }),
    );
    try {
      await request('PUT', `/public/news-posts/${own.id}/reaction`, {
        token: ana.token,
        body: { reaction: 'love' },
      });
      expect(socket.send).toHaveBeenCalledWith(
        expect.stringContaining('"type":"news.reaction-changed"'),
      );
      expect(socket.send).toHaveBeenCalledWith(expect.stringContaining(`"postId":"${own.id}"`));
      // The broadcast never carries whose reaction it was.
      expect(socket.send).toHaveBeenCalledWith(expect.stringContaining('"mine":null'));
    } finally {
      closeRealtimeEvents(socket);
    }
  });

  it('streams reaction counts over the public news-events feed', async () => {
    const own = await createUserPost(ana);
    await publishUser(ana, own.id);

    const app = await createApp();
    const response = await app.handle(new Request('http://localhost/api/public/news-events'));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    try {
      await request('PUT', `/public/news-posts/${own.id}/reaction`, {
        token: bia.token,
        body: { reaction: 'fire' },
      });
      const chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('no event frame arrived')), 5_000),
        ),
      ]);
      const text = new TextDecoder().decode(chunk.value);
      expect(text).toContain('news.reaction-changed');
      expect(text).toContain(own.id);
      expect(text).toContain('"fire":1');
      expect(text).not.toContain('mine');
    } finally {
      await reader.cancel();
    }
  });

  it('carries the aggregate and the viewer’s own value on the feed', async () => {
    await enableShowcase();
    const own = await createUserPost(ana);
    await publishUser(ana, own.id);
    await request('PUT', `/public/news-posts/${own.id}/reaction`, {
      token: bia.token,
      body: { reaction: 'love' },
    });

    const anonymous = await request<NewsPostDetail[]>('GET', '/public/timeline');
    expect(anonymous.data[0].reactions).toMatchObject({ total: 1, mine: null });

    const viewer = await request<NewsPostDetail[]>('GET', '/public/timeline', {
      token: bia.token,
    });
    expect(viewer.data[0].reactions).toMatchObject({ total: 1, mine: 'love' });
  });
});

describe('post media', () => {
  async function declareImage(user: TestUser, mimeType = 'image/png') {
    return createUserPost(user, {
      attachments: [{ hash: PNG_HASH, mimeType, sizeBytes: 0, sortOrder: 0 }],
    });
  }

  function upload(user: TestUser, postId: string, bytes: Uint8Array, mimeType = 'image/png') {
    const form = new FormData();
    form.append('file', new File([Buffer.from(bytes)], 'news.png', { type: mimeType }));
    form.append('mimeType', mimeType);
    return request('POST', `/user/news-posts/${postId}/blobs/${PNG_HASH}`, {
      token: user.token,
      body: form,
    });
  }

  it('uploads a declared image, reports it present and serves it publicly once published', async () => {
    await enableShowcase();
    const own = await declareImage(ana);

    const status = await request('POST', `/user/news-posts/${own.id}/blobs/status`, {
      token: ana.token,
      body: { hashes: [PNG_HASH] },
    });
    expect(status.data).toEqual({ present: [], missing: [PNG_HASH] });

    const uploaded = await upload(ana, own.id, PNG_BYTES);
    expect(uploaded.status).toBe(200);
    expect(uploaded.data).toMatchObject({ hash: PNG_HASH, sizeBytes: PNG_BYTES.length });

    await publishUser(ana, own.id);
    const detail = await request<NewsPostDetail>('GET', `/public/timeline/${own.id}`);
    expect(detail.data.attachments).toHaveLength(1);

    const bytes = await request('GET', `/public/news-posts/${own.id}/media/${PNG_HASH}`);
    expect(bytes.status).toBe(200);
    expect(bytes.headers.get('content-type')).toBe('image/png');
    // Another-origin app clients under COEP may only embed an image carrying CORP.
    expect(bytes.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
  });

  it('refuses a hash the post does not declare', async () => {
    const own = await createUserPost(ana);
    const refused = await upload(ana, own.id, PNG_BYTES);
    expect(refused.status).toBe(409);
  });

  it('refuses SVG and video in phase 1', async () => {
    const own = await declareImage(ana, 'image/png');
    const svg = await upload(ana, own.id, new Uint8Array([1, 2, 3]), 'image/svg+xml');
    expect(svg.status).toBe(415);

    const video = await declareImage(bia, 'video/mp4');
    const refused = await upload(bia, video.id, new Uint8Array([1, 2, 3]), 'video/mp4');
    expect(refused.status).toBe(415);
  });

  it('refuses bytes that do not match the declared hash', async () => {
    const own = await declareImage(ana);
    const refused = await upload(ana, own.id, new Uint8Array([1, 2, 3]));
    expect(refused.status).toBe(400);
  });

  it('takes the mime type from the file when the field is absent, and refuses an untyped file', async () => {
    const own = await declareImage(ana);
    const form = new FormData();
    form.append('file', new File([Buffer.from(PNG_BYTES)], 'news.png', { type: 'image/png' }));
    const fromFile = await request('POST', `/user/news-posts/${own.id}/blobs/${PNG_HASH}`, {
      token: ana.token,
      body: form,
    });
    expect(fromFile.status).toBe(200);

    const untypedPost = await declareImage(bia);
    const bare = new FormData();
    bare.append('file', new File([Buffer.from(PNG_BYTES)], 'news.png', { type: '' }));
    const refused = await request('POST', `/user/news-posts/${untypedPost.id}/blobs/${PNG_HASH}`, {
      token: bia.token,
      body: bare,
    });
    expect(refused.status).toBe(415);
  });

  it('accepts the same image uploaded twice', async () => {
    const own = await declareImage(ana);
    expect((await upload(ana, own.id, PNG_BYTES)).status).toBe(200);
    expect((await upload(ana, own.id, PNG_BYTES)).status).toBe(200);
  });

  it('answers the status of an empty hash list and refuses a malformed hash', async () => {
    const own = await declareImage(ana);

    const empty = await request('POST', `/user/news-posts/${own.id}/blobs/status`, {
      token: ana.token,
      body: { hashes: [] },
    });
    expect(empty.status).toBe(200);
    expect(empty.data).toEqual({ present: [], missing: [] });

    const malformed = await request('POST', `/user/news-posts/${own.id}/blobs/status`, {
      token: ana.token,
      body: { hashes: ['nope'] },
    });
    expect(malformed.status).toBe(400);
  });

  it('previews only declared, stored images, to valid hashes', async () => {
    const own = await declareImage(ana);
    const other = md5(new Uint8Array([4]));

    expect(
      (await request('GET', `/user/news-posts/${own.id}/blobs/nope`, { token: ana.token })).status,
    ).toBe(400);
    expect(
      (await request('GET', `/user/news-posts/${own.id}/blobs/${other}`, { token: ana.token }))
        .status,
    ).toBe(404);
    expect(
      (await request('GET', `/user/news-posts/${own.id}/blobs/${PNG_HASH}`, { token: ana.token }))
        .status,
    ).toBe(404);

    expect((await upload(ana, own.id, PNG_BYTES)).status).toBe(200);
    expect(
      (await request('GET', `/user/news-posts/${own.id}/blobs/${PNG_HASH}`, { token: ana.token }))
        .status,
    ).toBe(200);
  });

  it('refuses an upload addressed by a malformed hash', async () => {
    const own = await declareImage(ana);
    const form = new FormData();
    form.append('file', new File([Buffer.from(PNG_BYTES)], 'news.png', { type: 'image/png' }));
    const refused = await request('POST', `/user/news-posts/${own.id}/blobs/nope`, {
      token: ana.token,
      body: form,
    });
    expect(refused.status).toBe(400);
  });

  it('charges an upload at its true size among several declared images', async () => {
    const other = md5(new Uint8Array([7]));
    const own = await createUserPost(ana, {
      attachments: [
        { hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 0, sortOrder: 0 },
        { hash: other, mimeType: 'image/png', sizeBytes: 5000, sortOrder: 1 },
      ],
    });

    expect((await upload(ana, own.id, PNG_BYTES)).status).toBe(200);

    const status = await request('POST', `/user/news-posts/${own.id}/blobs/status`, {
      token: ana.token,
      body: { hashes: [PNG_HASH, other] },
    });
    expect(status.data).toEqual({ present: [PNG_HASH], missing: [other] });
  });
});

describe('plan quotas', () => {
  async function givePlan(user: TestUser, fields: Record<string, number | null>) {
    const id = newId();
    await db.insert(tiers).values({
      id,
      name: `plan_${id.slice(-6)}`,
      maxStories: null,
      maxEntitiesPerStory: null,
      maxEntitiesTotal: null,
      maxStorageBytesPerStory: null,
      maxStorageBytesTotal: null,
      maxPublicationsPerDay: null,
      maxPublishedArcs: null,
      maxCommentsPerStory: null,
      maxContributorsPerStory: null,
      maxMessagesPerDay: null,
      ...fields,
    });
    await db.update(users).set({ tierId: id }).where(eq(users.id, user.userId));
    return id;
  }

  it('caps images per post at draft save', async () => {
    await givePlan(ana, { maxNewsImagesPerPost: 1 });
    const refused = await request('POST', '/user/news-posts', {
      token: ana.token,
      body: {
        title: 'Too many',
        body: 'x',
        attachments: [
          { hash: PNG_HASH, mimeType: 'image/png', sortOrder: 0 },
          { hash: md5(new Uint8Array([1])), mimeType: 'image/png', sortOrder: 1 },
        ],
      },
    });
    expect(refused.status).toBe(403);
  });

  it('caps posts per rolling day at publication, not at the edit', async () => {
    await enableShowcase();
    await givePlan(ana, { maxNewsPostsPerDay: 1 });
    const first = await createUserPost(ana);
    expect((await publishUser(ana, first.id)).status).toBe(200);

    const second = await createUserPost(ana);
    const refused = await publishUser(ana, second.id);
    expect(refused.status).toBe(403);

    // An edit of the already published one consumes nothing.
    const edited = await request('PUT', `/user/news-posts/${first.id}`, {
      token: ana.token,
      body: { title: 'Edited', body: 'Still fine.' },
    });
    expect(edited.status).toBe(200);
  });

  it('caps the bytes of one post at draft save, and lets a post at the image limit save', async () => {
    await givePlan(ana, { maxNewsMediaBytesPerPost: 10, maxNewsImagesPerPost: 1 });
    const tooBig = await request('POST', '/user/news-posts', {
      token: ana.token,
      body: {
        title: 'Too big',
        body: 'x',
        attachments: [{ hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 100, sortOrder: 0 }],
      },
    });
    expect(tooBig.status).toBe(403);

    const atTheCaps = await request('POST', '/user/news-posts', {
      token: ana.token,
      body: {
        title: 'Just fits',
        body: 'x',
        attachments: [{ hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 10, sortOrder: 0 }],
      },
    });
    expect(atTheCaps.status).toBe(201);
  });

  it('caps the account total storage, and still saves a post with no image', async () => {
    await givePlan(ana, { maxNewsStorageBytesTotal: 10 });

    const textOnly = await createUserPost(ana);
    expect(textOnly.title).toBe('Ana writes');

    const tooBig = await request('POST', '/user/news-posts', {
      token: ana.token,
      body: {
        title: 'Too big',
        body: 'x',
        attachments: [{ hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 100, sortOrder: 0 }],
      },
    });
    expect(tooBig.status).toBe(403);
  });

  it('does not count a draft against its own total when it is edited', async () => {
    await givePlan(ana, { maxNewsStorageBytesTotal: 15 });
    const own = await createUserPost(ana, {
      attachments: [
        { hash: PNG_HASH, mimeType: 'image/png', sizeBytes: PNG_BYTES.length, sortOrder: 0 },
      ],
    });

    const form = new FormData();
    form.append('file', new File([Buffer.from(PNG_BYTES)], 'news.png', { type: 'image/png' }));
    form.append('mimeType', 'image/png');
    const uploaded = await request('POST', `/user/news-posts/${own.id}/blobs/${PNG_HASH}`, {
      token: ana.token,
      body: form,
    });
    expect(uploaded.status).toBe(200);

    // The stored 11 bytes are this post's own; counting them again would refuse the edit.
    const edited = await request('PUT', `/user/news-posts/${own.id}`, {
      token: ana.token,
      body: {
        title: 'Edited',
        body: 'Still fine.',
        attachments: [
          { hash: PNG_HASH, mimeType: 'image/png', sizeBytes: PNG_BYTES.length, sortOrder: 0 },
        ],
      },
    });
    expect(edited.status).toBe(200);
  });

  it('refuses at upload a blob that would breach the total, then accepts it under a bigger plan', async () => {
    await givePlan(ana, { maxNewsStorageBytesTotal: 5 });
    const own = await createUserPost(ana, {
      attachments: [{ hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 0, sortOrder: 0 }],
    });

    const uploadPng = () => {
      const form = new FormData();
      form.append('file', new File([Buffer.from(PNG_BYTES)], 'news.png', { type: 'image/png' }));
      form.append('mimeType', 'image/png');
      return request('POST', `/user/news-posts/${own.id}/blobs/${PNG_HASH}`, {
        token: ana.token,
        body: form,
      });
    };

    expect((await uploadPng()).status).toBe(403);

    await givePlan(ana, { maxNewsStorageBytesTotal: 100 });
    expect((await uploadPng()).status).toBe(200);
    // Already stored, the ledger counts it once: a second upload answers without re-judging.
    expect((await uploadPng()).status).toBe(200);
  });
});

describe('drafts and moderation', () => {
  it('keeps a user draft private to its author', async () => {
    await enableShowcase();
    const own = await createUserPost(ana);

    expect((await request('GET', `/user/news-posts/${own.id}`, { token: bia.token })).status).toBe(
      404,
    );
    expect((await request('GET', '/public/timeline')).data).toEqual([]);
  });

  it('hides a reported post from every public feed and reaction gate', async () => {
    await enableShowcase();
    const own = await createUserPost(ana);
    await publishUser(ana, own.id);
    await request('PATCH', `/admin/news-posts/${own.id}/moderation`, {
      token: admin.token,
      body: { hidden: true },
    });

    expect((await request('GET', '/public/timeline')).data).toEqual([]);
    expect((await request('GET', `/public/timeline/${own.id}`)).status).toBe(404);
    expect(
      (
        await request('PUT', `/public/news-posts/${own.id}/reaction`, {
          token: bia.token,
          body: { reaction: 'like' },
        })
      ).status,
    ).toBe(404);
  });

  it('takes a deleted post off the author’s list', async () => {
    const own = await createUserPost(ana);
    const deleted = await request('DELETE', `/user/news-posts/${own.id}`, { token: ana.token });
    expect(deleted.status).toBe(200);

    const list = await request<{ items: OwnNewsPost[]; total: number }>('GET', '/user/news-posts', {
      token: ana.token,
    });
    expect(list.data).toEqual({ items: [], total: 0 });

    const stored = await db.query.newsPosts.findFirst({ where: eq(newsPosts.id, own.id) });
    expect(stored).toMatchObject({ isDeleted: true });
  });
});

describe('adults-only posts', () => {
  it('hides a manually flagged post from anonymous viewers', async () => {
    await enableShowcase();
    const own = await createUserPost(ana, { isNsfw: true });
    await publishUser(ana, own.id);

    const anonymous = await request<NewsPostDetail[]>('GET', '/public/timeline');
    expect(anonymous.data).toEqual([]);

    await db
      .update(users)
      .set({ isAdultVerified: true, showNsfw: true })
      .where(eq(users.id, bia.userId));
    const adult = await request<NewsPostDetail[]>('GET', '/public/timeline', {
      token: bia.token,
    });
    expect(adult.data).toHaveLength(1);
    expect(adult.data[0].isNsfw).toBe(true);
  });

  it('inherits the referenced story’s live flag over the manual one', async () => {
    await enableShowcase();
    const own = await createUserPost(ana, { referencedStoryId: storyId, isNsfw: false });
    await publishUser(ana, own.id);
    // The story is the author's own; flag it after publication to prove the flag is read live.
    await db.update(stories).set({ isNsfw: true }).where(eq(stories.id, storyId));

    const anonymous = await request<NewsPostDetail[]>('GET', '/public/timeline');
    expect(anonymous.data).toEqual([]);
  });
});

describe('guards on the user surface', () => {
  it('refuses every own-post route without a session', async () => {
    const own = await createUserPost(ana);
    const form = new FormData();
    form.append('file', new File([Buffer.from(PNG_BYTES)], 'news.png', { type: 'image/png' }));

    expect((await request('GET', '/user/news-posts')).status).toBe(401);
    expect(
      (await request('POST', '/user/news-posts', { body: { title: 'x', body: 'y' } })).status,
    ).toBe(401);
    expect((await request('GET', `/user/news-posts/${own.id}`)).status).toBe(401);
    expect(
      (await request('PUT', `/user/news-posts/${own.id}`, { body: { title: 'x', body: 'y' } }))
        .status,
    ).toBe(401);
    expect((await request('DELETE', `/user/news-posts/${own.id}`)).status).toBe(401);
    expect((await request('POST', `/user/news-posts/${own.id}/publish`)).status).toBe(401);
    expect(
      (await request('POST', `/user/news-posts/${own.id}/blobs/status`, { body: { hashes: [] } }))
        .status,
    ).toBe(401);
    expect(
      (await request('POST', `/user/news-posts/${own.id}/blobs/${PNG_HASH}`, { body: form }))
        .status,
    ).toBe(401);
    expect((await request('GET', `/user/news-posts/${own.id}/blobs/${PNG_HASH}`)).status).toBe(401);
  });

  it('refuses a page query and a write the schema rejects', async () => {
    const own = await createUserPost(ana);

    expect((await request('GET', '/user/news-posts?limit=0', { token: ana.token })).status).toBe(
      400,
    );

    const badAttachment = { hash: 'nope', mimeType: 'image/png', sizeBytes: 0, sortOrder: 0 };
    expect(
      (
        await request('POST', '/user/news-posts', {
          token: ana.token,
          body: { title: 'x', body: 'y', attachments: [badAttachment] },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await request('PUT', `/user/news-posts/${own.id}`, {
          token: ana.token,
          body: { title: 'x', body: 'y', attachments: [badAttachment] },
        })
      ).status,
    ).toBe(400);
  });
});

describe('write refusals', () => {
  it('answers 404 for a post that is not there, and for another author’s', async () => {
    const own = await createUserPost(ana);
    const body = { title: 'Changed', body: 'By someone else.' };

    expect(
      (await request('PUT', '/user/news-posts/no-such-post', { token: ana.token, body })).status,
    ).toBe(404);
    expect(
      (await request('PUT', `/user/news-posts/${own.id}`, { token: bia.token, body })).status,
    ).toBe(404);
    expect(
      (await request('POST', '/user/news-posts/no-such-post/publish', { token: ana.token })).status,
    ).toBe(404);
    expect(
      (await request('POST', `/user/news-posts/${own.id}/publish`, { token: bia.token })).status,
    ).toBe(404);
    expect(
      (await request('DELETE', '/user/news-posts/no-such-post', { token: ana.token })).status,
    ).toBe(404);
    expect(
      (await request('DELETE', `/user/news-posts/${own.id}`, { token: bia.token })).status,
    ).toBe(404);
  });

  it('publishes only once: a second publish answers the same post', async () => {
    await enableShowcase();
    const own = await createUserPost(ana);

    const first = await publishUser(ana, own.id);
    const second = await publishUser(ana, own.id);

    expect(second.status).toBe(200);
    expect(second.data.publishedAt).toBe(first.data.publishedAt);
  });

  it('refuses to publish an empty title or body, whitespace included', async () => {
    const noTitle = await createUserPost(ana, { title: '   ', body: 'x' });
    expect((await publishUser(ana, noTitle.id)).status).toBe(400);

    const noBody = await createUserPost(ana, { title: 'T', body: '  ' });
    expect((await publishUser(ana, noBody.id)).status).toBe(400);
  });

  it('keeps one attachment when the same image is declared twice', async () => {
    const own = await createUserPost(ana, {
      attachments: [
        { hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 0, sortOrder: 0 },
        { hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 0, sortOrder: 1 },
      ],
    });

    expect(own.attachments).toHaveLength(1);
  });

  it('drops the referenced story title once the story is deleted', async () => {
    const own = await createUserPost(ana, { referencedStoryId: storyId });
    const before = await request<OwnNewsPost>('GET', `/user/news-posts/${own.id}`, {
      token: ana.token,
    });
    expect(before.data.referencedStoryTitle).toBe('A Queda');

    await db.update(stories).set({ isDeleted: true }).where(eq(stories.id, storyId));
    const after = await request<OwnNewsPost>('GET', `/user/news-posts/${own.id}`, {
      token: ana.token,
    });
    expect(after.data.referencedStoryTitle).toBeNull();
  });
});

describe('the admin panel surface', () => {
  const adminUpload = (postId: string, hash: string, bytes: Uint8Array, mimeType?: string) => {
    const form = new FormData();
    form.append(
      'file',
      new File([Buffer.from(bytes)], 'news.png', { type: mimeType ?? 'image/png' }),
    );
    if (mimeType !== undefined) form.append('mimeType', mimeType);
    return request('POST', `/admin/news-posts/${postId}/blobs/${hash}`, {
      token: admin.token,
      body: form,
    });
  };

  it('refuses a list query and a write the schema rejects', async () => {
    const official = await createOfficial();

    expect(
      (await request('GET', '/admin/news-posts?kind=bogus', { token: admin.token })).status,
    ).toBe(400);

    const badAttachment = { hash: 'nope', mimeType: 'image/png', sizeBytes: 0, sortOrder: 0 };
    expect(
      (
        await request('POST', '/admin/news-posts', {
          token: admin.token,
          body: { title: 'x', body: 'y', attachments: [badAttachment] },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await request('PUT', `/admin/news-posts/${official.id}`, {
          token: admin.token,
          body: { title: 'x', body: 'y', attachments: [badAttachment] },
        })
      ).status,
    ).toBe(400);
  });

  it('answers 404 for a post that is not there', async () => {
    expect(
      (await request('GET', '/admin/news-posts/no-such-post', { token: admin.token })).status,
    ).toBe(404);
    expect(
      (await request('POST', '/admin/news-posts/no-such-post/publish', { token: admin.token }))
        .status,
    ).toBe(404);
    expect(
      (
        await request('PATCH', '/admin/news-posts/no-such-post/moderation', {
          token: admin.token,
          body: { hidden: true },
        })
      ).status,
    ).toBe(404);
  });

  it('filters the panel list by kind, status and text, paging and deleted included', async () => {
    const official = await createOfficial();
    const own = await createUserPost(ana);

    const officials = await request<{ items: AdminNewsPost[]; total: number }>(
      'GET',
      '/admin/news-posts?kind=official',
      { token: admin.token },
    );
    expect(officials.data.items.map((post) => post.id)).toEqual([official.id]);

    const userDrafts = await request<{ items: AdminNewsPost[]; total: number }>(
      'GET',
      '/admin/news-posts?kind=user&status=draft',
      { token: admin.token },
    );
    expect(userDrafts.data.items.map((post) => post.id)).toEqual([own.id]);

    const search = await request<{ items: AdminNewsPost[]; total: number }>(
      'GET',
      '/admin/news-posts?q=Server%20news',
      { token: admin.token },
    );
    expect(search.data.items.map((post) => post.id)).toEqual([official.id]);

    const page = await request<{ items: AdminNewsPost[]; total: number }>(
      'GET',
      '/admin/news-posts?limit=1',
      { token: admin.token },
    );
    expect(page.data.items).toHaveLength(1);
    expect(page.data.total).toBe(2);

    await request('DELETE', `/admin/news-posts/${official.id}`, { token: admin.token });
    const live = await request<{ items: AdminNewsPost[]; total: number }>(
      'GET',
      '/admin/news-posts',
      {
        token: admin.token,
      },
    );
    expect(live.data.total).toBe(1);

    const withDeleted = await request<{ items: AdminNewsPost[]; total: number }>(
      'GET',
      '/admin/news-posts?includeDeleted=true',
      { token: admin.token },
    );
    expect(withDeleted.data.total).toBe(2);
  });

  it('publishes an official post once, and refuses a user post from the panel', async () => {
    const own = await createUserPost(ana);
    expect((await publishOfficial(own.id)).status).toBe(403);

    const official = await createOfficial();
    const first = await publishOfficial(official.id);
    const second = await publishOfficial(official.id);
    expect(second.status).toBe(200);
    expect(second.data.publishedAt).toBe(first.data.publishedAt);
  });

  it('refuses moderation of an official post', async () => {
    const official = await createOfficial();
    const refused = await request('PATCH', `/admin/news-posts/${official.id}/moderation`, {
      token: admin.token,
      body: { hidden: true },
    });
    expect(refused.status).toBe(403);
  });

  it('answers blob status, and refuses uploads the post does not declare, mistyped or mismatched', async () => {
    const official = await createOfficial({
      attachments: [{ hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 0, sortOrder: 0 }],
    });

    const empty = await request('POST', `/admin/news-posts/${official.id}/blobs/status`, {
      token: admin.token,
      body: { hashes: [] },
    });
    expect(empty.data).toEqual({ present: [], missing: [] });

    const malformed = await request('POST', `/admin/news-posts/${official.id}/blobs/status`, {
      token: admin.token,
      body: { hashes: ['nope'] },
    });
    expect(malformed.status).toBe(400);

    expect((await adminUpload(official.id, 'nope', PNG_BYTES)).status).toBe(400);

    const undeclared = await createOfficial();
    expect((await adminUpload(undeclared.id, PNG_HASH, PNG_BYTES)).status).toBe(409);

    expect((await adminUpload(official.id, PNG_HASH, PNG_BYTES, 'image/svg+xml')).status).toBe(415);
    expect((await adminUpload(official.id, PNG_HASH, new Uint8Array([1, 2, 3]))).status).toBe(400);
    expect((await adminUpload(official.id, PNG_HASH, PNG_BYTES)).status).toBe(200);
  });

  it('previews only declared, stored images, to valid hashes', async () => {
    const official = await createOfficial({
      attachments: [{ hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 0, sortOrder: 0 }],
    });

    expect(
      (await request('GET', `/admin/news-posts/${official.id}/blobs/nope`, { token: admin.token }))
        .status,
    ).toBe(400);
    expect(
      (
        await request('GET', `/admin/news-posts/${official.id}/blobs/${PNG_HASH}`, {
          token: admin.token,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await request('GET', `/admin/news-posts/${official.id}/blobs/${md5(new Uint8Array([4]))}`, {
          token: admin.token,
        })
      ).status,
    ).toBe(404);

    const untyped = new FormData();
    untyped.append('file', new File([Buffer.from(PNG_BYTES)], 'news.png', { type: '' }));
    expect(
      (
        await request('POST', `/admin/news-posts/${official.id}/blobs/${PNG_HASH}`, {
          token: admin.token,
          body: untyped,
        })
      ).status,
    ).toBe(415);

    await adminUpload(official.id, PNG_HASH, PNG_BYTES);
    const preview = await request('GET', `/admin/news-posts/${official.id}/blobs/${PNG_HASH}`, {
      token: admin.token,
    });
    expect(preview.status).toBe(200);
  });
});

describe('public surfaces and media gates', () => {
  const uploadPng = (user: TestUser, postId: string) => {
    const form = new FormData();
    form.append('file', new File([Buffer.from(PNG_BYTES)], 'news.png', { type: 'image/png' }));
    form.append('mimeType', 'image/png');
    return request('POST', `/user/news-posts/${postId}/blobs/${PNG_HASH}`, {
      token: user.token,
      body: form,
    });
  };

  it('answers the timeline with the showcase off, and refuses queries the schema rejects', async () => {
    const timeline = await request<NewsPostDetail[]>('GET', '/public/timeline');
    expect(timeline.status).toBe(200);
    expect(timeline.data).toEqual([]);

    expect((await request('GET', '/public/news?limit=0')).status).toBe(400);
    expect((await request('GET', '/public/news/no-such-post')).status).toBe(404);
    expect((await request('GET', '/public/timeline?offset=-1')).status).toBe(400);

    await enableShowcase();
    expect((await request('GET', '/public/authors/ana/posts?limit=0')).status).toBe(400);
  });

  it('gates a post image by visibility, declaration and stored bytes', async () => {
    await enableShowcase();
    const own = await createUserPost(ana);
    await publishUser(ana, own.id);

    expect((await request('GET', `/public/news-posts/${own.id}/media/nope`)).status).toBe(400);
    expect((await request('GET', `/public/news-posts/no-such-post/media/${PNG_HASH}`)).status).toBe(
      404,
    );
    expect((await request('GET', `/public/news-posts/${own.id}/media/${PNG_HASH}`)).status).toBe(
      404,
    );
  });

  it('answers 404 for a declared image whose bytes never arrived', async () => {
    await enableShowcase();
    const own = await createUserPost(ana, {
      attachments: [{ hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 0, sortOrder: 0 }],
    });
    await publishUser(ana, own.id);

    expect((await request('GET', `/public/news-posts/${own.id}/media/${PNG_HASH}`)).status).toBe(
      404,
    );
  });

  it('serves an official image while the showcase is off', async () => {
    await enableLanding();
    const official = await createOfficial({
      attachments: [{ hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 0, sortOrder: 0 }],
    });
    const form = new FormData();
    form.append('file', new File([Buffer.from(PNG_BYTES)], 'news.png', { type: 'image/png' }));
    form.append('mimeType', 'image/png');
    expect(
      (
        await request('POST', `/admin/news-posts/${official.id}/blobs/${PNG_HASH}`, {
          token: admin.token,
          body: form,
        })
      ).status,
    ).toBe(200);
    await publishOfficial(official.id);

    const media = await request('GET', `/public/news-posts/${official.id}/media/${PNG_HASH}`);
    expect(media.status).toBe(200);
  });

  it('keeps an adults-only image out of the shared cache', async () => {
    await enableShowcase();
    const own = await createUserPost(ana, {
      isNsfw: true,
      attachments: [{ hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 0, sortOrder: 0 }],
    });
    expect((await uploadPng(ana, own.id)).status).toBe(200);
    await publishUser(ana, own.id);

    expect((await request('GET', `/public/news-posts/${own.id}/media/${PNG_HASH}`)).status).toBe(
      404,
    );

    await db
      .update(users)
      .set({ isAdultVerified: true, showNsfw: true })
      .where(eq(users.id, bia.userId));
    const adult = await request('GET', `/public/news-posts/${own.id}/media/${PNG_HASH}`, {
      token: bia.token,
    });
    expect(adult.status).toBe(200);
    expect(adult.headers.get('cache-control')).toBe('private, max-age=3600');
  });

  it('refuses a reaction outside the offered set', async () => {
    await enableShowcase();
    const own = await createUserPost(ana);
    await publishUser(ana, own.id);

    const refused = await request('PUT', `/public/news-posts/${own.id}/reaction`, {
      token: bia.token,
      body: { reaction: 'bogus' },
    });
    expect(refused.status).toBe(400);
  });
});

describe('author pages and story references', () => {
  it('gives an account with posts but no story a page, and 404s an unknown account', async () => {
    await enableShowcase();
    const own = await createUserPost(bia);
    await publishUser(bia, own.id);

    const page = await request('GET', '/public/authors/bia');
    expect(page.status).toBe(200);
    expect(page.data).toMatchObject({
      owner: { username: 'bia' },
      biography: null,
      links: [],
      theme: null,
      stories: [],
    });

    expect((await request('GET', '/public/authors/nobody')).status).toBe(404);
  });

  it('does not link a password-protected referenced story', async () => {
    await enableShowcase();
    await db.insert(storyShowcaseEntries).values({
      storyId,
      ownerUserId: ana.userId,
      visibility: 'password',
    });
    const own = await createUserPost(ana, { referencedStoryId: storyId });
    await publishUser(ana, own.id);

    const timeline = await request<NewsPostDetail[]>('GET', '/public/timeline');
    expect(timeline.data[0].referencedStory).toMatchObject({ storyId, linkable: false });
  });

  it('links a public adults-only referenced story for an adult viewer', async () => {
    await enableShowcase();
    await db.update(stories).set({ isNsfw: true }).where(eq(stories.id, storyId));
    await db.insert(storyShowcaseEntries).values({
      storyId,
      ownerUserId: ana.userId,
      visibility: 'public',
    });
    const own = await createUserPost(ana, { referencedStoryId: storyId });
    await publishUser(ana, own.id);

    await db
      .update(users)
      .set({ isAdultVerified: true, showNsfw: true })
      .where(eq(users.id, bia.userId));
    const timeline = await request<NewsPostDetail[]>('GET', '/public/timeline', {
      token: bia.token,
    });
    expect(timeline.data[0].referencedStory).toMatchObject({ storyId, linkable: true });
  });
});

describe('timeline favorites and filters', () => {
  const favoriteAuthor = (username: string, favorite: boolean, token = bia.token) =>
    request('PUT', '/public/timeline-favorites/author', { token, body: { username, favorite } });
  const favoriteStory = (id: string, favorite: boolean, token = bia.token) =>
    request('PUT', '/public/timeline-favorites/story', { token, body: { storyId: id, favorite } });

  it('sets author and story favorites absolutely, lists them and refuses anonymous writes', async () => {
    expect((await request('GET', '/public/timeline-favorites')).status).toBe(401);
    expect(
      (
        await request('PUT', '/public/timeline-favorites/author', {
          body: { username: 'ana', favorite: true },
        })
      ).status,
    ).toBe(401);

    const set = await favoriteAuthor('ana', true);
    expect(set.status).toBe(200);
    expect(set.data).toEqual({ favorited: true });
    // Setting again changes nothing: the port-on-sign-in path leans on this.
    expect((await favoriteAuthor('ana', true)).data).toEqual({ favorited: true });
    expect((await favoriteStory(storyId, true)).data).toEqual({ favorited: true });

    const list = await request('GET', '/public/timeline-favorites', { token: bia.token });
    expect(list.status).toBe(200);
    expect(list.data.authors).toEqual([
      { username: 'ana', tag: expect.any(String), userId: expect.any(String) },
    ]);
    expect(list.data.stories).toEqual([{ storyId, title: expect.any(String) }]);

    // Another account's list is its own.
    const anaList = await request('GET', '/public/timeline-favorites', { token: ana.token });
    expect(anaList.data).toEqual({ authors: [], stories: [], posts: [] });

    expect((await favoriteAuthor('ana', false)).data).toEqual({ favorited: false });
    const after = await request('GET', '/public/timeline-favorites', { token: bia.token });
    expect(after.data.authors).toEqual([]);
    expect(after.data.stories).toHaveLength(1);
  });

  it('answers 404 favouriting what is not there, and accepts removing it', async () => {
    expect((await favoriteAuthor('nobody', true)).status).toBe(404);
    expect((await favoriteAuthor('nobody', false)).data).toEqual({ favorited: false });
    expect((await favoriteStory('no-such-story', true)).status).toBe(404);
    expect((await favoriteStory('no-such-story', false)).data).toEqual({ favorited: false });
    expect(
      (
        await request('PUT', '/public/timeline-favorites/author', {
          token: bia.token,
          body: { username: 'ana' },
        })
      ).status,
    ).toBe(422);
  });

  it('filters the timeline by author or marked story, case-insensitively, with the filtered total', async () => {
    const withStory = await createUserPost(ana, { referencedStoryId: storyId });
    await publishUser(ana, withStory.id);
    const plain = await createUserPost(ana);
    await publishUser(ana, plain.id);
    const biaPost = await createUserPost(bia);
    await publishUser(bia, biaPost.id);

    const byAuthor = await request<NewsPostDetail[]>('GET', '/public/timeline?authors=ANA');
    expect(byAuthor.data.map((post) => post.id).sort()).toEqual([plain.id, withStory.id].sort());
    expect(byAuthor.headers.get('x-total-count')).toBe('2');

    const byStory = await request<NewsPostDetail[]>('GET', `/public/timeline?stories=${storyId}`);
    expect(byStory.data.map((post) => post.id)).toEqual([withStory.id]);
    expect(byStory.headers.get('x-total-count')).toBe('1');

    const either = await request<NewsPostDetail[]>(
      'GET',
      `/public/timeline?authors=bia&stories=${storyId}`,
    );
    expect(either.data.map((post) => post.id).sort()).toEqual([biaPost.id, withStory.id].sort());
    expect(either.headers.get('x-total-count')).toBe('2');
  });

  it('narrows to the viewer\u2019s favorites only, per account, and to nothing for anonymous', async () => {
    const withStory = await createUserPost(ana, { referencedStoryId: storyId });
    await publishUser(ana, withStory.id);
    const plain = await createUserPost(ana);
    await publishUser(ana, plain.id);
    const biaPost = await createUserPost(bia);
    await publishUser(bia, biaPost.id);

    await favoriteAuthor('ana', true);
    await favoriteStory(storyId, true, ana.token);

    const biaFeed = await request<NewsPostDetail[]>('GET', '/public/timeline?favoritesOnly=true', {
      token: bia.token,
    });
    expect(biaFeed.data.map((post) => post.id).sort()).toEqual([plain.id, withStory.id].sort());
    expect(biaFeed.headers.get('x-total-count')).toBe('2');

    const anaFeed = await request<NewsPostDetail[]>('GET', '/public/timeline?favoritesOnly=true', {
      token: ana.token,
    });
    expect(anaFeed.data.map((post) => post.id)).toEqual([withStory.id]);

    const anonymous = await request<NewsPostDetail[]>('GET', '/public/timeline?favoritesOnly=true');
    expect(anonymous.data).toEqual([]);
    expect(anonymous.headers.get('x-total-count')).toBe('0');

    await favoriteAuthor('ana', false);
    const cleared = await request<NewsPostDetail[]>('GET', '/public/timeline?favoritesOnly=true', {
      token: bia.token,
    });
    expect(cleared.data).toEqual([]);
  });

  const favoritePost = (postId: string, favorite: boolean, token?: string) =>
    request('PUT', '/public/timeline-favorites/post', {
      token,
      body: { postId, favorite },
    });

  it('sets one post favorite absolutely, lists it by title and refuses anonymous or unseen posts', async () => {
    const published = await createUserPost(ana);
    await publishUser(ana, published.id);
    const draft = await createUserPost(ana);

    expect((await favoritePost(published.id, true)).status).toBe(401);

    expect((await favoritePost(published.id, true, bia.token)).data).toEqual({ favorited: true });
    expect((await favoritePost(published.id, true, bia.token)).data).toEqual({ favorited: true });

    const list = await request('GET', '/public/timeline-favorites', { token: bia.token });
    expect(list.data.posts).toEqual([{ postId: published.id, title: 'Ana writes' }]);

    // A draft is not visible to anyone else, so it cannot be favorited either.
    expect((await favoritePost(draft.id, true, bia.token)).status).toBe(404);
    expect((await favoritePost('no-such-post', true, bia.token)).status).toBe(404);
    expect((await favoritePost('no-such-post', false, bia.token)).data).toEqual({
      favorited: false,
    });

    expect((await favoritePost(published.id, false, bia.token)).data).toEqual({ favorited: false });
    const after = await request('GET', '/public/timeline-favorites', { token: bia.token });
    expect(after.data.posts).toEqual([]);
  });

  it('filters by named posts and carries a favorited post into favorites-only', async () => {
    const first = await createUserPost(ana);
    await publishUser(ana, first.id);
    const second = await createUserPost(ana);
    await publishUser(ana, second.id);
    const biaPost = await createUserPost(bia);
    await publishUser(bia, biaPost.id);

    const byPosts = await request<NewsPostDetail[]>(
      'GET',
      `/public/timeline?posts=${first.id},${biaPost.id}`,
    );
    expect(byPosts.data.map((post) => post.id).sort()).toEqual([biaPost.id, first.id].sort());
    expect(byPosts.headers.get('x-total-count')).toBe('2');

    await favoritePost(second.id, true, bia.token);
    const favoritesOnly = await request<NewsPostDetail[]>(
      'GET',
      '/public/timeline?favoritesOnly=true',
      { token: bia.token },
    );
    expect(favoritesOnly.data.map((post) => post.id)).toEqual([second.id]);
    expect(favoritesOnly.headers.get('x-total-count')).toBe('1');
  });
});

describe('the posts login requirement', () => {
  const requireLogin = (required: boolean) =>
    request('PUT', '/admin/showcase-settings', {
      token: admin.token,
      body: { isNewsTimelineLoginRequired: required },
    });

  it('answers 401 to anonymous readers on every post surface, and serves signed-in ones', async () => {
    await enableShowcase();
    const own = await createUserPost(ana, {
      attachments: [{ hash: PNG_HASH, mimeType: 'image/png', sizeBytes: 0, sortOrder: 0 }],
    });
    const form = new FormData();
    form.append('file', new File([Buffer.from(PNG_BYTES)], 'news.png', { type: 'image/png' }));
    form.append('mimeType', 'image/png');
    await request('POST', `/user/news-posts/${own.id}/blobs/${PNG_HASH}`, {
      token: ana.token,
      body: form,
    });
    await publishUser(ana, own.id);
    const official = await createOfficial();
    await publishOfficial(official.id);

    await requireLogin(true);

    for (const path of [
      '/public/news',
      `/public/news/${official.id}`,
      '/public/timeline',
      `/public/timeline/${own.id}`,
      '/public/authors/ana/posts',
      `/public/news-posts/${own.id}/media/${PNG_HASH}`,
    ]) {
      expect((await request('GET', path)).status, path).toBe(401);
    }
    // The author page itself (stories) stays public: only its posts are gated.
    expect((await request('GET', '/public/authors/ana')).status).toBe(200);
    expect((await request('GET', '/public/news', { token: bia.token })).status).toBe(200);
    expect(
      (
        await request('GET', `/public/news-posts/${own.id}/media/${PNG_HASH}`, {
          token: bia.token,
        })
      ).status,
    ).toBe(200);

    await requireLogin(false);
    expect((await request('GET', '/public/news')).status).toBe(200);
    expect((await request('GET', `/public/timeline/${own.id}`)).status).toBe(200);
  });
});

describe('favourites totals', () => {
  const setCountsPublic = (open: boolean) =>
    request('PUT', '/admin/showcase-settings', {
      token: admin.token,
      body: { isFavoriteCountsPublic: open },
    });
  const favoritePost = (id: string, token = bia.token) =>
    request('PUT', '/public/timeline-favorites/post', {
      token,
      body: { postId: id, favorite: true },
    });
  const favoriteAuthor = (username: string, token = bia.token) =>
    request('PUT', '/public/timeline-favorites/author', {
      token,
      body: { username, favorite: true },
    });
  const favoriteStory = (id: string, token = bia.token) =>
    request('PUT', '/public/timeline-favorites/story', {
      token,
      body: { storyId: id, favorite: true },
    });

  async function publishStory(): Promise<void> {
    await enableShowcase();
    const stored = await db.query.stories.findFirst({
      where: (row, { eq: eqId }) => eqId(row.id, storyId),
    });
    const { status } = await request('POST', `/stories/${storyId}/publications`, {
      token: ana.token,
      body: { operationVersion: stored!.lastOperationVersion },
    });
    expect(status).toBe(200);
  }

  it('shows a post total only to its author while the counts are private, and to everyone once opened', async () => {
    const own = await createUserPost(ana);
    await publishUser(ana, own.id);
    expect((await favoritePost(own.id)).status).toBe(200);

    const anonymous = await request<NewsPostDetail[]>('GET', '/public/timeline');
    expect(anonymous.data[0].favoritesCount).toBeUndefined();
    const other = await request<NewsPostDetail[]>('GET', '/public/timeline', { token: bia.token });
    expect(other.data[0].favoritesCount).toBeUndefined();
    const author = await request<NewsPostDetail[]>('GET', '/public/timeline', {
      token: ana.token,
    });
    expect(author.data[0].favoritesCount).toBe(1);
    const detail = await request<NewsPostDetail>('GET', `/public/timeline/${own.id}`, {
      token: ana.token,
    });
    expect(detail.data.favoritesCount).toBe(1);

    await setCountsPublic(true);
    const opened = await request<NewsPostDetail[]>('GET', '/public/timeline');
    expect(opened.data[0].favoritesCount).toBe(1);
  });

  it('never favourites an official News post, and carries no total on one', async () => {
    const official = await createOfficial();
    await publishOfficial(official.id);

    // News has no favourite star by design: the API refuses to add one, like a missing post.
    const added = await request('PUT', '/public/timeline-favorites/post', {
      token: bia.token,
      body: { postId: official.id, favorite: true },
    });
    expect(added.status).toBe(404);

    // Removing one always works (and is a quiet no-op when there is nothing to remove).
    const removed = await request('PUT', '/public/timeline-favorites/post', {
      token: bia.token,
      body: { postId: official.id, favorite: false },
    });
    expect(removed.status).toBe(200);
    expect(removed.data).toMatchObject({ favorited: false });

    // Even with the counts opened up, an official summary carries no total - not even a zero.
    await setCountsPublic(true);
    const news = await request<NewsPostDetail[]>('GET', '/public/news');
    expect(news.data.find((item) => item.id === official.id)?.favoritesCount).toBeUndefined();
    const favorites = await request('GET', '/public/timeline-favorites', { token: bia.token });
    expect(favorites.data.posts).toEqual([]);
  });

  it('shows a story total on its card and page only to its owner while private', async () => {
    await publishStory();
    expect((await favoriteStory(storyId)).status).toBe(200);

    const other = await request('GET', '/public/stories', { token: bia.token });
    expect(other.data[0].favoritesCount).toBeUndefined();
    const owner = await request('GET', '/public/stories', { token: ana.token });
    expect(owner.data[0].favoritesCount).toBe(1);
    const page = await request('GET', `/public/stories/${storyId}`, { token: ana.token });
    expect(page.data.favoritesCount).toBe(1);
    const stranger = await request('GET', `/public/stories/${storyId}`, { token: bia.token });
    expect(stranger.data.favoritesCount).toBeUndefined();

    await setCountsPublic(true);
    const opened = await request('GET', '/public/stories');
    expect(opened.data[0].favoritesCount).toBe(1);
  });

  it('shows an author total on the directory card and the author page only to the author while private', async () => {
    await enableShowcase();
    const own = await createUserPost(ana);
    await publishUser(ana, own.id);
    expect((await favoriteAuthor('ana')).status).toBe(200);

    const other = await request('GET', '/public/authors', { token: bia.token });
    expect(
      other.data.find((card: { owner: { username: string } }) => card.owner.username === 'ana')
        ?.favoritesCount,
    ).toBeUndefined();
    const ownCard = await request('GET', '/public/authors', { token: ana.token });
    expect(
      ownCard.data.find((card: { owner: { username: string } }) => card.owner.username === 'ana')
        ?.favoritesCount,
    ).toBe(1);

    const page = await request('GET', '/public/authors/ana', { token: ana.token });
    expect(page.data.favoritesCount).toBe(1);
    const stranger = await request('GET', '/public/authors/ana', { token: bia.token });
    expect(stranger.data.favoritesCount).toBeUndefined();

    await setCountsPublic(true);
    const opened = await request('GET', '/public/authors/ana');
    expect(opened.data.favoritesCount).toBe(1);
  });
});
