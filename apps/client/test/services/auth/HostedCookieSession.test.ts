/**
 * @jest-environment ./test/helpers/jsdomEnvironment.js
 */
import axios from 'axios';
import {
  probeHostedSession,
  restoreHostedCookieSession,
} from '@/src/services/auth/HostedCookieSession';
import { usesHttpOnlyCookieSession } from '@/src/services/auth/browserCookieSession';
import apiClient from '@/src/services/api/apiClient';

jest.mock('@/src/services/auth/browserCookieSession', () => ({
  usesHttpOnlyCookieSession: jest.fn(),
  hostedApiOrigin: jest.fn(() => 'http://localhost:3000'),
}));
jest.mock('@/src/state/app/userSettingsStore', () => ({
  useUserSettingsStore: { getState: () => mockSettings },
}));
jest.mock('@/src/services/api/apiClient', () => ({
  __esModule: true,
  default: { setBaseUrl: jest.fn(), setActiveServer: jest.fn() },
  apiUrl: (serverUrl: string, endpoint: string) =>
    `${serverUrl.replace(/\/+$/, '')}/api${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`,
}));
jest.mock('@/src/services/servers/ServerService', () => ({
  createServerService: jest.fn(() => ({
    createServer: mockCreateServer,
    getServerByUrl: mockGetServerByUrl,
    updateServer: mockUpdateServer,
  })),
}));

const mockSettings = { setActiveServer: jest.fn() };
const mockCreateServer = jest.fn();
const mockGetServerByUrl = jest.fn();
const mockUpdateServer = jest.fn();
const usesCookie = usesHttpOnlyCookieSession as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  usesCookie.mockReturnValue(true);
});

it('does nothing outside the hosted cookie session', async () => {
  usesCookie.mockReturnValue(false);
  const db = {} as never;
  await expect(restoreHostedCookieSession(db)).resolves.toBeNull();
  expect(mockCreateServer).not.toHaveBeenCalled();
});

it('creates a local server record from GET /api/auth/me', async () => {
  const created = {
    id: 'server-1',
    url: 'http://localhost:3000',
    idUser: 'user-1',
    userName: 'ana',
    tag: 'ana',
    name: 'localhost:3000',
  };
  mockGetServerByUrl.mockResolvedValueOnce(undefined);
  mockCreateServer.mockResolvedValueOnce(created);
  const db = {} as never;
  jest.spyOn(axios, 'get').mockResolvedValueOnce({
    status: 200,
    data: { userId: 'user-1', username: 'ana', tag: 'ana' },
  });

  await expect(restoreHostedCookieSession(db)).resolves.toEqual(created);
  expect(axios.get).toHaveBeenCalledWith(
    'http://localhost:3000/api/auth/me',
    expect.objectContaining({ timeout: 5000 }),
  );
  expect(mockCreateServer).toHaveBeenCalledWith(
    expect.objectContaining({
      idUser: 'user-1',
      url: 'http://localhost:3000',
    }),
  );
  expect(apiClient.setBaseUrl).toHaveBeenCalledWith('http://localhost:3000');
  expect(mockSettings.setActiveServer).toHaveBeenCalledWith(created);
});

it('updates the existing local server when the origin is already registered', async () => {
  const existing = {
    id: 'server-1',
    url: 'http://localhost:3000/',
    idUser: 'old',
    userName: 'old',
    tag: 'old',
    name: 'localhost:3000',
  };
  mockGetServerByUrl.mockResolvedValueOnce(existing);
  mockUpdateServer.mockResolvedValueOnce(undefined);
  const db = {} as never;
  jest.spyOn(axios, 'get').mockResolvedValueOnce({
    status: 200,
    data: { userId: 'user-1', username: 'ana', tag: 'ana' },
  });

  await expect(restoreHostedCookieSession(db)).resolves.toMatchObject({
    id: 'server-1',
    idUser: 'user-1',
    userName: 'ana',
    tag: 'ana',
  });
  expect(mockCreateServer).not.toHaveBeenCalled();
  expect(mockUpdateServer).toHaveBeenCalledWith(
    'server-1',
    expect.objectContaining({ idUser: 'user-1', userName: 'ana', tag: 'ana' }),
  );
});

it('ignores a missing session', async () => {
  const db = {} as never;
  jest
    .spyOn(axios, 'get')
    .mockResolvedValueOnce({ status: 401, data: { message: 'Unauthorized' } });
  await expect(restoreHostedCookieSession(db)).resolves.toBeNull();
  expect(mockCreateServer).not.toHaveBeenCalled();
});

it('ignores a session check that never answers', async () => {
  const db = {} as never;
  jest.spyOn(axios, 'get').mockRejectedValueOnce(new Error('offline'));
  await expect(restoreHostedCookieSession(db)).resolves.toBeNull();
  expect(mockCreateServer).not.toHaveBeenCalled();
});

describe('probeHostedSession', () => {
  it('reports a living session with who it belongs to', async () => {
    jest.spyOn(axios, 'get').mockResolvedValueOnce({
      status: 200,
      data: { userId: 'user-1', username: 'ana', tag: 'ana' },
    });
    await expect(probeHostedSession('http://localhost:3000')).resolves.toEqual({
      status: 'valid',
      me: { userId: 'user-1', username: 'ana', tag: 'ana' },
    });
  });

  it('reports a refused session as invalid', async () => {
    jest.spyOn(axios, 'get').mockResolvedValueOnce({ status: 401, data: {} });
    await expect(probeHostedSession('http://localhost:3000')).resolves.toEqual({
      status: 'invalid',
    });
  });

  it('reports an unanswered probe as unknown, never as invalid', async () => {
    jest.spyOn(axios, 'get').mockRejectedValueOnce(new Error('offline'));
    await expect(probeHostedSession('http://localhost:3000')).resolves.toEqual({
      status: 'unknown',
    });
    jest.spyOn(axios, 'get').mockResolvedValueOnce({ status: 503, data: {} });
    await expect(probeHostedSession('http://localhost:3000')).resolves.toEqual({
      status: 'unknown',
    });
  });
});
