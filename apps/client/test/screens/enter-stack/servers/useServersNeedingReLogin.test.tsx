import { act, cleanup, renderHook, waitFor } from '@testing-library/react-native';
import {
  sessionNeedsReLogin,
  useServersNeedingReLogin,
} from '@/src/screens/enter-stack/servers/useServersNeedingReLogin';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';

const mockDrizzle = {};
const mockGetAllServers = jest.fn();
const mockGetTokens = jest.fn();
const mockCookie = { hosted: false };

jest.mock('@/src/db', () => ({
  useDrizzle: () => mockDrizzle,
}));

jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => true,
}));

jest.mock('@/src/services/servers/ServerService', () => ({
  createServerService: () => ({
    getAllServers: (...args: unknown[]) => mockGetAllServers(...args),
  }),
}));

jest.mock('@/src/services/auth/AuthTokenManager', () => ({
  authTokenManager: {
    getTokens: (...args: unknown[]) => mockGetTokens(...args),
  },
}));

jest.mock('@/src/services/auth/browserCookieSession', () => ({
  usesHttpOnlyCookieSession: () => mockCookie.hosted,
}));

const jwt = (exp: number) =>
  `header.${Buffer.from(JSON.stringify({ exp }), 'utf8').toString('base64')}.signature`;

const nowSeconds = () => Math.floor(Date.now() / 1000);
const validTokens = {
  accessToken: jwt(nowSeconds() + 3600),
  refreshToken: jwt(nowSeconds() + 86400),
};

const server = (id: string) => ({
  id,
  url: `https://${id}.example`,
  userName: 'alice',
  name: id,
  idUser: 'user-1',
  tag: null,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockCookie.hosted = false;
  mockGetAllServers.mockResolvedValue([server('srv-1'), server('srv-2')]);
  mockGetTokens.mockImplementation(async (serverId: string) =>
    serverId === 'srv-1' ? null : validTokens,
  );
});

afterEach(async () => {
  await cleanup();
});

describe('sessionNeedsReLogin', () => {
  it('needs a re-login when no tokens are left, or both tokens expired', () => {
    expect(sessionNeedsReLogin(null, false)).toBe(true);
    expect(
      sessionNeedsReLogin(
        {
          accessToken: jwt(nowSeconds() - 3600),
          refreshToken: jwt(nowSeconds() - 3600),
        },
        false,
      ),
    ).toBe(true);
  });

  it('does not need one while the access token lives, or the refresh token can still renew it', () => {
    expect(sessionNeedsReLogin(validTokens, false)).toBe(false);
    expect(
      sessionNeedsReLogin(
        {
          accessToken: jwt(nowSeconds() - 3600),
          refreshToken: jwt(nowSeconds() + 86400),
        },
        false,
      ),
    ).toBe(false);
  });

  it('never judges the hosted cookie session, which the vault does not hold', () => {
    expect(sessionNeedsReLogin(null, true)).toBe(false);
  });
});

describe('useServersNeedingReLogin', () => {
  it('lists only the servers whose session is dead', async () => {
    const { result } = await renderHook(() => useServersNeedingReLogin());

    await waitFor(() => expect(result.current.map((entry) => entry.id)).toEqual(['srv-1']));
  });

  it('lists none on the hosted cookie session', async () => {
    mockCookie.hosted = true;
    const { result } = await renderHook(() => useServersNeedingReLogin());

    await waitFor(() => expect(mockGetAllServers).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current).toEqual([]);
  });

  it('drops a server from the list once signing in again saved new tokens', async () => {
    const { result } = await renderHook(() => useServersNeedingReLogin());
    await waitFor(() => expect(result.current.map((entry) => entry.id)).toEqual(['srv-1']));

    mockGetTokens.mockResolvedValue(validTokens);
    await act(async () => {
      entityEventEmitter.emit('server_connection_changed');
    });

    await waitFor(() => expect(result.current).toEqual([]));
  });
});
