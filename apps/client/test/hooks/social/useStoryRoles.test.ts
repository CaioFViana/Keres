import { act, cleanup, renderHook, waitFor } from '@testing-library/react-native';

import { useStoryRoles } from '@/src/hooks/social/useStoryRoles';

const mockGetAllServers = jest.fn();
const mockListRoles = jest.fn();
const mockGetCollaborators = jest.fn();
const mockCreateRole = jest.fn();
const mockUpdateRole = jest.fn();
const mockDeleteRole = jest.fn();

let mockSelectedStory: { id: string; serverId: string | null } | null = {
  id: 'story-1',
  serverId: 'server-1',
};

const mockDb = {};
let mockFocusCallback: (() => void) | undefined;
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  __esModule: true,
  useFocusEffect: (callback: () => void) => {
    mockFocusCallback = callback;
  },
}));
jest.mock('@/src/db', () => ({ __esModule: true, useDrizzle: () => mockDb }));
jest.mock('@/src/services/servers/ServerService', () => ({
  __esModule: true,
  createServerService: () => ({ getAllServers: mockGetAllServers }),
}));
jest.mock('@/src/services/social/StoryPermissionService', () => ({
  __esModule: true,
  storyPermissionApi: {
    listRoles: (...args: unknown[]) => mockListRoles(...args),
    getCollaborators: (...args: unknown[]) => mockGetCollaborators(...args),
    createRole: (...args: unknown[]) => mockCreateRole(...args),
    updateRole: (...args: unknown[]) => mockUpdateRole(...args),
    deleteRole: (...args: unknown[]) => mockDeleteRole(...args),
  },
}));
jest.mock('@/src/state/story/storyStore', () => ({
  __esModule: true,
  useStoryStore: (selector?: (state: unknown) => unknown) => {
    const state = { selectedStory: mockSelectedStory };
    return selector ? selector(state) : state;
  },
}));

const SERVER = { id: 'server-1', url: 'https://example.test' };

beforeEach(() => {
  jest.clearAllMocks();
  mockSelectedStory = { id: 'story-1', serverId: 'server-1' };
  mockGetAllServers.mockResolvedValue([SERVER]);
  mockListRoles.mockResolvedValue([
    { id: 'role-1', storyId: 'story-1', name: 'Editor', grants: { Scene: 'write' }, version: 1 },
  ]);
  mockGetCollaborators.mockResolvedValue([
    { id: 'p1', userId: 'user-2', roleId: 'role-1', user: { id: 'user-2', username: 'bia' } },
    { id: 'p2', userId: 'user-3', roleId: null, user: { id: 'user-3', username: 'caio' } },
  ]);
  mockCreateRole.mockResolvedValue({ id: 'role-2' });
});

afterEach(async () => {
  await cleanup();
});

describe('useStoryRoles', () => {
  it('resolves the linked server and loads roles with their members', async () => {
    const { result } = await renderHook(() => useStoryRoles('story-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.linked).toBe(true);
    expect(result.current.server).toEqual(SERVER);
    expect(mockListRoles).toHaveBeenCalledWith(SERVER, 'story-1');
    expect(result.current.roles).toHaveLength(1);
    expect(result.current.membersOfRole('role-1').map((c) => c.userId)).toEqual(['user-2']);
    expect(result.current.membersOfRole()).toHaveLength(2);
  });

  it('reports an unlinked story without calling the roles endpoints', async () => {
    mockSelectedStory = { id: 'story-1', serverId: null };
    const { result } = await renderHook(() => useStoryRoles('story-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.linked).toBe(false);
    expect(result.current.roles).toEqual([]);
    expect(mockListRoles).not.toHaveBeenCalled();
  });

  it('flags a failed load so the screen can say so', async () => {
    mockListRoles.mockRejectedValue(new Error('boom'));
    const { result } = await renderHook(() => useStoryRoles('story-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.loadFailed).toBe(true);
  });

  it('creates through the API and reloads', async () => {
    const { result } = await renderHook(() => useStoryRoles('story-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.createRole('Guest', { Scene: 'read' });
    });
    expect(mockCreateRole).toHaveBeenCalledWith(SERVER, 'story-1', 'Guest', { Scene: 'read' });
    await waitFor(() => expect(mockListRoles.mock.calls.length).toBeGreaterThan(1));
  });

  it('reloads when the screen regains focus after the first load, so a saved role appears on return', async () => {
    const { result } = await renderHook(() => useStoryRoles('story-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const callsAfterLoad = mockListRoles.mock.calls.length;

    await act(async () => {
      mockFocusCallback?.();
    });
    await waitFor(() => expect(mockListRoles.mock.calls.length).toBeGreaterThan(callsAfterLoad));
    // The refocus reload is silent: no spinner replaces the list the person is looking at.
    expect(result.current.loading).toBe(false);
  });

  it('refuses mutations when the story is not linked', async () => {
    mockSelectedStory = { id: 'story-1', serverId: null };
    const { result } = await renderHook(() => useStoryRoles('story-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await expect(result.current.createRole('Guest', {})).rejects.toThrow('not linked');
    expect(mockCreateRole).not.toHaveBeenCalled();
  });
});
