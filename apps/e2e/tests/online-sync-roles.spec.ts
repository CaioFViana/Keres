import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { collectProblems, dismissTour, enterFirstTime } from './support/app';
import {
  acknowledge,
  createAccount,
  createAndOpenStory,
  EXPECTED_BEFORE_SIGN_IN,
  openCharacters,
  openStory,
  PASSWORD,
  sendStoryToServer,
  shown,
} from './support/online';

/**
 * Custom roles through the interface, end to end: the owner defines a role that lets the
 * collaborator write characters but hides tags entirely, hands it over with the invitation,
 * and the real client/server pair enforces it. Then the offline half: the collaborator
 * edits while disconnected, the owner downgrades the role meanwhile, and on reconnect the
 * queued edit is refused (never reaches the owner) and the refreshed snapshot closes the
 * local gate — until the owner grants write again. Setup that has no screen yet (defining
 * and assigning roles) goes through the API the app itself uses; every assertion that
 * matters is what a person sees on a device.
 */

const STORY_TITLE = 'Roles Story';
const EXPECTED_OFFLINE = [
  /net::ERR_INTERNET_DISCONNECTED/,
  /Failed to fetch/,
  /Network Error/i,
  /offline/i,
];

test.setTimeout(600_000);

interface ApiUser {
  userId: string;
  token: string;
}

