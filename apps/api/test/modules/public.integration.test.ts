import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { showcaseSettings, storyPublications } from '@/db/schema';
import { SHOWCASE_SETTINGS_SINGLETON_ID } from '@/db/schema/tables/showcaseSettings';
import { showcaseService } from '@/services/showcase/ShowcaseService';
import { newId, registerUser, request, type TestUser, uploadTestStory } from '@test/helpers/app';
import { installBunShim } from '@test/helpers/bunShim';
import { promoteToAdmin, truncateAll } from '@test/helpers/database';

// Packaging a publication writes the .zip through the local blob backend, which uses `Bun.write`.
installBunShim();

let ana: TestUser;

async function enableShowcase(enabled = true): Promise<void> {
  await db
    .insert(showcaseSettings)
    .values({ id: SHOWCASE_SETTINGS_SINGLETON_ID, isShowcaseEnabled: enabled })
    .onConflictDoUpdate({ target: showcaseSettings.id, set: { isShowcaseEnabled: enabled } });
}

async function publishedStory(token: string, title = 'A Queda') {
  const story = await uploadTestStory(token, title);
  const stored = await db.query.stories.findFirst({
    where: (stories, { eq }) => eq(stories.id, story.id),
  });
  const { data: publication } = await request('POST', `/stories/${story.id}/publications`, {
    token,
    body: { operationVersion: stored!.lastOperationVersion },
  });
  return { story, publication };
}

beforeEach(async () => {
  await truncateAll();
  ana = await registerUser('ana');
  await enableShowcase();
});

describe('GET /public/config', () => {
  it('answers even while the showcase is disabled', async () => {
    await enableShowcase(false);
    const { status, data } = await request('GET', '/public/config');
    expect(status).toBe(200);
    expect(data.showcaseEnabled).toBe(false);
  });

  it('reports an enabled showcase', async () => {
    const { data } = await request('GET', '/public/config');
    expect(data.showcaseEnabled).toBe(true);
  });

  it('says whether the landing page is on, so the showcase knows if there is a way back to it', async () => {
    expect((await request('GET', '/public/config')).data.landingEnabled).toBe(false);

    await db
      .insert(showcaseSettings)
      .values({
        id: SHOWCASE_SETTINGS_SINGLETON_ID,
        isShowcaseEnabled: true,
        isLandingEnabled: true,
      })
      .onConflictDoUpdate({ target: showcaseSettings.id, set: { isLandingEnabled: true } });

    expect((await request('GET', '/public/config')).data.landingEnabled).toBe(true);
  });

  it('advertises client-compiled uploads', async () => {
    const { data } = await request('GET', '/public/config');
    expect(data.compiledUpload).toBe(true);
  });

  it('advertises News and Timeline posts', async () => {
    const { data } = await request('GET', '/public/config');
    expect(data.newsPosts).toBe(true);
  });

  it('says whether posts require a sign-in, on by default', async () => {
    const { data } = await request('GET', '/public/config');
    expect(data.newsTimelineLoginRequired).toBe(true);
  });

  it('says whether a new person must sign in or register first, and follows the admin setting', async () => {
    const before = await request('GET', '/public/config');
    expect(before.status).toBe(200);
    expect(before.data.requireAccountOnboarding).toBe(false);

    const admin = await registerUser('root');
    await promoteToAdmin(admin.userId);
    const put = await request('PUT', '/admin/api/registration-settings', {
      token: admin.token,
      body: { requireAccountOnboarding: true },
    });
    expect(put.status).toBe(200);

    const after = await request('GET', '/public/config');
    expect(after.data.requireAccountOnboarding).toBe(true);
  });
});

