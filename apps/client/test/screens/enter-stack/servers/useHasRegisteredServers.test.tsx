import { act, cleanup, renderHook, waitFor } from '@testing-library/react-native';
import { useHasRegisteredServers } from '@/src/screens/enter-stack/servers/useHasRegisteredServers';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';

const mockDrizzle = {};
const mockGetAllServers = jest.fn();

jest.mock('@/src/db', () => ({
  useDrizzle: () => mockDrizzle,
}));

jest.mock('@/src/services/servers/ServerService', () => ({
  createServerService: () => ({
    getAllServers: (...args: unknown[]) => mockGetAllServers(...args),
  }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockGetAllServers.mockResolvedValue([]);
});

afterEach(async () => {
  await cleanup();
});

describe('useHasRegisteredServers', () => {
  it('is false while no server is registered', async () => {
    const { result } = await renderHook(() => useHasRegisteredServers());

    await waitFor(() => expect(mockGetAllServers).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current).toBe(false);
  });

  it('is true once a server is registered', async () => {
    mockGetAllServers.mockResolvedValue([{ id: 'srv-1' }]);
    const { result } = await renderHook(() => useHasRegisteredServers());

    await waitFor(() => expect(result.current).toBe(true));
  });

  it('follows a registration and a removal while the app runs', async () => {
    const { result } = await renderHook(() => useHasRegisteredServers());
    await waitFor(() => expect(mockGetAllServers).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current).toBe(false);

    mockGetAllServers.mockResolvedValue([{ id: 'srv-1' }]);
    await act(async () => {
      entityEventEmitter.emit('server_connection_changed');
    });
    await waitFor(() => expect(result.current).toBe(true));

    mockGetAllServers.mockResolvedValue([]);
    await act(async () => {
      entityEventEmitter.emit('server_connection_changed');
    });
    await waitFor(() => expect(result.current).toBe(false));
  });
});
