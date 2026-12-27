import { expect, test, type APIRequestContext } from '@playwright/test';
import { collectProblems, dismissTour, enterFirstTime } from './support/app';
import {
  createOfficialPost,
  enablePublicSite,
  ensurePostsAllowed,
  listPublic,
  loginApi,
  openNewsFeed,
  openTimelineComposer,
  registerApi,
  ROOT_PASSWORD,
  ROOT_USERNAME,
  setFavoriteCountsPublic,
  showTimelineTab,
} from './support/news';
import {
  acknowledge,
  createAndOpenStory,
  EXPECTED_BEFORE_SIGN_IN,
  sendStoryToServer,
  shown,
  signIn,
} from './support/online';

/**
 * Favourites totals end to end, in a real browser against a real server: two fans star an
 * author's post, their story and the author; the author sees the exact totals everywhere
 * (feed, story, author page), a signed-in fan and a guest see no total at all while the
 * counts are private; the admin then opens the counts and the same totals appear to guests
 * in the app and on the showcase cards; one fan unstars the post and every surface drops to
 * the new total. The server's official News post is the control: by design it cannot be
 * favourited at all (the API refuses it) and its landing card carries no total.
 */

test.setTimeout(600_000);

let adminToken = '';

test.beforeAll(async ({ request, baseURL }) => {
  expect(baseURL).toBeTruthy();
  const root = await loginApi(request, baseURL!, ROOT_USERNAME, ROOT_PASSWORD);
  adminToken = root.accessToken;
  await enablePublicSite(request, baseURL!, adminToken);
  await ensurePostsAllowed(request, baseURL!, adminToken);
  await setFavoriteCountsPublic(request, baseURL!, adminToken, false);
});

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** One absolute favourites switch, as the clients send it. */
async function setFavorite(
  request: APIRequestContext,
  origin: string,
  kind: 'post' | 'story' | 'author',
  body: Record<string, unknown>,
  token: string,
  favorite: boolean,
) {
  const response = await request.put(`${origin}/api/public/timeline-favorites/${kind}`, {
    headers: bearer(token),
    data: { ...body, favorite },
  });
  expect(response.ok(), `setting the ${kind} favourite`).toBeTruthy();
}

