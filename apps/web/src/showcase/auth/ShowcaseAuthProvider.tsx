import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  fetchViewer,
  login as loginRequest,
  logout as logoutRequest,
  readSessionToken,
  refreshSessionToken,
  type ShowcaseViewer,
} from '@/showcase/api/showcaseAuth';

/**
 * `unavailable` is neither signed in nor signed out: a token is kept, but the server could not
 * be asked whether it still holds (unreachable, 5xx). Gates fail closed on it, exactly as on
 * anonymous, but the session itself survives for the next check.
 */
export type ShowcaseAuthStatus = 'loading' | 'anonymous' | 'signed-in' | 'unavailable';

interface ShowcaseAuth {
  status: ShowcaseAuthStatus;
  viewer: ShowcaseViewer | null;
  /** Whether adults-only entries are visible: signed in, age-verified AND opted in (`showNsfw`, set in the app profile). */
  seesNsfw: boolean;
  login: (username: string, password: string) => Promise<ShowcaseViewer>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const ShowcaseAuthContext = createContext<ShowcaseAuth | null>(null);

/** Adults-only entries show only to a verified viewer who chose to see them (the owner's preference, see the server). */
export function seesNsfwOf(viewer: ShowcaseViewer | null): boolean {
  return viewer?.isAdultVerified === true && viewer.showNsfw === true;
}

export function ShowcaseAuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ShowcaseAuthStatus>('loading');
  const [viewer, setViewer] = useState<ShowcaseViewer | null>(null);

  const refresh = useCallback(async () => {
    // A tab left open past the access token's hour renews from its refresh token instead of
    // silently falling back to anonymous.
    const token = readSessionToken() ?? (await refreshSessionToken());
    if (!token) {
      setViewer(null);
      setStatus('anonymous');
      return;
    }
    let current: ShowcaseViewer | null;
    try {
      current = await fetchViewer(token);
    } catch {
      // The server could not answer whether the kept token still holds. That is not a
      // sign-out: the token stays where it is, and the next check (a reload, a refresh)
      // asks again instead of the tab having forgotten the session on a bad minute.
      setViewer(null);
      setStatus('unavailable');
      return;
    }
    if (!current) {
      setViewer(null);
      setStatus('anonymous');
      return;
    }
    setViewer(current);
    setStatus('signed-in');
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (username: string, password: string) => {
    const signedIn = await loginRequest(username, password);
    setViewer(signedIn);
    setStatus('signed-in');
    return signedIn;
  }, []);

  const logout = useCallback(async () => {
    await logoutRequest();
    setViewer(null);
    setStatus('anonymous');
  }, []);

  return (
    <ShowcaseAuthContext.Provider
      value={{ status, viewer, seesNsfw: seesNsfwOf(viewer), login, logout, refresh }}
    >
      {children}
    </ShowcaseAuthContext.Provider>
  );
}

export function useShowcaseAuth(): ShowcaseAuth {
  const auth = useContext(ShowcaseAuthContext);
  if (!auth) {
    throw new Error('useShowcaseAuth must be used inside ShowcaseAuthProvider');
  }
  return auth;
}
