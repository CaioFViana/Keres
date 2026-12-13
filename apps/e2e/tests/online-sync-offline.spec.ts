import { expect, test } from '@playwright/test';
import { collectProblems, enterFirstTime } from './support/app';
import {
  acknowledge,
  addCharacter,
  createAccount,
  createAndOpenStory,
  EXPECTED_BEFORE_SIGN_IN,
  openCharacters,
  openStory,
  sendStoryToServer,
  shown,
  signIn,
} from './support/online';

/**
 * The offline half of the two-device journey: B loses the network and writes anyway, A writes while B is
 * away, and when B reconnects its queued edits push and A's edits pull. What no other test says through
 * the interface: edits made with no server reachable are kept locally and converge on reconnect, instead
 * of being lost or stuck behind a failed cycle.
 */

const STORY_TITLE = 'Offline Story';

/** While B is offline its sync attempts fail out loud in the console; those, and only those, are expected. */
const EXPECTED_OFFLINE = [
  /net::ERR_INTERNET_DISCONNECTED/,
  /Failed to fetch/,
  /Network Error/i,
  /offline/i,
];

test.setTimeout(600_000);

test('edits made offline reach the other device when the connection returns', async ({
  baseURL,
  browser,
  page: deviceA,
}) => {
  const username = `bia-${Date.now().toString(36)}`;
  const problemsA = collectProblems(deviceA, EXPECTED_BEFORE_SIGN_IN);

  const contextB = await browser.newContext({ baseURL, locale: 'en-US' });
  const deviceB = await contextB.newPage();
  const problemsB = collectProblems(deviceB, [...EXPECTED_BEFORE_SIGN_IN, ...EXPECTED_OFFLINE]);
  const deviceBWelcomed = enterFirstTime(deviceB, 'Bia on the other device');

  // Device A: an account, a story, and the story on the server. Device B signs in and gets it.
  await enterFirstTime(deviceA, 'Bia');
  await createAccount(deviceA, username);
  await createAndOpenStory(deviceA, STORY_TITLE);
  await sendStoryToServer(deviceA, new URL(baseURL ?? '').origin);

  await deviceBWelcomed;
  await signIn(deviceB, username);
  await expect(deviceB.getByText(`Story '${STORY_TITLE}' downloaded and imported!`)).toBeVisible({
    timeout: 60_000,
  });
  await acknowledge(deviceB);
  await openStory(deviceB, STORY_TITLE);

  // B goes offline and writes; A writes while B is away.
  await contextB.setOffline(true);
  await addCharacter(deviceB, 'Offline Bram');
  await addCharacter(deviceA, 'Online Aria');

  // B reconnects: the cycle that follows pushes what B queued, and each device then opens its
  // characters list (both were left on the editor the add flow ends on) to pull the other's edit.
  await contextB.setOffline(false);
  await openCharacters(deviceB);
  await openCharacters(deviceA);
  await expect(shown(deviceA, 'Offline Bram')).toBeVisible({ timeout: 90_000 });
  await expect(shown(deviceB, 'Online Aria')).toBeVisible({ timeout: 90_000 });

  await contextB.close();
  expect(problemsA).toEqual([]);
  expect(problemsB).toEqual([]);
});
