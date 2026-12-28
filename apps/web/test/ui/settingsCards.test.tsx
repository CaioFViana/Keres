import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { RegistrationSettingsPage } from '@/pages/settings/RegistrationSettingsPage';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { click, flush, render } from '@test/helpers/react';

/**
 * The settings sections as cards with a save bar per section: the bar names what it saves,
 * says whether the section is dirty, and Discard returns the draft to the saved state
 * without a request. The manual registration switch stays visible (disabled) while
 * auto-manage decides for it, instead of vanishing from the form.
 */

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  listTiers: vi.fn(),
  getShowcaseSettings: vi.fn(),
  updateShowcaseSettings: vi.fn(),
}));

vi.mock('@/api/RegistrationSettingsApiService', () => ({
  RegistrationSettingsApiService: { get: mocks.getSettings, update: mocks.updateSettings },
}));
vi.mock('@/api/TierApiService', () => ({
  TierApiService: { list: mocks.listTiers },
}));
vi.mock('@/api/ShowcaseSettingsApiService', () => ({
  ShowcaseSettingsApiService: {
    get: mocks.getShowcaseSettings,
    update: mocks.updateShowcaseSettings,
    uploadLogo: vi.fn(),
    deleteLogo: vi.fn(),
  },
}));

const registration = (over: Record<string, unknown> = {}) => ({
  id: 'singleton',
  isRegistrationOpen: true,
  autoManage: false,
  maxUsers: null,
  allowNsfw: false,
  requireAccountOnboarding: false,
  defaultTierId: null,
  currency: 'BRL',
  tiersDisplay: 'sale',
  updatedAt: '2026-10-01T10:00:00.000Z',
  ageVerificationMode: 'required',
  ...over,
});

const showcase = (over: Record<string, unknown> = {}) => ({
  isShowcaseEnabled: false,
  isHostedClientEnabled: true,
  isLandingEnabled: false,
  isFavoriteCountsPublic: false,
  isNewsTimelineLoginRequired: true,
  isSearchEngineDiscoverable: false,
  siteName: 'Keres',
  sitePalette: 'default',
  logoContentType: null,
  logoUpdatedAt: null,
  ...over,
});

async function renderPage() {
  const view = await render(
    <MemoryRouter>
      <ThemeProvider>
        <RegistrationSettingsPage />
      </ThemeProvider>
    </MemoryRouter>,
  );
  await flush();
  return view;
}

const switchByLabel = (container: HTMLDivElement, label: string) =>
  container.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;

const buttonByText = (container: HTMLDivElement, text: string) =>
  Array.from(container.querySelectorAll('button')).find((button) => button.textContent === text)!;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listTiers.mockResolvedValue([]);
  mocks.getSettings.mockResolvedValue(registration());
  mocks.updateSettings.mockImplementation(async (patch: Record<string, unknown>) =>
    registration(patch),
  );
  mocks.getShowcaseSettings.mockResolvedValue(showcase());
  mocks.updateShowcaseSettings.mockImplementation(async (patch: Record<string, unknown>) =>
    showcase(patch),
  );
});

describe('the registration save bar', () => {
  it('names the section it saves and starts clean', async () => {
    const view = await renderPage();

    expect(buttonByText(view.container, 'Save registration')).toBeTruthy();
    expect(view.container.textContent).toContain('All changes saved.');
    await view.unmount();
  });

  it('marks the section dirty on a change and Discard returns to the saved state', async () => {
    const view = await renderPage();
    const nsfw = switchByLabel(view.container, 'Allow adults-only (+18) content');

    await click(nsfw);
    await flush();
    expect(nsfw.checked).toBe(true);
    expect(view.container.textContent).toContain('Unsaved changes.');

    await click(buttonByText(view.container, 'Discard'));
    await flush();

    expect(nsfw.checked).toBe(false);
    expect(view.container.textContent).toContain('All changes saved.');
    expect(mocks.updateSettings).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('disables the manual registration switch while auto-manage decides', async () => {
    mocks.getSettings.mockResolvedValue(registration({ autoManage: true }));
    const view = await renderPage();

    expect(switchByLabel(view.container, 'Registration open').disabled).toBe(true);
    await view.unmount();
  });

  it('enables the manual registration switch when auto-manage is off', async () => {
    const view = await renderPage();

    expect(switchByLabel(view.container, 'Registration open').disabled).toBe(false);
    await view.unmount();
  });
});

describe('the appearance section', () => {
  it('says it applies at once and never leaves this browser', async () => {
    const view = await renderPage();

    await click(buttonByText(view.container, 'Appearance'));
    await flush();

    expect(view.container.textContent).toContain(
      'Applies immediately and is kept only in this browser',
    );
    await view.unmount();
  });
});

describe('the hosted pages save bar', () => {
  it('marks dirty on a toggle and Discard restores it without saving', async () => {
    const view = await renderPage();

    await click(buttonByText(view.container, 'Hosted Pages'));
    await flush();
    const showcaseSwitch = switchByLabel(view.container, 'Showcase enabled');
    expect(buttonByText(view.container, 'Save hosted pages')).toBeTruthy();

    await click(showcaseSwitch);
    await flush();
    expect(showcaseSwitch.checked).toBe(true);
    expect(view.container.textContent).toContain('Unsaved changes.');

    await click(buttonByText(view.container, 'Discard'));
    await flush();

    expect(showcaseSwitch.checked).toBe(false);
    expect(mocks.updateShowcaseSettings).not.toHaveBeenCalled();
    await view.unmount();
  });
});
