import { expect, test } from '@playwright/test';
import { collectProblems, dismissTour, enterFirstTime } from './support/app';
import {
  createOfficialPost,
  createAuthorPost,
  enablePublicSite,
  ensurePostsAllowed,
  listPublic,
  loginApi,
  openNewsFeed,
  openTimelineComposer,
  ROOT_PASSWORD,
  ROOT_USERNAME,
  registerApi,
  showNewsTab,
  showTimelineTab,
} from './support/news';
import {
  acknowledge,
  createAccount,
  createAndOpenStory,
  EXPECTED_BEFORE_SIGN_IN,
  sendStoryToServer,
  shown,
  signIn,
} from './support/online';

/**
 * News and Timeline against a real server: an author writes a teaser from the app (marking their
 * own story), readers meet it in the Timeline and on the author's page, reactions toggle and
 * switch, the administrators' official post is the server's News on the landing, the showcase
 * and in the app, and a draft is nobody's post until it is published. The public site is switched
 * on by the reconciled root admin (`api-server.ts`), as the operator of a server would.
 */

test.setTimeout(300_000);

let adminToken = '';

test.beforeAll(async ({ request, baseURL }) => {
  expect(baseURL).toBeTruthy();
  const root = await loginApi(request, baseURL!, ROOT_USERNAME, ROOT_PASSWORD);
  adminToken = root.accessToken;
  await enablePublicSite(request, baseURL!, adminToken);
  await ensurePostsAllowed(request, baseURL!, adminToken);
});

test('an author writes a teaser from the app, marking their story, and readers find it in the Timeline', async ({
  baseURL,
  page,
}) => {
  const username = `author-${Date.now().toString(36)}`;
  const origin = new URL(baseURL ?? '').origin;
  const problems = collectProblems(page, EXPECTED_BEFORE_SIGN_IN);

  await enterFirstTime(page, 'Ana the author');
  await createAccount(page, username);
  await createAndOpenStory(page, 'Teaser Story');
  await sendStoryToServer(page, origin);

  await openTimelineComposer(page);
  await page.getByTestId('news-editor-title').fill('Teaser of Teaser Story');
  await page.getByTestId('news-editor-body').fill('Something is coming in Teaser Story.');
  // The story choices load with the editor (the select stays disabled until they do); its modal
  // options carry the editor's own testIDs, which no stacked screen behind shares - a text
  // search alone finds those copies first.
  await expect(page.getByTestId('news-editor-story-select')).toBeEnabled({ timeout: 60_000 });
  await page.getByTestId('news-editor-story-select').click();
  const storyOption = page
    .locator('[data-testid^="multiselect-option-"]')
    .filter({ hasText: 'Teaser Story' });
  await expect(storyOption).toBeVisible({ timeout: 60_000 });
  await storyOption.click();
  await page.getByTestId('news-editor-publish').click();

  // Back on the Timeline, published and already in the feed.
  await expect(page.getByText('Teaser of Teaser Story').first()).toBeVisible({ timeout: 60_000 });

  // The News tab holds only the officials; the author's post lives in the Timeline.
  await openNewsFeed(page);
  await expect(page.getByTestId('news-count')).toBeVisible({ timeout: 60_000 });
  await showNewsTab(page);
  await expect(shown(page, 'Teaser of Teaser Story')).toHaveCount(0);
  await showTimelineTab(page);
  await expect(shown(page, 'Teaser of Teaser Story')).toBeVisible({ timeout: 60_000 });

  // Opened, the teaser carries its body and the story it marks.
  await shown(page, 'Teaser of Teaser Story').click();
  const opened = page.getByTestId('showcase-post');
  await expect(opened.getByText('Something is coming in Teaser Story.')).toBeVisible({
    timeout: 60_000,
  });
  await expect(opened.getByText('Story: Teaser Story')).toBeVisible();

  expect(problems).toEqual([]);
});