describe('GET /public/stories', () => {
  it('lists a published story with its owner and latest version, with no session', async () => {
    const { story } = await publishedStory(ana.token, 'A Queda');

    const { status, data } = await request('GET', '/public/stories');
    expect(status).toBe(200);
    expect(data).toHaveLength(1);
    expect(data[0].storyId).toBe(story.id);
    expect(data[0].snapshot.title).toBe('A Queda');
    expect(data[0].owner.username).toBe('ana');
    expect(data[0].versionCount).toBe(1);
    // No user id in the anonymous payload.
    expect(JSON.stringify(data)).not.toContain(ana.userId);
  });

  it('omits stories that were never published', async () => {
    await uploadTestStory(ana.token, 'X');
    const { data } = await request('GET', '/public/stories');
    expect(data).toEqual([]);
  });

  it('omits password-protected stories', async () => {
    const { story } = await publishedStory(ana.token);
    await request('PUT', `/stories/${story.id}/showcase`, {
      token: ana.token,
      body: { visibility: 'password', password: 'hunter2' },
    });

    const { data } = await request('GET', '/public/stories');
    expect(data).toEqual([]);
  });

  it('answers 304 to a matching If-None-Match', async () => {
    await publishedStory(ana.token);

    const first = await request('GET', '/public/stories');
    const etag = first.headers.get('etag');
    expect(etag).toBeTruthy();

    const second = await request('GET', '/public/stories', {
      headers: { 'if-none-match': etag! },
    });
    expect(second.status).toBe(304);
  });

  it('404s while the showcase is disabled', async () => {
    await publishedStory(ana.token);
    await enableShowcase(false);

    const { status } = await request('GET', '/public/stories');
    expect(status).toBe(404);
  });

  it('skips a listing entry whose versions are all gone', async () => {
    const { story } = await publishedStory(ana.token);
    await db.delete(storyPublications).where(eq(storyPublications.storyId, story.id));

    const { status, data } = await request('GET', '/public/stories');

    expect(status).toBe(200);
    expect(data).toEqual([]);
  });
});

describe('GET /public/stories/:storyId', () => {
  it('serves the detail of a public story', async () => {
    const { story, publication } = await publishedStory(ana.token);

    const { status, data } = await request('GET', `/public/stories/${story.id}`);
    expect(status).toBe(200);
    expect(data.snapshot.title).toBe('A Queda');
    expect(data.versions).toHaveLength(1);
    expect(data.versions[0].id).toBe(publication.id);
  });

  it('404s for a story that does not exist', async () => {
    const { status } = await request('GET', '/public/stories/01ARZ3NDEKTSV4RRFFQ69G5FAV');
    expect(status).toBe(404);
  });

  it('404s the detail of a listing entry whose versions are all gone', async () => {
    const { story } = await publishedStory(ana.token);
    await db.delete(storyPublications).where(eq(storyPublications.storyId, story.id));

    const { status } = await request('GET', `/public/stories/${story.id}`);

    expect(status).toBe(404);
  });

  it('answers null for the detail of a story that was never listed', async () => {
    // The route checks the entry before calling, so only a direct call reaches this branch.
    await expect(showcaseService.getStoryDetail(newId(), false)).resolves.toBeNull();
  });

  it('reveals nothing at all about a password-protected story', async () => {
    const { story } = await publishedStory(ana.token, 'Segredo');
    await request('PUT', `/stories/${story.id}/showcase`, {
      token: ana.token,
      body: { visibility: 'password', password: 'hunter2' },
    });

    const { status, data } = await request('GET', `/public/stories/${story.id}`);
    expect(status).toBe(200);
    expect(data).toEqual({ storyId: story.id, protected: true });
    expect(JSON.stringify(data)).not.toContain('Segredo');
  });
});

describe('POST /public/stories/:storyId/unlock', () => {
  async function protectedStory(password = 'hunter2') {
    const { story, publication } = await publishedStory(ana.token, 'Segredo');
    await request('PUT', `/stories/${story.id}/showcase`, {
      token: ana.token,
      body: { visibility: 'password', password },
    });
    return { story, publication };
  }

  it('returns a token that opens the story detail', async () => {
    const { story } = await protectedStory();

    const unlocked = await request('POST', `/public/stories/${story.id}/unlock`, {
      body: { password: 'hunter2' },
    });
    expect(unlocked.status).toBe(200);
    expect(unlocked.data.token).toBeTruthy();

    const detail = await request('GET', `/public/stories/${story.id}`, {
      headers: { authorization: `Showcase ${unlocked.data.token}` },
    });
    expect(detail.data.snapshot.title).toBe('Segredo');
  });

  it('gives the same answer for a wrong password and a story that does not exist', async () => {
    const { story } = await protectedStory();

    const wrong = await request('POST', `/public/stories/${story.id}/unlock`, {
      body: { password: 'nope' },
    });
    const missing = await request('POST', '/public/stories/01ARZ3NDEKTSV4RRFFQ69G5FAV/unlock', {
      body: { password: 'nope' },
    });

    expect(wrong.status).toBe(401);
    expect(missing.status).toBe(401);
    expect(wrong.data.message).toBe(missing.data.message);
  });

  it('does not accept a token minted for another story', async () => {
    const first = await protectedStory();
    const second = await publishedStory(ana.token, 'Outra');
    await request('PUT', `/stories/${second.story.id}/showcase`, {
      token: ana.token,
      body: { visibility: 'password', password: 'outra-senha' },
    });

    const unlocked = await request('POST', `/public/stories/${first.story.id}/unlock`, {
      body: { password: 'hunter2' },
    });

    const detail = await request('GET', `/public/stories/${second.story.id}`, {
      headers: { authorization: `Showcase ${unlocked.data.token}` },
    });
    expect(detail.data).toEqual({ storyId: second.story.id, protected: true });
  });

  it('stops answering after too many attempts', async () => {
    const { story } = await protectedStory();

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 7; attempt++) {
      const { status } = await request('POST', `/public/stories/${story.id}/unlock`, {
        body: { password: 'nope' },
      });
      statuses.push(status);
    }

    expect(statuses).toContain(429);
  });
});

