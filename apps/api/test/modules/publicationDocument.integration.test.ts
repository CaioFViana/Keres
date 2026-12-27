import { extractStoryDocument } from '@keres/shared/manuscript/export';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db';
import { chapters, choices, scenes, showcaseSettings } from '@/db/schema';
import { SHOWCASE_SETTINGS_SINGLETON_ID } from '@/db/schema/tables/showcaseSettings';
import { publicationStorageService } from '@/services/publication/PublicationStorageService';
import { newId, registerUser, request, type TestUser, uploadTestStory } from '@test/helpers/app';
import { installBunShim } from '@test/helpers/bunShim';
import { truncateAll } from '@test/helpers/database';

// Packaging a publication writes the .zip through the local blob backend, which uses `Bun.write`.
installBunShim();

let ana: TestUser;

async function enableShowcase(): Promise<void> {
  await db
    .insert(showcaseSettings)
    .values({ id: SHOWCASE_SETTINGS_SINGLETON_ID, isShowcaseEnabled: true })
    .onConflictDoUpdate({ target: showcaseSettings.id, set: { isShowcaseEnabled: true } });
}

async function publish(
  token: string,
  storyId: string,
  extra: Record<string, unknown> = {},
  labelMode = 'both',
) {
  const stored = await db.query.stories.findFirst({
    where: (stories, { eq: equals }) => equals(stories.id, storyId),
  });
  return request('POST', `/stories/${storyId}/publications`, {
    token,
    body: { operationVersion: stored!.lastOperationVersion, labelMode, ...extra },
  });
}

async function seedLinear(storyId: string): Promise<void> {
  const chapterId = newId();
  await db.insert(chapters).values({ id: chapterId, storyId, name: 'One', index: 1 });
  await db
    .insert(scenes)
    .values([{ id: newId(), storyId, chapterId, name: 'Filed', index: 1, body: 'Filed body.' }]);
}

/** A start, an ending, and one way between them. */
async function seedBranching(storyId: string): Promise<void> {
  const first = newId();
  const second = newId();
  await db.insert(scenes).values([
    {
      id: first,
      storyId,
      chapterId: null,
      name: 'Start',
      index: 1,
      body: 'Start body.',
      isStart: true,
    },
    { id: second, storyId, chapterId: null, name: 'End', index: 2, body: 'End body.' },
  ]);
  await db
    .insert(choices)
    .values({ id: newId(), storyId, sceneId: first, nextSceneId: second, text: 'Go on' });
}

async function protect(token: string, storyId: string, password = 'hunter2') {
  await request('PUT', `/stories/${storyId}/showcase`, {
    token,
    body: { visibility: 'password', password },
  });
}

beforeEach(async () => {
  await truncateAll();
  ana = await registerUser('ana');
  await enableShowcase();
});

describe('publishing with a compiled story document', () => {
  it('stores the document beside the package and records its size', async () => {
    const story = await uploadTestStory(ana.token, 'Branches', 'branching');
    await seedBranching(story.id);

    const { status, data } = await publish(ana.token, story.id, {
      document: { includeSceneNames: true, language: 'en' },
    });

    expect(status).toBe(200);
    expect(data.documentByteSize).toBeGreaterThan(0);
    expect(data.readerByteSize).toBeNull();
    const blob = await publicationStorageService.readDocument(story.id, data.id);
    expect(blob).not.toBeNull();
    const bytes = new Uint8Array(await (blob as Blob).arrayBuffer());
    const { document } = await extractStoryDocument(bytes, 'test.zip');
    expect(document.kind).toBe('branching');
    expect(document.title).toBe('Branches');
    const texts = document.scenes.flatMap((scene) =>
      scene.blocks.flatMap((block) =>
        block.kind === 'page' ? [] : block.spans.map((span) => span.text),
      ),
    );
    expect(texts.join(' ')).toContain('Start body.');
    expect(texts.join(' ')).toContain('End body.');
  });

  it('publishes a linear story document too', async () => {
    const story = await uploadTestStory(ana.token);
    await seedLinear(story.id);

    const { status, data } = await publish(ana.token, story.id, { document: {} });

    expect(status).toBe(200);
    expect(data.documentByteSize).toBeGreaterThan(0);
    const blob = await publicationStorageService.readDocument(story.id, data.id);
    const bytes = new Uint8Array(await (blob as Blob).arrayBuffer());
    const { document } = await extractStoryDocument(bytes, 'test.zip');
    expect(document.kind).toBe('linear');
    expect(document.chapters).toEqual([{ id: expect.any(String), name: 'One', number: 1 }]);
  });

  it('leaves the document out unless asked', async () => {
    const story = await uploadTestStory(ana.token);
    await seedLinear(story.id);

    const { data } = await publish(ana.token, story.id);

    expect(data.documentByteSize).toBeNull();
    expect(await publicationStorageService.readDocument(story.id, data.id)).toBeNull();
  });
});

describe('document metadata on public versions', () => {
  it('lists the document on each version, and null when there is none', async () => {
    const withDocument = await uploadTestStory(ana.token, 'Com Documento');
    await seedLinear(withDocument.id);
    const { data: publication } = await publish(ana.token, withDocument.id, { document: {} });
    const without = await uploadTestStory(ana.token, 'Sem Documento');
    await publish(ana.token, without.id);

    const detail = await request('GET', `/public/stories/${withDocument.id}`);
    expect(detail.data.versions[0].document).toEqual({ byteSize: publication.documentByteSize });
    const other = await request('GET', `/public/stories/${without.id}`);
    expect(other.data.versions[0].document).toBeNull();
  });
});

describe('GET /public/stories/:storyId/publications/:publicationId/document', () => {
  it('serves the document zip, immutably cached', async () => {
    const story = await uploadTestStory(ana.token, 'A Queda');
    await seedLinear(story.id);
    const { data: publication } = await publish(ana.token, story.id, { document: {} });

    const { status, headers } = await request(
      'GET',
      `/public/stories/${story.id}/publications/${publication.id}/document`,
    );

    expect(status).toBe(200);
    expect(headers.get('content-type')).toContain('application/zip');
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('cache-control')).toContain('immutable');
  });

  it('404s for a version published without a document, or never published', async () => {
    const story = await uploadTestStory(ana.token);
    await seedLinear(story.id);
    const { data: publication } = await publish(ana.token, story.id);

    const none = await request(
      'GET',
      `/public/stories/${story.id}/publications/${publication.id}/document`,
    );
    const ghost = await request(
      'GET',
      `/public/stories/${story.id}/publications/${newId()}/document`,
    );

    expect(none.status).toBe(404);
    expect(ghost.status).toBe(404);
  });

  it('refuses a protected story without its token, and keeps it out of shared caches', async () => {
    const story = await uploadTestStory(ana.token, 'Segredo');
    await seedLinear(story.id);
    const { data: publication } = await publish(ana.token, story.id, { document: {} });
    await protect(ana.token, story.id);

    const refused = await request(
      'GET',
      `/public/stories/${story.id}/publications/${publication.id}/document`,
    );
    expect(refused.status).toBe(404);

    const unlocked = await request('POST', `/public/stories/${story.id}/unlock`, {
      body: { password: 'hunter2' },
    });
    const link = await request(
      'POST',
      `/public/stories/${story.id}/publications/${publication.id}/document/url`,
      { headers: { authorization: `Showcase ${unlocked.data.token}` } },
    );
    expect(link.data.url).toContain('access=');
    const page = await request('GET', link.data.url);
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toContain('no-store');
  });
});