test('reactions toggle off again and switch emote, on a second device', async ({
  baseURL,
  page: deviceA,
  request,
}) => {
  const suffix = Date.now().toString(36);
  const author = await registerApi(request, baseURL!, `writer-${suffix}`);
  const reactor = `reader-${suffix}`;
  await registerApi(request, baseURL!, reactor);
  const postId = await createAuthorPost(
    request,
    baseURL!,
    author.accessToken,
    'React to me',
    'A post asking for reactions.',
    true,
  );

  const origin = new URL(baseURL ?? '').origin;
  const problemsA = collectProblems(deviceA, EXPECTED_BEFORE_SIGN_IN);
  await enterFirstTime(deviceA, 'Reader');
  await signIn(deviceA, reactor);
  await acknowledge(deviceA);

  await openNewsFeed(deviceA);
  await showTimelineTab(deviceA);
  await deviceA.getByText('React to me').first().click();

  const openedPost = deviceA.getByTestId('showcase-post');
  const fire = openedPost.getByTestId('news-reaction-fire');
  await expect(fire).toBeVisible({ timeout: 60_000 });
  await fire.click();
  await expect(fire).toContainText('1');

  // The same emote again removes the reaction.
  await fire.click();
  await expect(fire).toContainText('0');

  // Another emote takes its place, and the server agrees when asked directly.
  await openedPost.getByTestId('news-reaction-love').click();
  await expect(openedPost.getByTestId('news-reaction-love')).toContainText('1');
  const counted = await request.get(`${origin}/api/public/timeline/${postId}`, {
    headers: { Authorization: `Bearer ${author.accessToken}` },
  });
  expect(counted.ok()).toBeTruthy();
  const body = (await counted.json()) as {
    reactions: { counts: Record<string, number>; total: number };
  };
  expect(body.reactions.counts.love).toBe(1);
  expect(body.reactions.counts.fire ?? 0).toBe(0);
  expect(body.reactions.total).toBe(1);

  expect(problemsA).toEqual([]);
});

test('an official post is the server’s News in the app, on the landing and in the showcase', async ({
  baseURL,
  page,
  request,
}) => {
  const origin = new URL(baseURL ?? '').origin;
  const title = `Server announcement ${Date.now().toString(36)}`;
  const postId = await createOfficialPost(
    request,
    baseURL!,
    adminToken,
    title,
    'This announcement was written by an administrator.',
  );

  const problems = collectProblems(page, EXPECTED_BEFORE_SIGN_IN);
  await enterFirstTime(page, 'Visitor');
  await openNewsFeed(page);
  await showNewsTab(page);
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Admin', { exact: true }).first()).toBeVisible();
  await showTimelineTab(page);
  await expect(page.getByText(title)).toHaveCount(0);

  // The landing's own blog page, served by the same API at its root.
  await page.goto(`${origin}/news`);
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 60_000 });
  await page.getByText(title).first().click();
  await expect(page.getByText('This announcement was written by an administrator.')).toBeVisible({
    timeout: 60_000,
  });
  await expect(page).toHaveURL(new RegExp(`/news/${postId}$`));

  // The showcase's News, with a signed-in reader reacting there.
  const reactorName = `showcase-reader-${Date.now().toString(36)}`;
  await registerApi(request, baseURL!, reactorName);
  await page.goto(`${origin}/showcase/news`);
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByPlaceholder('Username').fill(reactorName);
  await dialog.getByPlaceholder('Password').fill(ROOT_PASSWORD);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });
  const fire = page.getByRole('button', { name: 'Fire', exact: true }).first();
  await fire.click();
  await expect(fire).toContainText('1', { timeout: 30_000 });

  expect(problems).toEqual([]);
});

