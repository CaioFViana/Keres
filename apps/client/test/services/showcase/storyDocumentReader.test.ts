import AsyncStorage from '@react-native-async-storage/async-storage';
import { bytesToBase64 } from '@keres/shared';
import { compileStoryDocument } from '@keres/shared/manuscript/export';
import {
  clampDocumentFontScale,
  loadDocumentFontScale,
  loadDocumentPlace,
  loadDocumentProgress,
  loadDocumentSaves,
  loadDocumentSpeed,
  loadStoryDocument,
  saveDocumentFontScale,
  saveDocumentPlace,
  saveDocumentProgress,
  saveDocumentSaves,
  saveDocumentSpeed,
} from '@/src/services/showcase/storyDocumentReader';

const mockDownloadDocument = jest.fn();

jest.mock('@/src/services/api/ShowcaseApiService', () => ({
  showcaseApiService: {
    downloadDocument: (...args: unknown[]) => mockDownloadDocument(...args),
  },
}));

const source = { kind: 'guest', origin: 'https://other.example' } as never;

let compiledBytes: Uint8Array;
let counter = 0;

function ids() {
  counter += 1;
  return { storyId: `S${counter}`, publicationId: `P${counter}` };
}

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
      ],
      choices: [],
    },
    { language: 'en' },
  );
  compiledBytes = compiled.bytes;
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue(null);
  jest.spyOn(AsyncStorage, 'setItem').mockResolvedValue(undefined);
  mockDownloadDocument.mockResolvedValue(compiledBytes);
});

describe('loadStoryDocument', () => {
  it('downloads, parses and stores a fresh document, then serves the memory copy', async () => {
    const { storyId, publicationId } = ids();
    const onProgress = jest.fn();

    const loaded = await loadStoryDocument(source, storyId, publicationId, null, onProgress);

    expect(loaded.document.title).toBe('The Key');
    expect(mockDownloadDocument).toHaveBeenCalledWith(source, storyId, publicationId, null, {
      onProgress,
    });
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      `keres:story-document:${storyId}:${publicationId}`,
      bytesToBase64(compiledBytes),
    );

    const again = await loadStoryDocument(source, storyId, publicationId, null);
    expect(again).toBe(loaded);
    expect(mockDownloadDocument).toHaveBeenCalledTimes(1);
  });

  it('reads the stored copy without downloading', async () => {
    const { storyId, publicationId } = ids();
    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue(bytesToBase64(compiledBytes));

    const loaded = await loadStoryDocument(source, storyId, publicationId, undefined);

    expect(loaded.document.title).toBe('The Key');
    expect(mockDownloadDocument).not.toHaveBeenCalled();
  });

  it('downloads fresh when the stored copy is unreadable', async () => {
    const { storyId, publicationId } = ids();
    jest
      .spyOn(AsyncStorage, 'getItem')
      .mockResolvedValue(bytesToBase64(new Uint8Array([1, 2, 3, 4])));

    const loaded = await loadStoryDocument(source, storyId, publicationId, null);

    expect(loaded.document.title).toBe('The Key');
    expect(mockDownloadDocument).toHaveBeenCalledTimes(1);
  });

  it('downloads fresh when reading storage throws, and survives a failing store', async () => {
    const { storyId, publicationId } = ids();
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValue(new Error('storage down'));
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('storage full'));

    const loaded = await loadStoryDocument(source, storyId, publicationId, 'token');

    expect(loaded.document.title).toBe('The Key');
    expect(mockDownloadDocument).toHaveBeenCalledWith(source, storyId, publicationId, 'token', {
      onProgress: undefined,
    });
  });
});

describe('document progress', () => {
  it('round-trips the saved steps', async () => {
    const { storyId, publicationId } = ids();
    const steps = [
      { s: 'a', c: null },
      { s: 'b', c: 'c-key' },
    ];

    await saveDocumentProgress(storyId, publicationId, steps);

    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      `keres:story-document:progress:${storyId}:${publicationId}`,
      JSON.stringify({ steps }),
    );
    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue(JSON.stringify({ steps }));
    await expect(loadDocumentProgress(storyId, publicationId)).resolves.toEqual(steps);
  });

  it('returns null when nothing was saved', async () => {
    const { storyId, publicationId } = ids();
    await expect(loadDocumentProgress(storyId, publicationId)).resolves.toBeNull();
  });

  it('drops malformed steps and coerces a non-string choice to null', async () => {
    const { storyId, publicationId } = ids();
    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue(
      JSON.stringify({
        steps: [null, 'nope', { s: 7 }, { s: 'a', c: 3 }, { s: 'b', c: 'go' }],
      }),
    );

    await expect(loadDocumentProgress(storyId, publicationId)).resolves.toEqual([
      { s: 'a', c: null },
      { s: 'b', c: 'go' },
    ]);
  });

  it('returns null for a payload without a steps list, and when storage throws', async () => {
    const { storyId, publicationId } = ids();
    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue(JSON.stringify({ steps: 'no' }));
    await expect(loadDocumentProgress(storyId, publicationId)).resolves.toBeNull();

    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValue(new Error('down'));
    await expect(loadDocumentProgress(storyId, publicationId)).resolves.toBeNull();
  });

  it('survives a failing save', async () => {
    const { storyId, publicationId } = ids();
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('full'));
    await expect(
      saveDocumentProgress(storyId, publicationId, [{ s: 'a', c: null }]),
    ).resolves.toBeUndefined();
  });
});

