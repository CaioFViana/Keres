import { useBackgroundCheckDiagnosticsStore } from '@/src/state/ui/backgroundCheckDiagnosticsStore';

const mockStorage = new Map<string, string>();
const mockGetItem = jest.fn(async (key: string) => mockStorage.get(key) ?? null);
const mockSetItem = jest.fn(async (key: string, value: string) => {
  mockStorage.set(key, value);
});
const mockRemoveItem = jest.fn(async (key: string) => {
  mockStorage.delete(key);
});

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: (...args: [string]) => mockGetItem(...args),
    setItem: (...args: [string, string]) => mockSetItem(...args),
    removeItem: (...args: [string]) => mockRemoveItem(...args),
  },
}));

const store = () => useBackgroundCheckDiagnosticsStore.getState();

beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  useBackgroundCheckDiagnosticsStore.setState({ last: null });
});

describe('backgroundCheckDiagnosticsStore', () => {
  it('reads as never-ran before any check is recorded', async () => {
    await store().hydrate();
    expect(store().last).toBeNull();
  });

  it('persists a successful check record and hydrates it back', async () => {
    const record = {
      ranAt: '2026-12-31T01:00:00.000Z',
      ok: true,
      serversChecked: 2,
      notificationsPosted: 1,
      error: null,
    };
    await store().record(record);
    expect(store().last).toEqual(record);
    expect(mockSetItem).toHaveBeenCalledWith(
      '@keres/background-check-diagnostics',
      JSON.stringify(record),
    );
  });

  it('persists a failed check record with the error message', async () => {
    const record = {
      ranAt: '2026-12-31T01:00:00.000Z',
      ok: false,
      serversChecked: 0,
      notificationsPosted: 0,
      error: 'boom',
    };
    await store().record(record);
    expect(store().last).toEqual(record);
  });

  it('never throws when the write fails', async () => {
    mockSetItem.mockRejectedValueOnce(new Error('disk full'));
    await expect(
      store().record({
        ranAt: '2026-12-31T01:00:00.000Z',
        ok: true,
        serversChecked: 1,
        notificationsPosted: 0,
        error: null,
      }),
    ).resolves.toBeUndefined();
  });

  it('reads a corrupt entry as never-ran', async () => {
    mockStorage.set('@keres/background-check-diagnostics', '{"ranAt":42}');
    await store()
      .hydrate()
      .catch(() => undefined);
    expect(store().last).toBeNull();
  });
});