async function api(
  request: APIRequestContext,
  origin: string,
  method: 'get' | 'post' | 'put',
  path: string,
  token?: string,
  body?: unknown,
): Promise<{ status: number; data: any }> {
  const response = await request[method](`${origin}/api${path}`, {
    data: body,
    headers: {
      // The sync routes gate on the announced protocol; this client speaks 7 (minimum 6).
      'x-keres-sync-protocol': '7',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  return { status: response.status(), data: await response.json().catch(() => ({})) };
}

async function login(
  request: APIRequestContext,
  origin: string,
  username: string,
): Promise<ApiUser> {
  const { status, data } = await api(request, origin, 'post', '/auth/login', undefined, {
    username,
    password: PASSWORD,
  });
  expect(status, `login for ${username}`).toBe(200);
  return { userId: data.userId, token: data.accessToken };
}

async function openTags(page: Page) {
  const item = page.getByTestId('drawer-item-TagsStack');
  if (!(await item.isVisible().catch(() => false))) {
    // Tags live in the collapsed-by-default drawer group.
    await page.getByText('Organize and review').first().click();
  }
  await item.click();
  await dismissTour(page);
}

const READ_ONLY_TEXT = "You only have read access to this story and can't make changes.";

/** Fills the character form and reports which ending the app gave: created, or the read-only refusal. */
async function attemptAddCharacter(page: Page, name: string): Promise<'created' | 'read-only'> {
  await openCharacters(page);
  const empty = page.getByTestId('empty-create-character');
  const add = page.getByLabel('Add', { exact: true }).first();
  if (await empty.isVisible()) await empty.click();
  else if (await add.isVisible().catch(() => false)) await add.click();
  else return 'read-only'; // No create affordance at all: the refreshed snapshot closed the gate.
  await dismissTour(page);
  // Earlier form screens stay mounted in the drawer navigator; the active form is the last match.
  await page.getByPlaceholder('Enter the name').last().fill(name);
  await page.getByRole('button', { name: 'Save Character' }).last().click();
  const created = page.getByText('Character created successfully!');
  // The form surfaces the gate both ways: the read-only sentence on some paths, the generic
  // save failure on others. Either refusal text means the save was rejected.
  const refused = page.getByText(READ_ONLY_TEXT).or(page.getByText('Failed to save Character.'));
  await expect(created.or(refused).first()).toBeVisible({ timeout: 30_000 });
  if (await refused.first().isVisible()) {
    await acknowledge(page).catch(() => undefined);
    return 'read-only';
  }
  await acknowledge(page);
  return 'created';
}

async function addTag(page: Page, name: string) {
  await openTags(page);
  const empty = page.getByTestId('empty-create-tag');
  if (await empty.isVisible()) await empty.click();
  else await page.getByLabel('Add', { exact: true }).click();
  await dismissTour(page);
  await page.getByPlaceholder('Enter the name').fill(name);
  await page.getByRole('button', { name: 'Create Tag' }).click();
  await page.getByText('Tag created successfully!').waitFor();
  await acknowledge(page);
}

/**
 * Discards every pending conflict through the review sheet ("Use the server's version",
 * confirmed) — for a revoked create there is no server row, so this deletes the local one.
 * Sync for the scope stays paused while conflicts are pending, so this is also what lets
 * later cycles (and the re-granted snapshot) flow again.
 */
async function discardAllConflicts(page: Page) {
  await page.getByTestId('drawer-item-MainDashboard').click();
  const banner = page.getByText(/sync conflict\(s\) need review/);
  await expect(banner).toBeVisible({ timeout: 120_000 });
  // Resolve one conflict per sheet visit and re-check the dashboard banner between visits:
  // the sheet briefly renders its empty state while summaries reload.
  for (let round = 0; round < 8; round += 1) {
    await banner.click();
    await expect(page.getByText('Sync conflicts')).toBeVisible({ timeout: 30_000 });
    const quick = page.getByLabel("Use the server's version").first();
    if (await quick.isVisible().catch(() => false)) {
      await quick.click();
    } else {
      // Content conflicts without quick actions open a detail sheet with the same choice.
      const detailChoice = page.getByText("Use the server's version").first();
      if (!(await detailChoice.isVisible().catch(() => false))) {
        await page
          .getByText(/OfflineDenied|StillDenied/)
          .first()
          .click();
      }
      await page.getByText("Use the server's version").first().click();
    }
    await page.getByText('Confirm decision').click();
    await page.getByLabel('Close sync-conflict review').click();
    if (await banner.isHidden().catch(() => false)) return;
  }
  await expect(banner).toBeHidden({ timeout: 30_000 });
}

test('a custom role writes what it may, hides tags, and a revoked offline edit never lands', async ({
  baseURL,
  browser,
  page: deviceA,
  request,
}) => {
  const origin = new URL(baseURL ?? '').origin;
  const ownerName = `owner-${Date.now().toString(36)}`;
  const collabName = `collab-${Date.now().toString(36)}`;
  const problemsA = collectProblems(deviceA, EXPECTED_BEFORE_SIGN_IN);

  const contextB = await browser.newContext({ baseURL, locale: 'en-US' });
  const deviceB = await contextB.newPage();
  const problemsB = collectProblems(deviceB, [...EXPECTED_BEFORE_SIGN_IN, ...EXPECTED_OFFLINE]);
  const deviceBWelcomed = enterFirstTime(deviceB, 'Bia the collaborator');

  // The owner: an account, a story on the server, a tag the role will hide.
  await enterFirstTime(deviceA, 'Ana the owner');
  await createAccount(deviceA, ownerName);
  await createAndOpenStory(deviceA, STORY_TITLE);
  await sendStoryToServer(deviceA, origin);
  await addTag(deviceA, 'HiddenTag');

  await deviceBWelcomed;
  await createAccount(deviceB, collabName);

  const owner = await login(request, origin, ownerName);
  const collab = await login(request, origin, collabName);

  // Friendship, then the role and the invitation that carries it.
  expect(
    (await api(request, origin, 'post', `/friend/request/${collab.userId}`, owner.token)).status,
  ).toBe(200);
  expect(
    (await api(request, origin, 'put', `/friend/accept/${owner.userId}`, collab.token)).status,
  ).toBe(200);

  const previews = await api(request, origin, 'get', '/sync/pullpreviews', owner.token);
  // Previews carry ids, not titles; the owner has sent exactly one story.
  expect(previews.data.storyPreviews).toHaveLength(1);
  const storyId = previews.data.storyPreviews[0].storyId;

  const roleResponse = await api(request, origin, 'post', '/story-permissions/roles', owner.token, {
    storyId,
    name: 'Character editor',
    grants: { Character: 'write', Tag: 'none' },
  });
  expect(roleResponse.status).toBe(200);
  const role = roleResponse.data;

  const invitation = await api(request, origin, 'post', '/friend/story-invitations/', owner.token, {
    storyId,
    targetUserId: collab.userId,
    permissionType: 'writer',
    roleId: role.id,
  });
  expect(invitation.status).toBe(200);
  expect(
    (
      await api(
        request,
        origin,
        'put',
        `/friend/story-invitations/${invitation.data.id}/accept`,
        collab.token,
      )
    ).status,
  ).toBe(200);

  // The collaborator is already signed in from registration; a reload re-runs activation,
  // which fetches previews and downloads the newly shared story under the role.
  await deviceB.reload();
  await expect(deviceB.getByText(`Story '${STORY_TITLE}' downloaded and imported!`)).toBeVisible({
    timeout: 60_000,
  });
  // The boot-time import announces with a toast (no OK button), unlike the sign-in alert.
  const ok = deviceB.getByText('OK', { exact: true });
  if (await ok.isVisible().catch(() => false)) await ok.click().catch(() => undefined);
  await openStory(deviceB, STORY_TITLE);

  // What the role allows works through the real sync: B writes a character, A sees it.
  expect(await attemptAddCharacter(deviceB, 'BiaWrites')).toBe('created');
  await openCharacters(deviceA);
  await expect(shown(deviceA, 'BiaWrites')).toBeVisible({ timeout: 90_000 });

  // What the role hides never arrives: the owner's tag is absent from B's list.
  await openTags(deviceB);
  await expect(shown(deviceB, 'HiddenTag')).toBeHidden({ timeout: 30_000 });

  // Offline, B keeps writing characters; meanwhile the owner downgrades the role to read-only.
  await contextB.setOffline(true);
  expect(await attemptAddCharacter(deviceB, 'OfflineDenied')).toBe('created');
  const downgraded = await api(
    request,
    origin,
    'put',
    `/story-permissions/story/${storyId}/roles/${role.id}`,
    owner.token,
    { grants: { Character: 'read', Tag: 'none' }, version: role.version },
  );
  expect(downgraded.status).toBe(200);

  // On reconnect B pulls the downgraded snapshot first, then pushes; the queued offline
  // edit is refused in that same cycle.
  await contextB.setOffline(false);
  await openCharacters(deviceB);
  await expect
    .poll(
      async () => {
        const pulled = await api(
          request,
          origin,
          'get',
          `/sync/${storyId}/pull?lastOperationVersion=0`,
          owner.token,
        );
        return (pulled.data.updates ?? []).some(
          (update: any) => update.entity === 'Character' && update.data?.name === 'OfflineDenied',
        );
      },
      { timeout: 60_000, intervals: [2_000] },
    )
    .toBe(false);

  // And the refreshed snapshot closes B's local gate for characters. B learns it on its next
  // pull cycle, so probe until the gate actually closes (earlier probes queue edits that the
  // server refuses the same way, which is harmless here).
  let probe = 0;
  await expect
    .poll(
      async () => {
        probe += 1;
        return attemptAddCharacter(deviceB, `StillDenied${probe}`);
      },
      { timeout: 180_000, intervals: [5_000] },
    )
    .toBe('read-only');

  // The refused edits sit as conflicts (pausing this scope's sync); discarding them through
  // the review sheet removes the local rows the server never accepted.
  await discardAllConflicts(deviceB);
  // Remount the characters screen so its query re-reads past the discard writes.
  await deviceB.getByTestId('drawer-item-MainDashboard').click();
  await openCharacters(deviceB);
  await expect(shown(deviceB, 'OfflineDenied')).toBeHidden({ timeout: 30_000 });

  // Granting the write back reopens the gate after the next sync, and the edit lands.
  const restored = await api(
    request,
    origin,
    'put',
    `/story-permissions/story/${storyId}/roles/${role.id}`,
    owner.token,
    { grants: { Character: 'write', Tag: 'none' }, version: downgraded.data.version },
  );
  expect(restored.status).toBe(200);
  // Periodic cycles are trigger-driven; a reload re-runs activation and pulls promptly.
  await deviceB.reload();
  await openStory(deviceB, STORY_TITLE);
  await openCharacters(deviceB);
  // Same learning lag on the way back: probe until the re-granted snapshot lands.
  let regrantProbe = 0;
  let createdName = '';
  await expect
    .poll(
      async () => {
        regrantProbe += 1;
        createdName = `AfterRegrant${regrantProbe}`;
        return attemptAddCharacter(deviceB, createdName);
      },
      { timeout: 180_000, intervals: [5_000] },
    )
    .toBe('created');
  await openCharacters(deviceA);
  await expect(shown(deviceA, createdName)).toBeVisible({ timeout: 90_000 });

  await contextB.close();
  expect(problemsA).toEqual([]);
  expect(problemsB).toEqual([]);
});