describe('document linear place', () => {
  it('round-trips the saved place', async () => {
    const { storyId, publicationId } = ids();
    const place = { fraction: 0.42, sceneId: 's2', chapterId: 'ch1' };

    await saveDocumentPlace(storyId, publicationId, place);

    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      `keres:story-document:place:${storyId}:${publicationId}`,
      JSON.stringify(place),
    );
    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue(JSON.stringify(place));
    await expect(loadDocumentPlace(storyId, publicationId)).resolves.toEqual(place);
  });

  it('clamps the fraction and coerces non-string ids to null', async () => {
    const { storyId, publicationId } = ids();
    jest
      .spyOn(AsyncStorage, 'getItem')
      .mockResolvedValue(JSON.stringify({ fraction: 1.8, sceneId: 7, chapterId: 'ch' }));
    await expect(loadDocumentPlace(storyId, publicationId)).resolves.toEqual({
      fraction: 1,
      sceneId: null,
      chapterId: 'ch',
    });

    await saveDocumentPlace(storyId, publicationId, {
      fraction: -0.5,
      sceneId: null,
      chapterId: null,
    });
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      `keres:story-document:place:${storyId}:${publicationId}`,
      JSON.stringify({ fraction: 0, sceneId: null, chapterId: null }),
    );
  });

  it('returns null when nothing was saved, the fraction is not a number, or storage throws', async () => {
    const { storyId, publicationId } = ids();
    await expect(loadDocumentPlace(storyId, publicationId)).resolves.toBeNull();

    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue(JSON.stringify({ fraction: 'half' }));
    await expect(loadDocumentPlace(storyId, publicationId)).resolves.toBeNull();

    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValue(new Error('down'));
    await expect(loadDocumentPlace(storyId, publicationId)).resolves.toBeNull();
  });

  it('survives a failing save', async () => {
    const { storyId, publicationId } = ids();
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('full'));
    await expect(
      saveDocumentPlace(storyId, publicationId, { fraction: 0.5, sceneId: 's', chapterId: null }),
    ).resolves.toBeUndefined();
  });
});

describe('document manual saves', () => {
  it('round-trips the saves list', async () => {
    const { storyId, publicationId } = ids();
    const saves = [{ id: '1', name: 'Before the cellar', at: '2026-01-01', steps: [] }];

    await saveDocumentSaves(storyId, publicationId, saves);

    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      `keres:story-document:saves:${storyId}:${publicationId}`,
      JSON.stringify({ saves }),
    );
    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue(JSON.stringify({ saves }));
    await expect(loadDocumentSaves(storyId, publicationId)).resolves.toEqual(saves);
  });

  it('returns an empty list when nothing was saved or the payload has no list', async () => {
    const { storyId, publicationId } = ids();
    await expect(loadDocumentSaves(storyId, publicationId)).resolves.toEqual([]);

    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue(JSON.stringify({ saves: 'no' }));
    await expect(loadDocumentSaves(storyId, publicationId)).resolves.toEqual([]);
  });

  it('returns an empty list when storage throws, and survives a failing save', async () => {
    const { storyId, publicationId } = ids();
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValue(new Error('down'));
    await expect(loadDocumentSaves(storyId, publicationId)).resolves.toEqual([]);

    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('full'));
    await expect(saveDocumentSaves(storyId, publicationId, [])).resolves.toBeUndefined();
  });
});

describe('document text speed', () => {
  it('defaults to instant, reads a stored choice and ignores unknown values', async () => {
    await expect(loadDocumentSpeed()).resolves.toBe('instant');

    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue('slow');
    await expect(loadDocumentSpeed()).resolves.toBe('slow');

    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue('ludicrous');
    await expect(loadDocumentSpeed()).resolves.toBe('instant');
  });

  it('defaults to instant when storage throws', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValue(new Error('down'));
    await expect(loadDocumentSpeed()).resolves.toBe('instant');
  });

  it('saves the choice and survives a failing save', async () => {
    await saveDocumentSpeed('fast');
    expect(AsyncStorage.setItem).toHaveBeenCalledWith('keres:story-document-speed', 'fast');

    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('full'));
    await expect(saveDocumentSpeed('normal')).resolves.toBeUndefined();
  });
});

describe('document font scale', () => {
  it('defaults to 1, reads a stored choice and clamps it into range and steps', async () => {
    await expect(loadDocumentFontScale()).resolves.toBe(1);

    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue('1.3');
    await expect(loadDocumentFontScale()).resolves.toBeCloseTo(1.3);

    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue('9');
    await expect(loadDocumentFontScale()).resolves.toBe(1.6);

    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue('0.1');
    await expect(loadDocumentFontScale()).resolves.toBe(0.8);

    jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue('big');
    await expect(loadDocumentFontScale()).resolves.toBe(1);
  });

  it('defaults to 1 when storage throws', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValue(new Error('down'));
    await expect(loadDocumentFontScale()).resolves.toBe(1);
  });

  it('clamps on save and survives a failing save', async () => {
    await saveDocumentFontScale(1.25);
    expect(AsyncStorage.setItem).toHaveBeenCalledWith('keres:story-document-font-scale', '1.3');

    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('full'));
    await expect(saveDocumentFontScale(1.1)).resolves.toBeUndefined();
  });

  it('snaps the pure clamp to steps and rejects non-finite values', () => {
    expect(clampDocumentFontScale(1.14)).toBeCloseTo(1.1);
    expect(clampDocumentFontScale(1.16)).toBeCloseTo(1.2);
    expect(clampDocumentFontScale(Number.NaN)).toBe(1);
    expect(clampDocumentFontScale(Number.POSITIVE_INFINITY)).toBe(1);
  });
});