test('favourites totals show only to their owner until the host opens them', async ({
  baseURL,
  browser,
  request,
}) => {
  expect(baseURL).toBeTruthy();
  const origin = new URL(baseURL!).origin;
  const suffix = Date.now().toString(36);
  const authorName = `counter-${suffix}`;
  const fanOneName = `fanone-${suffix}`;
  const fanTwoName = `fantwo-${suffix}`;
  const author = await registerApi(request, baseURL!, authorName);
  const fan1 = await registerApi(request, baseURL!, fanOneName);
  const fan2 = await registerApi(request, baseURL!, fanTwoName);

  const officialTitle = `Counted announcement ${suffix}`;
  const officialPostId = await createOfficialPost(
    request,
    baseURL!,
    adminToken,
    officialTitle,
    'Written by an administrator, counted by fans.',
  );

  // The author, in a browser of their own: a story sent to the server and a post marking it,
  // written the way a person writes them (the moves the News journey drives).
  const authorContext = await browser.newContext();
  const authorPage = await authorContext.newPage();
  const authorProblems = collectProblems(authorPage, EXPECTED_BEFORE_SIGN_IN);
  await enterFirstTime(authorPage, 'Counter');
  await signIn(authorPage, authorName);
  await acknowledge(authorPage);
  await createAndOpenStory(authorPage, 'Counted Story');
  await sendStoryToServer(authorPage, origin);
  await openTimelineComposer(authorPage);
  await authorPage.getByTestId('news-editor-title').fill('Counted teaser');
  await authorPage.getByTestId('news-editor-body').fill('Something is coming in Counted Story.');
  await expect(authorPage.getByTestId('news-editor-story-select')).toBeEnabled({
    timeout: 60_000,
  });
  await authorPage.getByTestId('news-editor-story-select').click();
  const storyOption = authorPage
    .locator('[data-testid^="multiselect-option-"]')
    .filter({ hasText: 'Counted Story' });
  await expect(storyOption).toBeVisible({ timeout: 60_000 });
  await storyOption.click();
  await authorPage.getByTestId('news-editor-publish').click();
  await expect(authorPage.getByText('Counted teaser').first()).toBeVisible({ timeout: 60_000 });

  const timeline = await listPublic(request, baseURL!, '/api/public/timeline');
  const mine = timeline.items.find((item) => item.title === 'Counted teaser');
  expect(mine, 'the author post on the public timeline').toBeTruthy();
  const postId = mine!.id;
  const detailResponse = await request.get(`${origin}/api/public/timeline/${postId}`);
  const detailBody = (await detailResponse.json()) as {
    referencedStory: { storyId: string };
  };
  const storyId = detailBody.referencedStory.storyId;

  // The story's private copy becomes a public publication, so it has a page and a card.
  const storyExport = await request.get(`${origin}/api/stories/${storyId}/export`, {
    headers: bearer(author.accessToken),
  });
  expect(storyExport.ok(), 'reading the story export version').toBeTruthy();
  const { serverLastOperationVersion } = (await storyExport.json()) as {
    serverLastOperationVersion: number;
  };
  const publication = await request.post(`${origin}/api/stories/${storyId}/publications`, {
    headers: bearer(author.accessToken),
    data: { operationVersion: serverLastOperationVersion, visibility: 'public' },
  });
  expect(publication.ok(), 'publishing the story').toBeTruthy();

  // Both fans star everything a star exists for: the post, the story and the author.
  for (const fan of [fan1, fan2]) {
    await setFavorite(request, origin, 'post', { postId }, fan.accessToken, true);
    await setFavorite(request, origin, 'story', { storyId }, fan.accessToken, true);
    await setFavorite(request, origin, 'author', { username: authorName }, fan.accessToken, true);
  }

  // The official News post has no favourite star by design: even asked directly, the API
  // refuses to add one.
  const officialFavorite = await request.put(`${origin}/api/public/timeline-favorites/post`, {
    headers: bearer(fan1.accessToken),
    data: { postId: officialPostId, favorite: true },
  });
  expect(officialFavorite.status()).toBe(404);

  // The server's own word, as the owner reads it: the totals are 2 before any browser looks.
  const ownerView = await request.get(`${origin}/api/public/timeline/${postId}`, {
    headers: bearer(author.accessToken),
  });
  expect(((await ownerView.json()) as { favoritesCount?: number }).favoritesCount).toBe(2);

  // Phase one: counts are private. The author sees 2 on the post, the story and themself;
  // a fan and a guest see the same rows with no total at all. The author left the feed while
  // the fans starred (the publish flow ends there) and comes back to it now: re-entering the
  // feed is what re-reads the totals.
  await authorPage.getByTestId('drawer-item-ShowcaseDrawer').click();
  await dismissTour(authorPage);
  await openNewsFeed(authorPage);
  await showTimelineTab(authorPage);
  const authorRow = authorPage.getByTestId(`news-post-${postId}`);
  await expect(authorRow).toBeVisible({ timeout: 60_000 });
  await expect(authorRow).toContainText('★ 2');

  await authorPage.getByTestId('drawer-item-ShowcaseDrawer').click();
  await dismissTour(authorPage);
  await authorPage.getByTestId('showcase-tab-stories').click();
  await dismissTour(authorPage);
  const storyRow = authorPage.getByTestId(`showcase-story-${storyId}`);
  await expect(storyRow).toBeVisible({ timeout: 60_000 });
  await expect(storyRow).toContainText('★ 2');

  await authorPage.getByRole('tab', { name: 'Authors', exact: true }).click();
  await dismissTour(authorPage);
  await authorPage.getByRole('button', { name: authorName, exact: true }).click();
  await dismissTour(authorPage);
  await expect(shown(authorPage, '★ 2')).toBeVisible({ timeout: 60_000 });

  const fanContext = await browser.newContext();
  const fanPage = await fanContext.newPage();
  const fanProblems = collectProblems(fanPage, EXPECTED_BEFORE_SIGN_IN);
  await enterFirstTime(fanPage, 'Fan');
  await signIn(fanPage, fanOneName);
  await acknowledge(fanPage);
  await openNewsFeed(fanPage);
  await showTimelineTab(fanPage);
  const fanRow = fanPage.getByTestId(`news-post-${postId}`);
  await expect(fanRow).toBeVisible({ timeout: 60_000 });
  await expect(fanRow).not.toContainText('★');
  await fanRow.click();
  const fanDetail = fanPage.getByTestId('showcase-post');
  await expect(fanDetail).toBeVisible({ timeout: 60_000 });
  await expect(fanDetail).not.toContainText('★ 2');

  const guestContext = await browser.newContext();
  const guestPage = await guestContext.newPage();
  const guestProblems = collectProblems(guestPage, EXPECTED_BEFORE_SIGN_IN);
  await enterFirstTime(guestPage, 'Guest');
  await openNewsFeed(guestPage);
  await showTimelineTab(guestPage);
  const guestRow = guestPage.getByTestId(`news-post-${postId}`);
  await expect(guestRow).toBeVisible({ timeout: 60_000 });
  await expect(guestRow).not.toContainText('★');

  // Phase two: the host opens the counts. The guest's feed, the showcase cards and the
  // landing's News all carry the same 2 now, with nobody signed in anywhere.
  await setFavoriteCountsPublic(request, baseURL!, adminToken, true);

  await guestPage.reload();
  await openNewsFeed(guestPage);
  await showTimelineTab(guestPage);
  await expect(guestPage.getByTestId(`news-post-${postId}`)).toContainText('★ 2', {
    timeout: 60_000,
  });

  await guestPage.goto(`${origin}/showcase/timeline`);
  const showcasePostCard = guestPage.locator('.post-card', { hasText: 'Counted teaser' });
  await expect(showcasePostCard.locator('.favorite-count')).toContainText('★ 2', {
    timeout: 60_000,
  });
  await guestPage.goto(`${origin}/showcase/stories`);
  const showcaseStoryCard = guestPage.locator('.story-card', { hasText: 'Counted Story' });
  await expect(showcaseStoryCard.locator('.favorite-count')).toContainText('★ 2', {
    timeout: 60_000,
  });
  await guestPage.goto(`${origin}/showcase/authors`);
  const showcaseAuthorCard = guestPage.locator('.author-card', { hasText: authorName });
  await expect(showcaseAuthorCard.locator('.favorite-count')).toContainText('★ 2', {
    timeout: 60_000,
  });

  // The landing's official News card carries no total: News is never favourited.
  await guestPage.goto(`${origin}/news`);
  const landingCard = guestPage.locator('.news-card', { hasText: officialTitle });
  await expect(landingCard).toBeVisible({ timeout: 60_000 });
  await expect(landingCard.locator('.news-favorites-count')).toHaveCount(0);

  // Phase three: one fan unstars the post. The total follows everywhere it is read - the
  // author's API word and the anonymous showcase card agree on 1, while the author total
  // (still starred by both) stays 2.
  await setFavorite(request, origin, 'post', { postId }, fan2.accessToken, false);
  const afterUnstar = await request.get(`${origin}/api/public/timeline/${postId}`, {
    headers: bearer(author.accessToken),
  });
  expect(((await afterUnstar.json()) as { favoritesCount?: number }).favoritesCount).toBe(1);
  const authorsResponse = await request.get(`${origin}/api/public/authors`, {
    headers: bearer(author.accessToken),
  });
  const authorCards = (await authorsResponse.json()) as {
    owner: { username: string };
    favoritesCount?: number;
  }[];
  expect(authorCards.find((card) => card.owner.username === authorName)?.favoritesCount).toBe(2);

  await guestPage.goto(`${origin}/showcase/timeline`);
  await expect(
    guestPage.locator('.post-card', { hasText: 'Counted teaser' }).locator('.favorite-count'),
  ).toContainText('★ 1', { timeout: 60_000 });

  await authorContext.close();
  await fanContext.close();
  await guestContext.close();
  expect(authorProblems).toEqual([]);
  expect(fanProblems).toEqual([]);
  expect(guestProblems).toEqual([]);
});
