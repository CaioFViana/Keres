/**
 * The showcase's own session, deliberately separate from everything else.
 *
 * Adults-only stories are visible only to signed-in age-verified readers who turned them on in their
 * app profile, so the public site has
 * a sign-in of its own: username + password against `/api/auth/login`, with the token in
 * `sessionStorage` (gone when the tab closes). It never touches the panel's axios token in
 * `localStorage` nor the story unlock tokens - a visitor's login must not leak into (or out of)
 * the administration session, even when both live on the same origin.
 */

const SESSION_KEY = 'keres_showcase_session';
const REFRESH_KEY = 'keres_showcase_refresh';

export interface ShowcaseViewer {
  userId: string;
  username: string;
  tag: string;
  /** The picked avatar, when the server sends it; the header avatar falls back to the seed colour. */
  avatarColor?: string | null;
  avatarIcon?: string | null;
  /** Age-verified by an administrator (see the server's docs/compliance/age_verification.md). */
  isAdultVerified: boolean;
  /** The account's own choice to see adults-only stories here. Counts only while `isAdultVerified` holds. */
  showNsfw: boolean;
}

export function readSessionToken(): string | null {
  return sessionStorage.getItem(SESSION_KEY);
}

export function readRefreshToken(): string | null {
  return sessionStorage.getItem(REFRESH_KEY);
}

/** Keeps the pair login (and each renewal) handed out; a missing refresh token clears the old one. */
function storeSessionTokens(accessToken: string, refreshToken?: string | null): void {
  sessionStorage.setItem(SESSION_KEY, accessToken);
  if (refreshToken) {
    sessionStorage.setItem(REFRESH_KEY, refreshToken);
  } else {
    sessionStorage.removeItem(REFRESH_KEY);
  }
}

/**
 * Renews this tab's session: the server's login returns a refresh token even in token mode (only
 * the cookies are suppressed, because one cookie pair per origin belongs to the hosted client),
 * and `/auth/refresh` takes it in the body. Returns the new access token, or null when there
 * is nothing to renew with or the renewal does not answer with one. Only a refusal (401/403)
 * forgets both tokens; a server that cannot be reached keeps them for the next attempt.
 */
export async function refreshSessionToken(): Promise<string | null> {
  const refreshToken = readRefreshToken();
  if (!refreshToken) {
    return null;
  }
  try {
    const response = await fetch('/api/auth/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!response.ok) {
      // A refusal (401/403) ends the session for good; anything else (a 5xx while the server
      // is having a bad minute) keeps the tokens, so the next attempt can still renew instead
      // of the tab having forgotten a session that was never actually refused.
      if (response.status === 401 || response.status === 403) clearSessionToken();
      return null;
    }
    const tokens = (await response.json()) as { accessToken?: string; refreshToken?: string };
    if (!tokens.accessToken) {
      return null;
    }
    storeSessionTokens(tokens.accessToken, tokens.refreshToken);
    return tokens.accessToken;
  } catch {
    // Unreachable is not refused: keep the tokens for the next attempt.
    return null;
  }
}

export function clearSessionToken(): void {
  sessionStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(REFRESH_KEY);
}

async function readError(response: Response): Promise<string> {
  try {
    const body = await response.json();
    return typeof body?.message === 'string'
      ? body.message
      : `Request failed (${response.status}).`;
  } catch {
    return `Request failed (${response.status}).`;
  }
}

async function fetchViewerWith(token: string): Promise<ShowcaseViewer | null> {
  const response = await fetch('/api/auth/me', {
    headers: { Authorization: `Bearer ${token}` },
  });
  // 401 is the stale-token signal the renewal below exists for. Anything else that is not ok
  // (a 5xx, a proxy error page) is the server failing to answer, not the token being dead:
  // throw, so the caller can say "unavailable" instead of signing the person out.
  if (response.status === 401) return null;
  if (!response.ok) {
    throw new Error(`Request failed (${response.status}).`);
  }
  return response.json();
}

/**
 * The signed-in viewer behind a token, or null when the token is missing or stale. A stale
 * access token (the server's lives one hour) is renewed once through the stored refresh token
 * and asked again, so a tab left open does not silently lose its sign-in. A server that cannot
 * answer at all (network, 5xx) throws instead of returning null: null means "not signed in",
 * and conflating the two signed people out on every bad minute.
 */
export async function fetchViewer(token: string): Promise<ShowcaseViewer | null> {
  const viewer = await fetchViewerWith(token);
  if (viewer) {
    return viewer;
  }
  const renewed = await refreshSessionToken();
  if (!renewed || renewed === token) {
    return null;
  }
  return fetchViewerWith(renewed);
}

/**
 * Signs in with a site account and remembers the session for this tab. Resolves to the viewer -
 * callers decide what an unverified account may see (nothing adults-only, like anonymous).
 */
export async function login(username: string, password: string): Promise<ShowcaseViewer> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Token only: the session cookies are the web client's, one pair per origin.
    body: JSON.stringify({ username, password, session: 'token' }),
  });
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const { accessToken, refreshToken } = (await response.json()) as {
    accessToken: string;
    refreshToken?: string;
  };
  storeSessionTokens(accessToken, refreshToken);
  const viewer = await fetchViewer(accessToken);
  if (!viewer) {
    clearSessionToken();
    throw new Error('Could not open this session.');
  }
  return viewer;
}

export async function logout(): Promise<void> {
  // The sign-in set no cookie, so forgetting the token is the whole sign-out - and asking the server to
  // clear cookies would end the web client's session on this origin.
  clearSessionToken();
}
