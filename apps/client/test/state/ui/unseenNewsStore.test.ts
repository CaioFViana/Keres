import { useUnseenNewsStore } from '@/src/state/ui/unseenNewsStore';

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

const T1 = '2026-12-01T00:00:00.000Z';
const T2 = '2026-12-02T00:00:00.000Z';
const T3 = '2026-12-03T00:00:00.000Z';
const store = () => useUnseenNewsStore.getState();
/** The dot's own reading: an observed post newer than anything marked seen. */
const hasUnseen = () => {
  const { latestAt, seenAt } = store();
  return latestAt !== null && (seenAt === null || latestAt > seenAt);
};

beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  store().reset();
  jest.clearAllMocks();
});

describe('unseenNewsStore', () => {
  it('takes what was already published the first time as seen', async () => {
    await store().observe(T1);

    expect(store().seenAt).toBe(T1);
    expect(hasUnseen()).toBe(false);
  });

  it('marks a later post unseen until News is opened', async () => {
    await store().observe(T1);
    await store().observe(T2);
    expect(hasUnseen()).toBe(true);

    await store().markSeen();
    expect(store().seenAt).toBe(T2);
    expect(hasUnseen()).toBe(false);
  });

  it('does not resurrect the dot when a slow probe lands after the feed already showed the post', async () => {
    await store().observe(T1);

    // The person opens News; the feed itself loads a newer official post (T3) before the
    // drawer's probe - still in flight against a slow server - reports anything.
    await store().markSeen(T3);
    await store().observe(T3);

    expect(store().seenAt).toBe(T3);
    expect(hasUnseen()).toBe(false);
  });

  it('never moves either mark backwards', async () => {
    await store().observe(T2);
    await store().markSeen(T3);
    await store().observe(T1);
    await store().markSeen(T1);

    // The seen mark takes T3; the observed mark only ever moves by observing, and never back.
    expect(store().latestAt).toBe(T2);
    expect(store().seenAt).toBe(T3);
    expect(hasUnseen()).toBe(false);
  });
});
