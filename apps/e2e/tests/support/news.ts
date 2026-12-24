import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { dismissTour } from './app';
import { PASSWORD } from './online';

/** The moves of the News and Timeline journeys: the server's own posts, an author's, and the reactions on them. */

/** The root admin `api-server.ts` reconciles at boot; it switches the public site on for these journeys. */
export const ROOT_USERNAME = 'root';
export const ROOT_PASSWORD = PASSWORD;

interface SessionTokens {
  accessToken: string;
  userId: string;
}

async function tokensOf(response: {
  ok(): boolean;
  json(): Promise<unknown>;
}): Promise<SessionTokens> {
  expect(response.ok(), 'the auth call should succeed').toBeTruthy();
  const body = (await response.json()) as SessionTokens;
  return { accessToken: body.accessToken, userId: body.userId };
}

/** Signs in over the API (the admin the journeys act as, or an account a journey created). */
export async function loginApi(
  request: APIRequestContext,
  baseURL: string,
  username: string,
  password: string = PASSWORD,
): Promise<SessionTokens> {
  return tokensOf(
    await request.post(`${originOf(baseURL)}/api/auth/login`, { data: { username, password } }),
  );
}

/** Registers an account over the API and returns its session: no recovery-code screen to drive. */
export async function registerApi(
  request: APIRequestContext,
  baseURL: string,
  username: string,
  password: string = PASSWORD,
): Promise<SessionTokens> {
  return tokensOf(
    await request.post(`${originOf(baseURL)}/api/auth/register`, { data: { username, password } }),
  );
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
}

/** The API's own address: Playwright's baseURL points at the hosted client under `/client`. */
function originOf(baseURL: string): string {
  return new URL(baseURL).origin;
}

/**
 * Turns the showcase and the landing on - the switches every post journey reads through. Posts
 * do not require a sign-in here: these journeys read the feeds as visitors, and the
 * login-gated journey turns the requirement on itself.
 */
export async function enablePublicSite(
  request: APIRequestContext,
  baseURL: string,
  adminToken: string,
) {
  const response = await request.put(`${originOf(baseURL)}/api/admin/showcase-settings`, {
    headers: auth(adminToken),
    data: { isShowcaseEnabled: true, isLandingEnabled: true, isNewsTimelineLoginRequired: false },
  });
  expect(response.ok(), 'enabling the public site').toBeTruthy();
}

/** Opens (or closes) the favourites totals to every viewer: the switch the counts journey flips. */
export async function setFavoriteCountsPublic(
  request: APIRequestContext,
  baseURL: string,
  adminToken: string,
  open: boolean,
) {
  const response = await request.put(`${originOf(baseURL)}/api/admin/showcase-settings`, {
    headers: auth(adminToken),
    data: { isFavoriteCountsPublic: open },
  });
  expect(response.ok(), 'setting favourites counts visibility').toBeTruthy();
}

/** Guarantees the default plan lets an author publish with images (a quota of 0 would forbid it). */
export async function ensurePostsAllowed(
  request: APIRequestContext,
  baseURL: string,
  adminToken: string,
) {
  const list = await request.get(`${originOf(baseURL)}/api/admin/tiers`, {
    headers: auth(adminToken),
  });
  expect(list.ok(), 'listing the tiers').toBeTruthy();
  const tiers = (await list.json()) as {
    id: string;
    isDefault: boolean;
    maxNewsPostsPerDay: number | null;
    maxNewsImagesPerPost: number | null;
  }[];
  const fallback = tiers.find((tier) => tier.isDefault) ?? tiers[0];
  const raises: Record<string, number> = {};
  if (fallback?.maxNewsPostsPerDay === 0) raises.maxNewsPostsPerDay = 10;
  if (fallback?.maxNewsImagesPerPost === 0) raises.maxNewsImagesPerPost = 4;
  if (fallback && Object.keys(raises).length > 0) {
    const response = await request.put(`${originOf(baseURL)}/api/admin/tiers/${fallback.id}`, {
      headers: auth(adminToken),
      data: raises,
    });
    expect(response.ok(), 'raising the default post quota').toBeTruthy();
  }
}

/** Writes and publishes the server's official post, as an admin in the panel would. */
export async function createOfficialPost(
  request: APIRequestContext,
  baseURL: string,
  adminToken: string,
  title: string,
  body: string,
): Promise<string> {
  const created = await request.post(`${originOf(baseURL)}/api/admin/news-posts`, {
    headers: auth(adminToken),
    data: { title, body, isNsfw: false, referencedStoryId: null, attachments: [] },
  });
  expect(created.ok(), 'creating the official post').toBeTruthy();
  const post = (await created.json()) as { id: string };
  const published = await request.post(
    `${originOf(baseURL)}/api/admin/news-posts/${post.id}/publish`,
    {
      headers: auth(adminToken),
    },
  );
  expect(published.ok(), 'publishing the official post').toBeTruthy();
  return post.id;
}

/** Writes an author's own post over the API, as the app's editor does, and publishes it on ask. */
export async function createAuthorPost(
  request: APIRequestContext,
  baseURL: string,
  authorToken: string,
  title: string,
  body: string,
  publish: boolean,
): Promise<string> {
  const created = await request.post(`${originOf(baseURL)}/api/user/news-posts`, {
    headers: auth(authorToken),
    data: { title, body, isNsfw: false, referencedStoryId: null, attachments: [] },
  });
  expect(created.ok(), 'creating the author post').toBeTruthy();
  const post = (await created.json()) as { id: string };
  if (publish) {
    const published = await request.post(
      `${originOf(baseURL)}/api/user/news-posts/${post.id}/publish`,
      {
        headers: auth(authorToken),
      },
    );
    expect(published.ok(), 'publishing the author post').toBeTruthy();
  }
  return post.id;
}

/** One public feed page, with the total the header carries. */
export async function listPublic(
  request: APIRequestContext,
  baseURL: string,
  path: string,
  token?: string,
): Promise<{ items: { id: string; title: string }[]; total: number }> {
  const response = await request.get(`${originOf(baseURL)}${path}`, {
    headers: token ? auth(token) : undefined,
  });
  expect(response.ok(), `reading ${path}`).toBeTruthy();
  const items = (await response.json()) as { id: string; title: string }[];
  return { items, total: Number(response.headers()['x-total-count'] ?? items.length) };
}

/** Opens the Timeline drawer entry: every readable server's Timeline, aggregated, is its root. */
export async function openNewsFeed(page: Page) {
  await page.getByTestId('drawer-item-TimelineDrawer').click();
  await dismissTour(page);
}

/**
 * Opens the post composer the way a person does: out of a story if inside one, into the Timeline,
 * and through the `+` in its header (offered only signed in to a server, on the Timeline tab).
 */
export async function openTimelineComposer(page: Page) {
  const exitStory = page.getByTestId('drawer-item-StorySelection');
  if (await exitStory.isVisible().catch(() => false)) {
    await exitStory.click();
    await dismissTour(page);
  }
  await openNewsFeed(page);
  await showTimelineTab(page);
  await page.getByRole('button', { name: 'New post' }).click();
  await dismissTour(page);
}

/** The Timeline tab of the open feed (the authors' posts); the News tab is the officials'. */
export async function showTimelineTab(page: Page) {
  await page.getByTestId('showcase-tab-timeline').click();
  await dismissTour(page);
}

/** The News tab of the open feed: the server administrators' official posts. */
export async function showNewsTab(page: Page) {
  await page.getByTestId('showcase-tab-news').click();
  await dismissTour(page);
}
