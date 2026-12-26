import { act, renderHook, waitFor } from '@testing-library/react-native';
import { StoryDocumentReadError, type StoryDocument } from '@keres/shared';
import { compileStoryDocument } from '@keres/shared/manuscript/export';
import { useStoryDocumentReader } from '@/src/screens/showcase/useStoryDocumentReader';

const mockLoadStoryDocument = jest.fn();
const mockLoadProgress = jest.fn();
const mockLoadSaves = jest.fn();
const mockLoadSpeed = jest.fn();
const mockSaveProgress = jest.fn();
const mockSaveSaves = jest.fn();
const mockSaveSpeed = jest.fn();

jest.mock('@/src/services/showcase/storyDocumentReader', () => ({
  loadStoryDocument: (...args: unknown[]) => mockLoadStoryDocument(...args),
  loadDocumentProgress: (...args: unknown[]) => mockLoadProgress(...args),
  loadDocumentSaves: (...args: unknown[]) => mockLoadSaves(...args),
  loadDocumentSpeed: (...args: unknown[]) => mockLoadSpeed(...args),
  saveDocumentProgress: (...args: unknown[]) => mockSaveProgress(...args),
  saveDocumentSaves: (...args: unknown[]) => mockSaveSaves(...args),
  saveDocumentSpeed: (...args: unknown[]) => mockSaveSpeed(...args),
}));

const source = { kind: 'guest', origin: 'https://other.example' } as never;

let document: StoryDocument;

beforeAll(async () => {
  const compiled = await compileStoryDocument(
    {
      storyTitle: 'The Key',
      storyType: 'branching',
      chapters: [],
      scenes: [
        {
          id: 'a',
          chapterId: null,
          name: 'Hall',
          index: 1,
          body: 'You stand in the hall.',
          isDeleted: false,
          isStart: true,
        },
        {
          id: 'b',
          chapterId: null,
          name: 'Cellar',
          index: 2,
          body: 'Damp stone.',
          isDeleted: false,
        },
      ],
      choices: [
        { id: 'c-key', sceneId: 'a', nextSceneId: 'b', text: 'Fetch the key' },
        { id: 'c-back', sceneId: 'b', nextSceneId: 'a', text: 'Return upstairs' },
      ],
      rules: {
        items: [{ id: 'key', name: 'Brass Key' }],
        effects: [
          {
            entityType: 'Choice',
            entityId: 'c-key',
            effectType: 'itemGrant',
            itemId: 'key',
            triggerName: null,
            isDeleted: false,
          },
        ],
        groups: [],
        checks: [],
      },
    },
    { language: 'en' },
  );
  document = compiled.document;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockLoadStoryDocument.mockResolvedValue({ document, mediaUriById: {} });
  mockLoadProgress.mockResolvedValue(null);
  mockLoadSaves.mockResolvedValue([]);
  mockLoadSpeed.mockResolvedValue('instant');
  mockSaveProgress.mockResolvedValue(undefined);
  mockSaveSaves.mockResolvedValue(undefined);
  mockSaveSpeed.mockResolvedValue(undefined);
});

/** State updates from the reader callbacks flush reliably inside an awaited async act. */
async function invoke(fn: () => void) {
  await act(async () => fn());
}

async function readyHook() {
  const hook = await renderHook(() => useStoryDocumentReader(source, 'S1', 'P1', null));
  await waitFor(() => expect(hook.result.current.state.status).toBe('ready'));
  return hook;
}