test('a draft is nobody’s post until it is published, and a deleted post is gone', async ({
  baseURL,
  request,
}) => {
  const origin = new URL(baseURL ?? '').origin;
  const username = `drafter-${Date.now().toString(36)}`;
  const author = await registerApi(request, baseURL!, username);
  const title = `Draft or gone ${Date.now().toString(36)}`;

  const draftId = await createAuthorPost(
    request,
    baseURL!,
    author.accessToken,
    title,
    'Not yet for anyone.',
    false,
  );

  // The author sees their draft; the public feeds do not.
  const mine = await request.get(`${origin}/api/user/news-posts`, {
    headers: { Authorization: `Bearer ${author.accessToken}` },
  });
  expect(mine.ok()).toBeTruthy();
  const mineBody = (await mine.json()) as { items: { id: string; status: string }[] };
  expect(
    mineBody.items.some((post) => post.id === draftId && post.status === 'draft'),
  ).toBeTruthy();

  const timeline = await listPublic(request, baseURL!, '/api/public/timeline');
  expect(timeline.items.some((post) => post.id === draftId)).toBeFalsy();
  const byAuthor = await listPublic(
    request,
    baseURL!,
    `/api/public/authors/${encodeURIComponent(username)}/posts`,
  );
  expect(byAuthor.items.some((post) => post.id === draftId)).toBeFalsy();

  // Nobody reacts to a draft.
  const reaction = await request.put(`${origin}/api/public/news-posts/${draftId}/reaction`, {
    headers: { Authorization: `Bearer ${author.accessToken}` },
    data: { reaction: 'like' },
  });
  expect(reaction.status()).toBe(404);

  // Published, it is everyone's; deleted, it is gone again - detail included.
  const publish = await request.post(`${origin}/api/user/news-posts/${draftId}/publish`, {
    headers: { Authorization: `Bearer ${author.accessToken}` },
  });
  expect(publish.ok()).toBeTruthy();
  const afterPublish = await listPublic(request, baseURL!, '/api/public/timeline');
  expect(afterPublish.items.some((post) => post.id === draftId)).toBeTruthy();

  const removed = await request.delete(`${origin}/api/user/news-posts/${draftId}`, {
    headers: { Authorization: `Bearer ${author.accessToken}` },
  });
  expect(removed.ok()).toBeTruthy();
  const afterDelete = await listPublic(request, baseURL!, '/api/public/timeline');
  expect(afterDelete.items.some((post) => post.id === draftId)).toBeFalsy();
  const detail = await request.get(`${origin}/api/public/timeline/${draftId}`);
  expect(detail.status()).toBe(404);
});