describe('GET /public/stories/:storyId/publications/:publicationId/download', () => {
  it('serves the package of a public story', async () => {
    const { story, publication } = await publishedStory(ana.token);

    const { status, headers } = await request(
      'GET',
      `/public/stories/${story.id}/publications/${publication.id}/download`,
    );
    expect(status).toBe(200);
    expect(headers.get('content-type')).toContain('application/zip');
    expect(headers.get('content-disposition')).toContain('.zip');
  });

  it('404s for a publication that belongs to another story', async () => {
    const first = await publishedStory(ana.token, 'Uma');
    const second = await publishedStory(ana.token, 'Outra');

    const { status } = await request(
      'GET',
      `/public/stories/${first.story.id}/publications/${second.publication.id}/download`,
    );
    expect(status).toBe(404);
  });

  it('refuses an unauthenticated download of a protected story', async () => {
    const { story, publication } = await publishedStory(ana.token);
    await request('PUT', `/stories/${story.id}/showcase`, {
      token: ana.token,
      body: { visibility: 'password', password: 'hunter2' },
    });

    const { status } = await request(
      'GET',
      `/public/stories/${story.id}/publications/${publication.id}/download`,
    );
    expect(status).toBe(404);
  });

  it('hands a public story a plain link and a protected one a tokenised link', async () => {
    const open = await publishedStory(ana.token, 'Aberta');
    const openLink = await request(
      'POST',
      `/public/stories/${open.story.id}/publications/${open.publication.id}/download-url`,
    );
    expect(openLink.data.url).not.toContain('access=');

    const closed = await publishedStory(ana.token, 'Fechada');
    await request('PUT', `/stories/${closed.story.id}/showcase`, {
      token: ana.token,
      body: { visibility: 'password', password: 'hunter2' },
    });
    const unlocked = await request('POST', `/public/stories/${closed.story.id}/unlock`, {
      body: { password: 'hunter2' },
    });
    const closedLink = await request(
      'POST',
      `/public/stories/${closed.story.id}/publications/${closed.publication.id}/download-url`,
      { headers: { authorization: `Showcase ${unlocked.data.token}` } },
    );
    expect(closedLink.data.url).toContain('access=');

    // E esse link realmente abre o download.
    const download = await request('GET', closedLink.data.url);
    expect(download.status).toBe(200);
  });

  it('404s a download for a story that was never published', async () => {
    const story = await uploadTestStory(ana.token);

    const { status } = await request(
      'GET',
      `/public/stories/${story.id}/publications/${newId()}/download`,
    );

    expect(status).toBe(404);
  });

  it('falls back to a generic filename when the title has nothing sluggable', async () => {
    const { story, publication } = await publishedStory(ana.token, '!!!');

    const { status, headers } = await request(
      'GET',
      `/public/stories/${story.id}/publications/${publication.id}/download`,
    );

    expect(status).toBe(200);
    expect(headers.get('content-disposition')).toContain('story-');
  });

  it('404s a download link for a story that was never published', async () => {
    const story = await uploadTestStory(ana.token);

    const { status } = await request(
      'POST',
      `/public/stories/${story.id}/publications/${newId()}/download-url`,
    );

    expect(status).toBe(404);
  });

  it('404s a download link for a version that was never published', async () => {
    const { story } = await publishedStory(ana.token);

    const { status } = await request(
      'POST',
      `/public/stories/${story.id}/publications/${newId()}/download-url`,
    );

    expect(status).toBe(404);
  });

  it('404s a download link for a protected story without its token', async () => {
    const { story, publication } = await publishedStory(ana.token);
    await request('PUT', `/stories/${story.id}/showcase`, {
      token: ana.token,
      body: { visibility: 'password', password: 'hunter2' },
    });

    const { status } = await request(
      'POST',
      `/public/stories/${story.id}/publications/${publication.id}/download-url`,
    );

    expect(status).toBe(404);
  });
});