describe('useStoryDocumentReader', () => {
  it('asks nothing while there is no source', async () => {
    const { result } = await renderHook(() => useStoryDocumentReader(null, 'S1', 'P1', null));

    expect(result.current.state).toEqual({ status: 'loading', progress: null });
    expect(result.current.document).toBeNull();
    expect(result.current.isChoiceAvailable('c-key')).toBe(false);
    expect(mockLoadStoryDocument).not.toHaveBeenCalled();
  });

  it('reports download progress while loading', async () => {
    let resolveLoad: ((value: unknown) => void) | undefined;
    mockLoadStoryDocument.mockImplementation(
      (...args: unknown[]) =>
        new Promise((resolve) => {
          (args[4] as (fraction: number) => void)?.(0.5);
          resolveLoad = resolve;
        }),
    );
    const { result } = await renderHook(() => useStoryDocumentReader(source, 'S1', 'P1', null));

    await waitFor(() => expect(result.current.state).toEqual({ status: 'loading', progress: 0.5 }));
    resolveLoad?.({ document, mediaUriById: {} });
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
  });

  it('loads fresh when no progress was saved, keeping device saves and speed', async () => {
    mockLoadSaves.mockResolvedValue([{ id: '1', name: 'Saved', at: 'now', steps: [] }]);
    mockLoadSpeed.mockResolvedValue('slow');

    const { result } = await readyHook();

    expect(result.current.steps).toEqual([]);
    expect(result.current.saves).toEqual([{ id: '1', name: 'Saved', at: 'now', steps: [] }]);
    expect(result.current.speed).toBe('slow');
    expect(mockLoadStoryDocument).toHaveBeenCalledWith(
      source,
      'S1',
      'P1',
      null,
      expect.any(Function),
    );
  });

  it('replays the saved path, inventory included', async () => {
    mockLoadProgress.mockResolvedValue([
      { s: 'a', c: null },
      { s: 'b', c: 'c-key' },
    ]);

    const { result } = await readyHook();

    expect(result.current.steps).toEqual([
      { s: 'a', c: null },
      { s: 'b', c: 'c-key' },
    ]);
    expect(result.current.readingState.inventory).toContain('key');
  });

  it('maps load failures to the reader error kinds', async () => {
    for (const [error, kind] of [
      [new StoryDocumentReadError('unsupported_version', 'x'), 'unsupported'],
      [new StoryDocumentReadError('too_large', 'x'), 'too_large'],
      [new StoryDocumentReadError('invalid_format', 'x'), 'invalid'],
      [new StoryDocumentReadError('unreadable', 'x'), 'invalid'],
      [new Error('boom'), 'failed'],
    ] as const) {
      mockLoadStoryDocument.mockRejectedValueOnce(error);
      const { result, unmount } = await renderHook(() =>
        useStoryDocumentReader(source, 'S1', 'P1', null),
      );
      await waitFor(() => expect(result.current.state).toEqual({ status: 'error', error: kind }));
      await unmount();
    }
  });

  it('begins, chooses, goes back and restarts, persisting every step', async () => {
    const { result } = await readyHook();

    await invoke(() => result.current.begin('missing'));
    expect(result.current.steps).toEqual([]);

    await invoke(() => result.current.begin('a'));
    expect(result.current.steps).toEqual([{ s: 'a', c: null }]);
    expect(mockSaveProgress).toHaveBeenLastCalledWith('S1', 'P1', [{ s: 'a', c: null }]);

    await invoke(() => result.current.choose('nope'));
    expect(result.current.steps).toEqual([{ s: 'a', c: null }]);

    expect(result.current.isChoiceAvailable('c-key')).toBe(true);
    await invoke(() => result.current.choose('c-key'));
    expect(result.current.steps).toEqual([
      { s: 'a', c: null },
      { s: 'b', c: 'c-key' },
    ]);
    expect(result.current.readingState.inventory).toContain('key');

    await invoke(() => result.current.back());
    expect(result.current.steps).toEqual([{ s: 'a', c: null }]);
    expect(result.current.readingState.inventory).toEqual([]);

    await invoke(() => result.current.restart());
    expect(result.current.steps).toEqual([]);
    expect(result.current.readingState.inventory).toEqual([]);
  });

  it('ignores back with fewer than two steps and choose with no current scene', async () => {
    const { result } = await readyHook();

    await invoke(() => result.current.choose('c-key'));
    expect(result.current.steps).toEqual([]);

    await invoke(() => result.current.begin('a'));
    await invoke(() => result.current.back());
    expect(result.current.steps).toEqual([{ s: 'a', c: null }]);
  });

  it('restores a saved path and ignores one that does not replay', async () => {
    const { result } = await readyHook();
    const path = [
      { s: 'a', c: null },
      { s: 'b', c: 'c-key' },
    ];

    await invoke(() => result.current.restoreSteps(path));
    expect(result.current.steps).toEqual(path);
    expect(result.current.readingState.inventory).toContain('key');

    await invoke(() => result.current.restoreSteps([{ s: 'missing', c: null }]));
    expect(result.current.steps).toEqual(path);
  });

  it('creates and deletes manual saves, dropping the autosave entry', async () => {
    mockLoadSaves.mockResolvedValue([{ id: 'auto', name: 'Autosave', at: 'now', steps: [] }]);
    const { result } = await readyHook();

    await invoke(() => result.current.createSave('Too early'));
    expect(result.current.saves).toEqual([{ id: 'auto', name: 'Autosave', at: 'now', steps: [] }]);

    await invoke(() => result.current.begin('a'));
    await invoke(() => result.current.createSave('  '));
    expect(result.current.saves).toHaveLength(1);
    expect(result.current.saves[0]?.name).not.toBe('');
    expect(result.current.saves[0]?.steps).toEqual([{ s: 'a', c: null }]);
    expect(mockSaveSaves).toHaveBeenCalledWith('S1', 'P1', result.current.saves);

    const id = result.current.saves[0]?.id;
    await invoke(() => result.current.createSave('Second'));
    expect(result.current.saves).toHaveLength(2);
    await invoke(() => result.current.deleteSave(id as string));
    expect(result.current.saves.map((save) => save.name)).toEqual(['Second']);
  });

  it('gives two saves made in the same millisecond distinct ids', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    try {
      const { result } = await readyHook();
      await invoke(() => result.current.begin('a'));
      await invoke(() => result.current.createSave('First'));
      await invoke(() => result.current.createSave('Second'));

      expect(result.current.saves.map((save) => save.name)).toEqual(['First', 'Second']);
      expect(result.current.saves[0]?.id).not.toBe(result.current.saves[1]?.id);
    } finally {
      now.mockRestore();
    }
  });

  it('remembers the chosen text speed', async () => {
    const { result } = await readyHook();

    await invoke(() => result.current.setSpeed('fast'));

    expect(result.current.speed).toBe('fast');
    expect(mockSaveSpeed).toHaveBeenCalledWith('fast');
  });
});
