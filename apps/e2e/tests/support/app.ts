import { expect, type Page } from '@playwright/test';

/** What a person does to get into the web client for the first time, and the moves every journey repeats. */

/** The page isolates itself with a service worker and reloads once; the app is usable only after that. */
export async function waitForIsolation(page: Page) {
  await page.waitForFunction(() => window.crossOriginIsolated, null, { timeout: 60_000 });
}

/**
 * Every error the page raises or logs; a journey ends by asserting the list is empty. `expected` names the ones a
 * working client raises anyway (a probe that answers 401 before anyone has signed in).
 */
export function collectProblems(page: Page, expected: RegExp[] = []): string[] {
  const problems: string[] = [];
  const record = (text: string) => {
    if (!expected.some((pattern) => pattern.test(text))) problems.push(text);
  };
  page.on('pageerror', (error) => record(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') record(`console error: ${message.text()}`);
  });
  return problems;
}

/** A first visit shows a short tour over a screen the first time it opens; it covers the controls until dismissed. */
export async function dismissTour(page: Page) {
  await page
    .getByTestId('guide-skip')
    .click({ timeout: 4_000 })
    .catch(() => {});
}

/**
 * Reading the terms and the privacy notice is required before continuing: scroll, wait, accept.
 * The welcome flow opens each document with its own button (`openFirst`); the server flow's modal
 * is already open. One helper, parametrized by test-id prefix, so the two flows cannot drift.
 */
export async function acceptLegalDocument(
  page: Page,
  prefix: 'welcome' | 'server',
  which: 'terms' | 'privacy',
  openFirst = false,
) {
  if (openFirst) await page.getByTestId(`${prefix}-${which}-button`).click();
  const scroll = page.getByTestId(`${prefix}-${which}-modal-scroll`);
  await scroll.waitFor();
  const accept = page.getByTestId(`${prefix}-${which}-modal-accept`);
  // The accept button stays disabled until the text was scrolled to its end and a reading time has passed.
  await expect(async () => {
    await scroll.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect(accept).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 60_000 });
  await accept.click();
  await scroll.waitFor({ state: 'detached' });
}

const acceptDocument = (page: Page, which: 'terms' | 'privacy') =>
  acceptLegalDocument(page, 'welcome', which, true);

/** Opens the client, walks the welcome and lands on the first screen, ready for a first story. */
export async function enterFirstTime(page: Page, name = 'Ana') {
  await page.goto('./');
  await waitForIsolation(page);

  await page.getByTestId('welcome-pager').waitFor({ timeout: 60_000 });
  // Skip walks every step before the form (what, where, preferences) at once, defaults kept.
  await page.getByTestId('welcome-skip').click();
  await page.getByPlaceholder('Enter your username').fill(name);
  await acceptDocument(page, 'terms');
  await acceptDocument(page, 'privacy');
  await page.getByRole('button', { name: 'Proceed' }).click();

  await page.getByTestId('first-story-banner').waitFor({ timeout: 60_000 });
  await dismissTour(page);
}

/** Installs the first bundled example (Alice in Wonderland, a branching story) and opens it. */
export async function installAndOpenAlice(page: Page) {
  await page.getByTestId('first-story-example-action').click();
  await dismissTour(page);
  await page.getByLabel('Install').first().click();
  await page.getByText('Example story installed!').waitFor();
  await page.getByTestId('drawer-item-StorySelectionMain').click();
  await page.getByText('Alice in Wonderland').first().click();
  await page.getByTestId('drawer-story-header').waitFor();
  await dismissTour(page);
}
