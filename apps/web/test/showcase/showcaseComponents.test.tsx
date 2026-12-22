import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ShowcaseAuthProvider } from '@/showcase/auth/ShowcaseAuthProvider';
import { Layout } from '@/showcase/components/Layout';
import { PasswordGate } from '@/showcase/components/PasswordGate';
import { SHOWCASE_THEME_KEY, ShowcaseThemeProvider } from '@/showcase/theme/ShowcaseThemeProvider';
import { changeInput, click, flush, render, submit } from '@test/helpers/react';

beforeEach(() => {
  localStorage.removeItem(SHOWCASE_THEME_KEY);
});

afterEach(() => {
  localStorage.removeItem(SHOWCASE_THEME_KEY);
  document.documentElement.removeAttribute('data-theme');
});

describe('showcase header theme toggle', () => {
  const renderToggle = () =>
    render(
      <MemoryRouter>
        <ShowcaseThemeProvider>
          <ShowcaseAuthProvider>
            <Layout>
              <p>page</p>
            </Layout>
          </ShowcaseAuthProvider>
        </ShowcaseThemeProvider>
      </MemoryRouter>,
    );

  it.each([
    ['system', '🖥️'],
    ['light', '☀️'],
    ['dark', '🌙'],
  ])('shows the %s glyph for the stored preference', async (preference, glyph) => {
    localStorage.setItem(SHOWCASE_THEME_KEY, preference);
    const view = await renderToggle();
    await flush();

    expect(view.container.querySelector('[data-testid="theme-toggle"]')?.textContent).toContain(
      glyph,
    );
    await view.unmount();
  });

  it('cycles the preference when pressed', async () => {
    const view = await renderToggle();
    await flush();

    await click(view.container.querySelector('[data-testid="theme-toggle"]')!);
    await flush();

    expect(localStorage.getItem(SHOWCASE_THEME_KEY)).toBe('light');
    expect(view.container.querySelector('[data-testid="theme-toggle"]')?.textContent).toContain(
      '☀️',
    );
    await view.unmount();
  });

  it('folds the navigation behind the menu entry on small screens', async () => {
    const view = await renderToggle();
    await flush();

    const toggle = view.container.querySelector('[data-testid="nav-toggle"]')!;
    const nav = view.container.querySelector('#site-nav-links')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(nav.classList.contains('is-open')).toBe(false);

    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(nav.classList.contains('is-open')).toBe(true);

    const news = [...nav.querySelectorAll('a')].find(
      (link) => link.getAttribute('href') === '/news',
    );
    await click(news!);
    expect(nav.classList.contains('is-open')).toBe(false);
    await view.unmount();
  });

  it('closes the language modal from the backdrop, but not from inside it', async () => {
    const view = await renderToggle();
    await flush();
    const dialog = () => view.container.querySelector('[role="dialog"]');

    await click(view.container.querySelector('[data-testid="language-button"]')!);
    expect(dialog()).not.toBeNull();

    // Inside the card: stays open.
    await click(view.container.querySelector('.language-modal')!);
    expect(dialog()).not.toBeNull();

    // On the backdrop: closes.
    await click(view.container.querySelector('.language-modal-backdrop')!);
    expect(dialog()).toBeNull();
    await view.unmount();
  });
});

describe('password gate', () => {
  const renderGate = (onSubmit: (password: string) => Promise<void>) =>
    render(
      <MemoryRouter>
        <PasswordGate onSubmit={onSubmit} />
      </MemoryRouter>,
    );

  it('unlocks with the typed password', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const view = await renderGate(onSubmit);

    await changeInput(view.container.querySelector('input')!, 'sésamo');
    await submit(view.container.querySelector('form')!);
    await flush();

    expect(onSubmit).toHaveBeenCalledWith('sésamo');
    expect(view.container.querySelector('.error-text')).toBeNull();
    await view.unmount();
  });

  it('shows the refusal when the password is wrong', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error('Wrong password.'));
    const view = await renderGate(onSubmit);

    await changeInput(view.container.querySelector('input')!, 'wrong');
    await submit(view.container.querySelector('form')!);
    await flush();

    expect(view.container.querySelector('.error-text')?.textContent).toBe('Wrong password.');
    await view.unmount();
  });

  it('falls back to its own message when the failure carries none', async () => {
    const onSubmit = vi.fn().mockRejectedValue(undefined);
    const view = await renderGate(onSubmit);

    await changeInput(view.container.querySelector('input')!, 'wrong');
    await submit(view.container.querySelector('form')!);
    await flush();

    const error = view.container.querySelector('.error-text');
    expect(error).not.toBeNull();
    expect(error?.textContent).not.toBe('');
    expect(error?.textContent).not.toContain('undefined');
    await view.unmount();
  });
});
