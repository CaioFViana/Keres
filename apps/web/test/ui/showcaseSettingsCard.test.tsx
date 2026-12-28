import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ShowcaseSettingsCard } from '@/pages/settings/components/ShowcaseSettingsCard';
import { changeInput, click, flush, render } from '@test/helpers/react';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  uploadLogo: vi.fn(),
  deleteLogo: vi.fn(),
}));

vi.mock('@/api/ShowcaseSettingsApiService', () => ({
  ShowcaseSettingsApiService: {
    get: mocks.get,
    update: mocks.update,
    uploadLogo: mocks.uploadLogo,
    deleteLogo: mocks.deleteLogo,
  },
}));

const settings = (over: Record<string, unknown> = {}) => ({
  id: 'singleton',
  isShowcaseEnabled: false,
  isHostedClientEnabled: true,
  siteName: 'Acme Stories',
  sitePalette: 'twilight',
  logoContentType: null,
  logoUpdatedAt: null,
  updatedAt: '2026-09-22T00:00:00.000Z',
  ...over,
});

async function chooseFile(input: HTMLInputElement, file: File): Promise<void> {
  await act(async () => {
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue(settings());
  mocks.update.mockImplementation(async (patch: Record<string, unknown>) => settings({ ...patch }));
  mocks.uploadLogo.mockResolvedValue(
    settings({ logoContentType: 'image/png', logoUpdatedAt: '2026-09-22T00:00:00.000Z' }),
  );
  mocks.deleteLogo.mockResolvedValue(settings());
});

describe('showcase branding card', () => {
  it('shows the saved name and palette, offering every shared palette', async () => {
    const view = await render(<ShowcaseSettingsCard />);
    await flush();

    const nameInput = view.container.querySelector('input[type="text"]') as HTMLInputElement;
    expect(nameInput.value).toBe('Acme Stories');
    const select = view.container.querySelector('select')!;
    expect(select.value).toBe('twilight');
    const options = [...select.querySelectorAll('option')].map((option) => option.textContent);
    expect(options).toContain('Default');
    expect(options).toContain('Twilight');
    await view.unmount();
  });

  it('saves the name and palette together', async () => {
    const view = await render(<ShowcaseSettingsCard />);
    await flush();

    await changeInput(view.container.querySelector('input[type="text"]')!, 'New Name');
    await changeInput(view.container.querySelector('select')!, 'ocean');
    await click(
      [...view.container.querySelectorAll('button')].find(
        (button) => button.textContent === 'Save hosted pages',
      )!,
    );
    await flush();

    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ siteName: 'New Name', sitePalette: 'ocean' }),
    );
    expect(view.container.querySelector('.success-text')).not.toBeNull();
    await view.unmount();
  });

  it('saves the favourite-counts and login-required toggles with the rest', async () => {
    const view = await render(<ShowcaseSettingsCard />);
    await flush();

    // On a server shape without the fields the draft reads counts private, posts
    // login-required and discovery off (checkbox order: showcase, landing, hosted client,
    // search-engine discovery, favourite counts, login-required).
    const toggles = view.container.querySelectorAll('input[type="checkbox"]');
    await click(toggles[4]); // favourite counts become public
    await click(toggles[5]); // posts stop requiring a sign-in
    await click(
      [...view.container.querySelectorAll('button')].find(
        (button) => button.textContent === 'Save hosted pages',
      )!,
    );
    await flush();

    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        isFavoriteCountsPublic: true,
        isNewsTimelineLoginRequired: false,
        isSearchEngineDiscoverable: false,
      }),
    );
    expect(view.container.querySelector('.success-text')).not.toBeNull();
    await view.unmount();
  });

  it('reports a branding save failure without losing the form', async () => {
    mocks.update.mockRejectedValue(new Error('Read-only mode.'));
    const view = await render(<ShowcaseSettingsCard />);
    await flush();

    await changeInput(view.container.querySelector('input[type="text"]')!, 'New Name');
    await click(
      [...view.container.querySelectorAll('button')].find(
        (button) => button.textContent === 'Save hosted pages',
      )!,
    );
    await flush();

    expect(view.container.querySelector('.error-text')?.textContent).toBe('Read-only mode.');
    expect(view.container.querySelector('input[type="text"]')).not.toBeNull();
    await view.unmount();
  });

  it('falls back to its own message when a save failure carries none', async () => {
    mocks.update.mockRejectedValue(undefined);
    const view = await render(<ShowcaseSettingsCard />);
    await flush();

    await changeInput(view.container.querySelector('input[type="text"]')!, 'New Name');
    await click(
      [...view.container.querySelectorAll('button')].find(
        (button) => button.textContent === 'Save hosted pages',
      )!,
    );
    await flush();

    expect(view.container.querySelector('.error-text')?.textContent).toBe('Save failed.');
    await view.unmount();
  });

  it('shows no preview until a logo exists', async () => {
    const view = await render(<ShowcaseSettingsCard />);
    await flush();

    expect(view.container.querySelector('img')).toBeNull();
    expect(view.container.textContent).not.toContain('Remove logo');
    await view.unmount();
  });

  it('previews the uploaded logo with a cache-busted URL', async () => {
    mocks.get.mockResolvedValue(
      settings({
        logoContentType: 'image/png',
        logoUpdatedAt: '2026-09-22T00:00:00.000Z',
      }),
    );
    const view = await render(<ShowcaseSettingsCard />);
    await flush();

    const preview = view.container.querySelector('img')!;
    expect(preview.getAttribute('src')).toBe(
      `/api/public/showcase-logo?v=${Date.parse('2026-09-22T00:00:00.000Z')}`,
    );
    expect(preview.getAttribute('alt')).toBe('Current logo');
    await view.unmount();
  });

  it('uploads the chosen file and reports it saved', async () => {
    const view = await render(<ShowcaseSettingsCard />);
    await flush();

    const file = new File(['bytes'], 'logo.png', { type: 'image/png' });
    await chooseFile(view.container.querySelector('input[type="file"]')!, file);
    await flush();

    expect(mocks.uploadLogo).toHaveBeenCalledWith(file);
    expect(view.container.querySelector('.success-text')?.textContent).toBe('Logo updated.');
    expect(view.container.querySelector('img')).not.toBeNull();
    await view.unmount();
  });

  it('does nothing when the file picker is cancelled', async () => {
    const view = await render(<ShowcaseSettingsCard />);
    await flush();
    const input = view.container.querySelector('input[type="file"]')!;

    await act(async () => {
      Object.defineProperty(input, 'files', { value: [], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();

    expect(mocks.uploadLogo).not.toHaveBeenCalled();
    expect(view.container.querySelector('.error-text')).toBeNull();
    await view.unmount();
  });

  it('reports an upload failure', async () => {
    mocks.uploadLogo.mockRejectedValue(new Error('Logo exceeds the maximum size.'));
    const view = await render(<ShowcaseSettingsCard />);
    await flush();

    await chooseFile(
      view.container.querySelector('input[type="file"]')!,
      new File(['bytes'], 'huge.png', { type: 'image/png' }),
    );
    await flush();

    expect(view.container.querySelector('.error-text')?.textContent).toBe(
      'Logo exceeds the maximum size.',
    );
    await view.unmount();
  });

  it('falls back to its own message when an upload failure carries none', async () => {
    mocks.uploadLogo.mockRejectedValue(undefined);
    const view = await render(<ShowcaseSettingsCard />);
    await flush();

    await chooseFile(
      view.container.querySelector('input[type="file"]')!,
      new File(['bytes'], 'logo.png', { type: 'image/png' }),
    );
    await flush();

    expect(view.container.querySelector('.error-text')?.textContent).toBe('Save failed.');
    await view.unmount();
  });

  it('removes the logo and clears the preview', async () => {
    mocks.get.mockResolvedValue(
      settings({
        logoContentType: 'image/png',
        logoUpdatedAt: '2026-09-22T00:00:00.000Z',
      }),
    );
    const view = await render(<ShowcaseSettingsCard />);
    await flush();
    expect(view.container.querySelector('img')).not.toBeNull();

    await click(
      [...view.container.querySelectorAll('button')].find(
        (button) => button.textContent === 'Remove logo',
      )!,
    );
    await flush();

    expect(mocks.deleteLogo).toHaveBeenCalledOnce();
    expect(view.container.querySelector('img')).toBeNull();
    expect(view.container.querySelector('.success-text')?.textContent).toBe('Logo removed.');
    await view.unmount();
  });

  it('shows the message when a logo removal failure carries one', async () => {
    mocks.get.mockResolvedValue(
      settings({
        logoContentType: 'image/png',
        logoUpdatedAt: '2026-09-22T00:00:00.000Z',
      }),
    );
    mocks.deleteLogo.mockRejectedValue(new Error('Logo is stuck.'));
    const view = await render(<ShowcaseSettingsCard />);
    await flush();

    await click(
      [...view.container.querySelectorAll('button')].find(
        (button) => button.textContent === 'Remove logo',
      )!,
    );
    await flush();

    expect(view.container.querySelector('.error-text')?.textContent).toBe('Logo is stuck.');
    await view.unmount();
  });

  it('saves the hosted-client and search-discovery toggles with the rest', async () => {
    const view = await render(<ShowcaseSettingsCard />);
    await flush();
    const switchByLabel = (label: string) =>
      Array.from(view.container.querySelectorAll('input[type="checkbox"]')).find(
        (input) => input.getAttribute('aria-label') === label,
      )!;

    await click(switchByLabel('Enable the hosted client at /client'));
    await click(
      switchByLabel(
        'Let search engines discover the public pages (robots.txt and sitemap; off by default)',
      ),
    );
    await click(
      [...view.container.querySelectorAll('button')].find(
        (button) => button.textContent === 'Save hosted pages',
      )!,
    );
    await flush();

    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        isHostedClientEnabled: false,
        isSearchEngineDiscoverable: true,
      }),
    );
    await view.unmount();
  });

  it('reports a logo removal failure', async () => {
    mocks.get.mockResolvedValue(
      settings({
        logoContentType: 'image/png',
        logoUpdatedAt: '2026-09-22T00:00:00.000Z',
      }),
    );
    mocks.deleteLogo.mockRejectedValue(undefined);
    const view = await render(<ShowcaseSettingsCard />);
    await flush();

    await click(
      [...view.container.querySelectorAll('button')].find(
        (button) => button.textContent === 'Remove logo',
      )!,
    );
    await flush();

    expect(view.container.querySelector('.error-text')?.textContent).toBe('Save failed.');
    await view.unmount();
  });
});
