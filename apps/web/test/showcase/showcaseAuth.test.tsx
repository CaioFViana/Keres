import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import {
  clearSessionToken,
  fetchViewer,
  login,
  logout,
  readRefreshToken,
  readSessionToken,
  refreshSessionToken,
} from '@/showcase/api/showcaseAuth';
import { ShowcaseAuthProvider, seesNsfwOf } from '@/showcase/auth/ShowcaseAuthProvider';
import { Layout } from '@/showcase/components/Layout';
import { ShowcaseThemeProvider } from '@/showcase/theme/ShowcaseThemeProvider';
import { changeInput, click, flush, render, submit } from '@test/helpers/react';

const viewer = {
  userId: 'user-1',
  username: 'ana',
  tag: 'ana#1',
  isAdultVerified: true,
  showNsfw: true,
};

describe('adults-only visibility of the showcase viewer', () => {
  it('needs a verified viewer who chose to see adults-only content', () => {
    expect(seesNsfwOf(null)).toBe(false);
    expect(seesNsfwOf({ ...viewer, isAdultVerified: false, showNsfw: false })).toBe(false);
    // Verified, but the choice is off in the app profile: still the safe catalog.
    expect(seesNsfwOf({ ...viewer, isAdultVerified: true, showNsfw: false })).toBe(false);
    expect(seesNsfwOf({ ...viewer, isAdultVerified: true, showNsfw: true })).toBe(true);
  });
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const fetchMock = vi.fn();

beforeEach(() => {
  sessionStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('showcase session requests', () => {
  it('reads the viewer behind a token, or nothing when the token is stale', async () => {
    fetchMock.mockResolvedValueOnce(json(viewer));
    await expect(fetchViewer('token')).resolves.toEqual(viewer);
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/me', {
      headers: { Authorization: 'Bearer token' },
    });

    fetchMock.mockResolvedValueOnce(json({}, 401));
    await expect(fetchViewer('old')).resolves.toBeNull();
  });

  it('signs in, keeps the token for this tab only, and returns the viewer', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ accessToken: 'abc' }))
      .mockResolvedValueOnce(json(viewer));

    await expect(login('ana', 'secret')).resolves.toEqual(viewer);

    expect(readSessionToken()).toBe('abc');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      username: 'ana',
      password: 'secret',
      session: 'token',
    });
    clearSessionToken();
    expect(readSessionToken()).toBeNull();
  });

  it('keeps the refresh token login handed out, beside the access token', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ accessToken: 'abc', refreshToken: 'r1' }))
      .mockResolvedValueOnce(json(viewer));

    await expect(login('ana', 'secret')).resolves.toEqual(viewer);

    expect(readSessionToken()).toBe('abc');
    expect(readRefreshToken()).toBe('r1');
    clearSessionToken();
    expect(readRefreshToken()).toBeNull();
  });

  it('renews a stale access token through the refresh token and asks again', async () => {
    sessionStorage.setItem('keres_showcase_session', 'old');
    sessionStorage.setItem('keres_showcase_refresh', 'r1');
    fetchMock
      .mockResolvedValueOnce(json({}, 401))
      .mockResolvedValueOnce(json({ accessToken: 'new', refreshToken: 'r2' }))
      .mockResolvedValueOnce(json(viewer));

    await expect(fetchViewer('old')).resolves.toEqual(viewer);

    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ refreshToken: 'r1' });
    expect(readSessionToken()).toBe('new');
    expect(readRefreshToken()).toBe('r2');
  });

  it('forgets both tokens when the renewal is refused, and asks for none when none is kept', async () => {
    sessionStorage.setItem('keres_showcase_session', 'old');
    sessionStorage.setItem('keres_showcase_refresh', 'r1');
    fetchMock.mockResolvedValueOnce(json({}, 401));

    await expect(refreshSessionToken()).resolves.toBeNull();
    expect(readSessionToken()).toBeNull();
    expect(readRefreshToken()).toBeNull();

    fetchMock.mockClear();
    await expect(refreshSessionToken()).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports the server message of a refused sign-in, or a plain one without it', async () => {
    fetchMock.mockResolvedValueOnce(json({ message: 'Incorrect password.' }, 401));
    await expect(login('ana', 'bad')).rejects.toThrow('Incorrect password.');

    fetchMock.mockResolvedValueOnce(json({ detail: 'x' }, 500));
    await expect(login('ana', 'bad')).rejects.toThrow('Request failed (500).');

    fetchMock.mockResolvedValueOnce(new Response('not json', { status: 502 }));
    await expect(login('ana', 'bad')).rejects.toThrow('Request failed (502).');
    expect(readSessionToken()).toBeNull();
  });

  it('forgets the token when the session cannot be opened right after the sign-in', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ accessToken: 'abc' }))
      .mockResolvedValueOnce(json({}, 401));

    await expect(login('ana', 'secret')).rejects.toThrow('Could not open this session.');
    expect(readSessionToken()).toBeNull();
  });

  it('signs out by forgetting the token, without asking the server to clear cookies', async () => {
    sessionStorage.setItem('keres_showcase_session', 'abc');

    await logout();

    expect(readSessionToken()).toBeNull();
    // Those cookies are the web client's, on the same origin.
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('showcase header sign-in', () => {
  const renderHeader = () =>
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

  const header = (root: HTMLElement) => root.querySelector('.site-header') as HTMLElement;
  const buttonNamed = (root: HTMLElement, text: string) =>
    Array.from(root.querySelectorAll('button')).find((button) => button.textContent === text)!;

  it('offers to sign in when there is no session, and opens and closes the dialog', async () => {
    const view = await renderHeader();
    await flush();

    await click(buttonNamed(header(view.container), 'Sign in'));
    expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();

    // A click inside the card stays; one on the backdrop or Cancel closes it.
    await click(view.container.querySelector('.gate-card h1') as HTMLElement);
    expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();
    await click(buttonNamed(view.container, 'Cancel'));
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();

    await click(buttonNamed(header(view.container), 'Sign in'));
    await click(view.container.querySelector('.login-backdrop') as HTMLElement);
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    await view.unmount();
  });

  it('signs in from the dialog and shows who is signed in, then signs out', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ accessToken: 'abc' }))
      .mockResolvedValueOnce(json(viewer))
      .mockResolvedValue(json({}));
    const view = await renderHeader();
    await flush();
    await click(buttonNamed(header(view.container), 'Sign in'));

    const [name, password] = Array.from(view.container.querySelectorAll('.gate-card input'));
    await changeInput(name as HTMLInputElement, ' ana ');
    await changeInput(password as HTMLInputElement, 'secret');
    await submit(view.container.querySelector('.gate-card form') as HTMLFormElement);
    await flush();

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).username).toBe('ana');
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    // Signed in shows as the avatar to the viewer's own author page, not as a name.
    const avatar = view.container.querySelector('.auth-avatar-link');
    expect(avatar?.getAttribute('href')).toBe('/author/ana');
    expect(avatar?.getAttribute('title')).toBe('ana');

    await click(buttonNamed(header(view.container), 'Sign out'));
    await flush();
    expect(readSessionToken()).toBeNull();
    expect(buttonNamed(header(view.container), 'Sign in')).toBeDefined();
    await view.unmount();
  });

  it('shows the refusal in the dialog and keeps it open; ignores an empty form', async () => {
    fetchMock.mockResolvedValueOnce(json({ message: 'Incorrect password.' }, 401));
    const view = await renderHeader();
    await flush();
    await click(buttonNamed(header(view.container), 'Sign in'));
    const form = view.container.querySelector('.gate-card form') as HTMLFormElement;

    await submit(form);
    expect(fetchMock).not.toHaveBeenCalled();

    const [name, password] = Array.from(view.container.querySelectorAll('.gate-card input'));
    await changeInput(name as HTMLInputElement, 'ana');
    await changeInput(password as HTMLInputElement, 'bad');
    await submit(form);
    await flush();

    expect(view.container.querySelector('.gate-card .error-text')?.textContent).toBe(
      'Incorrect password.',
    );
    expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();
    await view.unmount();
  });

  it('restores a session of this tab, with the avatar linking to the author page', async () => {
    sessionStorage.setItem('keres_showcase_session', 'abc');
    fetchMock.mockResolvedValueOnce(json({ ...viewer, isAdultVerified: false, showNsfw: false }));
    const view = await renderHeader();
    await flush();

    // No name-and-standing text in the header: just the avatar, to the viewer's own page.
    const avatar = view.container.querySelector('.auth-avatar-link');
    expect(avatar?.getAttribute('href')).toBe('/author/ana');
    expect(view.container.textContent).not.toContain('not verified');
    await view.unmount();
  });

  it('falls back to anonymous when the saved session is stale or the check fails', async () => {
    sessionStorage.setItem('keres_showcase_session', 'old');
    fetchMock.mockResolvedValueOnce(json({}, 401));
    const stale = await renderHeader();
    await flush();
    expect(buttonNamed(header(stale.container), 'Sign in')).toBeDefined();
    await stale.unmount();

    fetchMock.mockRejectedValueOnce(new Error('offline'));
    const offline = await renderHeader();
    await flush();
    expect(buttonNamed(header(offline.container), 'Sign in')).toBeDefined();
    await offline.unmount();
  });

  it('keeps the kept token when the server cannot answer whether it still holds', async () => {
    sessionStorage.setItem('keres_showcase_session', 'abc');
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    const view = await renderHeader();
    await flush();

    // Unavailable is not signed out: the sign-in offer shows, but the token survives
    // for the next check instead of the tab having forgotten the session.
    expect(buttonNamed(header(view.container), 'Sign in')).toBeDefined();
    expect(readSessionToken()).toBe('abc');
    await view.unmount();
  });

  it('throws from fetchViewer on a server error, and keeps the tokens when renewal cannot answer', async () => {
    fetchMock.mockResolvedValueOnce(json({}, 500));
    await expect(fetchViewer('abc')).rejects.toThrow('Request failed (500).');

    sessionStorage.setItem('keres_showcase_session', 'abc');
    sessionStorage.setItem('keres_showcase_refresh', 'refresh-1');
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(refreshSessionToken()).resolves.toBeNull();
    expect(readSessionToken()).toBe('abc');
    expect(readRefreshToken()).toBe('refresh-1');

    fetchMock.mockResolvedValueOnce(json({}, 500));
    await expect(refreshSessionToken()).resolves.toBeNull();
    expect(readSessionToken()).toBe('abc');

    fetchMock.mockResolvedValueOnce(json({}, 401));
    await expect(refreshSessionToken()).resolves.toBeNull();
    expect(readSessionToken()).toBeNull();
    expect(readRefreshToken()).toBeNull();
  });
});