test('favouriting the post on the Timeline, its story and its author on their own pages', async ({
  baseURL,
  page,
  request,
}) => {
  const suffix = Date.now().toString(36);
  const username = `fan-${suffix}`;
  const origin = new URL(baseURL ?? '').origin;
  const problems = collectProblems(page, EXPECTED_BEFORE_SIGN_IN);

  // Another author's post, so favorites-only has something to hide.
  const otherUsername = `other-${suffix}`;
  const other = await registerApi(request, baseURL!, otherUsername);
  await createAuthorPost(
    request,
    baseURL!,
    other.accessToken,
    'Unrelated post',
    'Not favourited.',
    true,
  );

  // The author's own teaser, written in the app and marking their story.
  await enterFirstTime(page, 'Ana the fan');
  await createAccount(page, username);
  await createAndOpenStory(page, 'Favourite Story');
  await sendStoryToServer(page, origin);
  await openTimelineComposer(page);
  await page.getByTestId('news-editor-title').fill('Teaser of Favourite Story');
  await page.getByTestId('news-editor-body').fill('Something is coming in Favourite Story.');
  await expect(page.getByTestId('news-editor-story-select')).toBeEnabled({ timeout: 60_000 });
  await page.getByTestId('news-editor-story-select').click();
  const storyOption = page
    .locator('[data-testid^="multiselect-option-"]')
    .filter({ hasText: 'Favourite Story' });
  await expect(storyOption).toBeVisible({ timeout: 60_000 });
  await storyOption.click();
  await page.getByTestId('news-editor-publish').click();
  await expect(page.getByText('Teaser of Favourite Story').first()).toBeVisible({
    timeout: 60_000,
  });

  const timeline = await listPublic(request, baseURL!, '/api/public/timeline');
  const mine = timeline.items.find((item) => item.title === 'Teaser of Favourite Story');
  expect(mine).toBeTruthy();
  const postId = mine!.id;
  const detail = await request.get(`${origin}/api/public/timeline/${postId}`);
  expect(detail.ok()).toBeTruthy();
  const detailBody = (await detail.json()) as { referencedStory: { storyId: string } };
  const storyId = detailBody.referencedStory.storyId;

  // The server's own word on what this account favourited, asked after every star.
  const token = (await loginApi(request, baseURL!, username, ROOT_PASSWORD)).accessToken;

  // The sent story is only the author's private copy until published: put its publication on
  // the showcase (public), so the story has a page of its own to be favourited from.
  const fanHeaders = { Authorization: `Bearer ${token}` };
  const storyExport = await request.get(`${origin}/api/stories/${storyId}/export`, {
    headers: fanHeaders,
  });
  expect(storyExport.ok(), 'reading the story export version').toBeTruthy();
  const { serverLastOperationVersion } = (await storyExport.json()) as {
    serverLastOperationVersion: number;
  };
  const publication = await request.post(`${origin}/api/stories/${storyId}/publications`, {
    headers: fanHeaders,
    data: { operationVersion: serverLastOperationVersion, visibility: 'public' },
  });
  expect(publication.ok(), 'publishing the story').toBeTruthy();
  const readFavorites = async () => {
    const response = await request.get(`${origin}/api/public/timeline-favorites`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.ok()).toBeTruthy();
    return (await response.json()) as {
      authors: { username: string; userId?: string }[];
      stories: { storyId: string }[];
      posts: { postId: string }[];
    };
  };

  await openNewsFeed(page);
  await showTimelineTab(page);
  await expect(page.getByTestId(`news-post-${postId}`)).toBeVisible({ timeout: 60_000 });

  // The card carries only this post's own star: the author is favourited from their own page
  // and the marked story from its page.
  await expect(page.getByTestId(`news-favorite-author-${postId}`)).toHaveCount(0);
  await expect(page.getByTestId(`news-favorite-story-${postId}`)).toHaveCount(0);
  await expect(page.getByTestId(`news-favorite-post-${postId}`)).toBeVisible();

  // The story's own page carries its star - but not for its own author: the fan wrote this
  // story, so no star is offered here. Favourite it through the API instead (the star on
  // somebody else's story page is covered by the unit suites), and prove the read-back.
  await page.getByTestId('drawer-item-ShowcaseDrawer').click();
  await dismissTour(page);
  await page.getByTestId('showcase-tab-stories').click();
  await dismissTour(page);
  await page.getByTestId(`showcase-story-${storyId}`).click();
  await expect(page.getByTestId(`showcase-story-favorite-${storyId}`)).toHaveCount(0);
  const storyFavorite = await request.put(`${origin}/api/public/timeline-favorites/story`, {
    headers: fanHeaders,
    data: { storyId, favorite: true },
  });
  expect(storyFavorite.ok(), 'favouriting the story through the API').toBeTruthy();
  await expect
    .poll(async () => (await readFavorites()).stories.some((s) => s.storyId === storyId))
    .toBeTruthy();

  await openNewsFeed(page);
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await dismissTour(page);

  // The post's own star also stands on its detail page - and no author or story star does.
  await page.getByRole('button', { name: 'Teaser of Favourite Story', exact: true }).click();
  await expect(page.getByTestId('showcase-post')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId(`news-favorite-author-${postId}`)).toHaveCount(0);
  await expect(page.getByTestId(`news-favorite-story-${postId}`)).toHaveCount(0);
  // By accessible name, not testID: the feed copy underneath carries the same testID.
  await page
    .getByRole('button', { name: 'Favorite post Teaser of Favourite Story', exact: true })
    .click();
  await expect
    .poll(async () => (await readFavorites()).posts.some((p) => p.postId === postId))
    .toBeTruthy();

  // By now the feed screen is retained mounted twice in the drawer tree, so its testIDs
  // duplicate; role locators resolve only the copy on screen.
  const feedRow = page.getByRole('button', { name: 'Teaser of Favourite Story', exact: true });
  const unrelatedRow = page.getByRole('button', { name: 'Unrelated post', exact: true });
  const filtersButton = page.getByRole('button', { name: /Filters/ });
  const favoritesOnlySwitch = page.getByRole('switch', { name: 'Favorites only' });
  const filtersDone = page.getByRole('button', { name: 'Show results' });

  await openNewsFeed(page);
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await dismissTour(page);
  await expect(feedRow).toBeVisible({ timeout: 60_000 });

  // Favorites only: the unrelated post goes away, the favourited one stays. Toggling the
  // switch inside the modal must leave the modal itself standing (no redraw away).
  await filtersButton.click();
  await favoritesOnlySwitch.click();
  await expect(filtersDone).toBeVisible();
  await filtersDone.click();
  await expect(unrelatedRow).toHaveCount(0);
  await expect(feedRow).toBeVisible();

  // Unfavouriting the post from its detail page alone removes just it; the story stays.
  // (The detail screen is also retained mounted from the first visit, so its testIDs duplicate;
  // the star's own label - "Remove … from favorites" while favourited - resolves the live one.)
  await feedRow.click();
  const postStar = page.getByRole('button', {
    name: 'Remove Teaser of Favourite Story from favorites',
  });
  await expect(postStar).toBeVisible({ timeout: 60_000 });
  await postStar.click();
  await expect.poll(async () => (await readFavorites()).posts).toEqual([]);

  // Favorites only off again: the unrelated post is back. The retained feed copies make a
  // single switch click unreliable here, so confirm through the chip it drives.
  await openNewsFeed(page);
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await dismissTour(page);
  const favoritesChip = page.getByRole('button', { name: /Favorites only ×/ });
  for (let attempt = 0; attempt < 3; attempt++) {
    if ((await favoritesChip.count()) === 0) break;
    await filtersButton.click();
    await expect(favoritesOnlySwitch).toBeVisible();
    if ((await favoritesOnlySwitch.getAttribute('aria-checked')) === 'true') {
      await favoritesOnlySwitch.click();
    }
    await filtersDone.click();
    await page.waitForTimeout(1_000);
  }
  await expect(favoritesChip).toHaveCount(0);
  await expect(unrelatedRow).toBeVisible({ timeout: 60_000 });

  // Last, the other author's star from their own page's header (the fan's own page offers
  // none - she is its author). Done after the filter segment so favouriting him cannot let
  // his post through "favorites only" above.
  await page.getByTestId('drawer-item-ShowcaseDrawer').click();
  await dismissTour(page);
  await page.getByRole('tab', { name: 'Authors', exact: true }).click();
  await dismissTour(page);
  await page.getByRole('button', { name: otherUsername, exact: true }).click();
  await page.getByTestId(`showcase-author-favorite-${otherUsername}`).click();
  await expect
    .poll(async () => (await readFavorites()).authors.some((a) => a.username === otherUsername))
    .toBeTruthy();
  const remaining = await readFavorites();
  expect(remaining.authors).toHaveLength(1);
  expect(remaining.stories).toHaveLength(1);
  // The account id rides along since the favourites gate: publications and synced stories name
  // their owner by id, so this is what lets a favourited author's works announce (below).
  expect(remaining.authors[0]).toMatchObject({ username: otherUsername, userId: other.userId });

  // The notification probe's own question, asked of the server word for word: at flush time the
  // Timeline probe reads the favourites-only feed, so this list is exactly what may announce —
  // by a favourited author, or marking a favourited story. A third author nobody favourited
  // publishes too, and stays out of it while the unfiltered Timeline carries his post.
  const third = await registerApi(request, baseURL!, `third-${suffix}`);
  await createAuthorPost(
    request,
    baseURL!,
    third.accessToken,
    'Unrelated new post',
    'Nobody favourited this author.',
    true,
  );
  await createAuthorPost(
    request,
    baseURL!,
    other.accessToken,
    'New post by the favourite',
    'A favourited author\u2019s newest post.',
    true,
  );
  const favoritesOnlyFeed = async (token?: string) =>
    listPublic(request, baseURL!, '/api/public/timeline?favoritesOnly=true&limit=50', token);
  await expect
    .poll(async () =>
      (await favoritesOnlyFeed(token)).items.some(
        (post) => post.title === 'New post by the favourite',
      ),
    )
    .toBeTruthy();
  const announced = await favoritesOnlyFeed(token);
  expect(announced.items.some((post) => post.title === 'Unrelated new post')).toBeFalsy();
  // The teaser still announces through its favourited story, though the post itself was
  // unfavourited above.
  expect(announced.items.some((post) => post.title === 'Teaser of Favourite Story')).toBeTruthy();
  // Asked anonymously the same query matches nothing: there is no account whose favourites it
  // could be, which is why the probe only ever asks it signed in (or spell the names out, guest).
  expect((await favoritesOnlyFeed()).items).toHaveLength(0);
  const unfiltered = await listPublic(request, baseURL!, '/api/public/timeline?limit=50');
  expect(unfiltered.items.some((post) => post.title === 'Unrelated new post')).toBeTruthy();

  expect(problems).toEqual([]);
});
