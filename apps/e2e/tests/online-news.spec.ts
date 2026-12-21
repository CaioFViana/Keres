import { expect, test } from '@playwright/test';
import { collectProblems, enterFirstTime } from './support/app';
import {
  createOfficialPost,
  createAuthorPost,
  enablePublicSite,
  ensurePostsAllowed,
  listPublic,
  loginApi,
  openMyPosts,
  openNewsFeed,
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

  await openMyPosts(page, origin);
  await expect(page.getByTestId('news-my-new')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('news-my-new').click();
  await page.getByTestId('news-editor-title').fill('Teaser of Teaser Story');
  await page.getByTestId('news-editor-body').fill('Something is coming in Teaser Story.');
  // The story choices load with the editor; the chip is the editor's own testID namespace, which
  // no stacked screen behind shares - a text search alone finds those copies first.
  const storyChip = page
    .locator('[data-testid^="news-editor-story-"]')
    .filter({ hasText: 'Teaser Story' });
  await expect(storyChip).toBeVisible({ timeout: 60_000 });
  await storyChip.click();
  await page.getByTestId('news-editor-publish').click();

  // Back on My posts, published.
  await expect(page.getByText('Teaser of Teaser Story').first()).toBeVisible({ timeout: 60_000 });
  await expect(shown(page, 'Published')).toBeVisible();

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

test('favouriting an author, a story and a post straight from the Timeline', async ({
  baseURL,
  page,
  request,
}) => {
  const suffix = Date.now().toString(36);
  const username = `fan-${suffix}`;
  const origin = new URL(baseURL ?? '').origin;
  const problems = collectProblems(page, EXPECTED_BEFORE_SIGN_IN);

  // Another author's post, so favorites-only has something to hide.
  const other = await registerApi(request, baseURL!, `other-${suffix}`);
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
  await openMyPosts(page, origin);
  await page.getByTestId('news-my-new').click();
  await page.getByTestId('news-editor-title').fill('Teaser of Favourite Story');
  await page.getByTestId('news-editor-body').fill('Something is coming in Favourite Story.');
  const storyChip = page
    .locator('[data-testid^="news-editor-story-"]')
    .filter({ hasText: 'Favourite Story' });
  await expect(storyChip).toBeVisible({ timeout: 60_000 });
  await storyChip.click();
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
  const readFavorites = async () => {
    const response = await request.get(`${origin}/api/public/timeline-favorites`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.ok()).toBeTruthy();
    return (await response.json()) as {
      authors: { username: string }[];
      stories: { storyId: string }[];
      posts: { postId: string }[];
    };
  };

  await openNewsFeed(page);
  await showTimelineTab(page);
  await expect(page.getByTestId(`news-post-${postId}`)).toBeVisible({ timeout: 60_000 });

  const star = (kind: 'author' | 'story' | 'post') =>
    page.getByTestId(`news-favorite-${kind}-${postId}`);

  await star('author').click();
  await expect
    .poll(async () => (await readFavorites()).authors.some((a) => a.username === username))
    .toBeTruthy();

  await star('story').click();
  await expect
    .poll(async () => (await readFavorites()).stories.some((s) => s.storyId === storyId))
    .toBeTruthy();

  await star('post').click();
  await expect
    .poll(async () => (await readFavorites()).posts.some((p) => p.postId === postId))
    .toBeTruthy();

  // Favorites only: the unrelated post goes away, the favourited one stays.
  await page.getByTestId('list-filters-button').click();
  await page.getByTestId('news-filter-favorites-only').click();
  await page.getByTestId('news-filters-done').click();
  await expect(page.getByText('Unrelated post')).toHaveCount(0);
  await expect(page.getByTestId(`news-post-${postId}`)).toBeVisible();

  // Unfavouriting the post alone removes just it; author and story stay favourited.
  await star('post').click();
  await expect.poll(async () => (await readFavorites()).posts).toEqual([]);
  const remaining = await readFavorites();
  expect(remaining.authors).toHaveLength(1);
  expect(remaining.stories).toHaveLength(1);

  // Favorites only off again: the unrelated post is back.
  await page.getByTestId('list-filters-button').click();
  await page.getByTestId('news-filter-favorites-only').click();
  await page.getByTestId('news-filters-done').click();
  await expect(page.getByText('Unrelated post')).toBeVisible({ timeout: 60_000 });

  expect(problems).toEqual([]);
});
