import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AdminNewsPost, NewsPostDetail, OwnNewsPost } from '@keres/shared';
import { db } from '@/db';
import { newsPosts, stories, tiers, users } from '@/db/schema';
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

  it('answers while the showcase is off, as long as the landing is on', async () => {
    await enableLanding();
    const post = await createOfficial();
    await publishOfficial(post.id);

    const { status } = await request('GET', '/public/news');
    expect(status).toBe(200);
    const detail = await request('GET', `/public/news/${post.id}`);
    expect(detail.status).toBe(200);
  });

  it('answers 404 with both surfaces off', async () => {
    const { status } = await request('GET', '/public/news');
    expect(status).toBe(404);
  });

  it('does not bump publishedAt on edit, only marks the post edited', async () => {
    const post = await createOfficial();
    const published = await publishOfficial(post.id);
    const publishedAt = published.data.publishedAt!;
    // The badge has a two-second clock tolerance; an edit made in the same instant is not one.
    await new Promise((resolve) => setTimeout(resolve, 2100));

    const edited = await request<OwnNewsPost>('PUT', `/admin/news-posts/${post.id}`, {
      token: admin.token,
      body: { title: 'Server news', body: 'Now with a correction.' },
    });

    expect(edited.data.publishedAt).toBe(publishedAt);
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
  it('refuses publication while the showcase is off, then publishes once it is on', async () => {
    const own = await createUserPost(ana);

    const refused = await publishUser(ana, own.id);
    expect(refused.status).toBe(409);

    await enableShowcase();
    const published = await publishUser(ana, own.id);
    expect(published.status).toBe(200);
    expect(published.data.status).toBe('published');

    const timeline = await request<NewsPostDetail[]>('GET', '/public/timeline');
    expect(timeline.data.map((post) => post.id)).toEqual([own.id]);
    expect(timeline.data[0].kind).toBe('user');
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
