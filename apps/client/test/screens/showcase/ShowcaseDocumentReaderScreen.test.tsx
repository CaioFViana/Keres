import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, ScrollView, StyleSheet } from 'react-native';
import type { StoryDocument } from '@keres/shared';
import { compileStoryDocument } from '@keres/shared/manuscript/export';
import ShowcaseDocumentReaderScreen from '@/src/screens/showcase/ShowcaseDocumentReaderScreen';

const mockGoBack = jest.fn();
const mockHeader = jest.fn();
const mockLoadStoryDocument = jest.fn();
const mockLoadProgress = jest.fn();
const mockLoadSaves = jest.fn();
const mockLoadSpeed = jest.fn();
const mockSaveProgress = jest.fn();
const mockSaveSaves = jest.fn();
const mockSaveSpeed = jest.fn();
const mockLoadPlace = jest.fn();
const mockSavePlace = jest.fn();
const mockLoadFontScale = jest.fn();
const mockSaveFontScale = jest.fn();
const mockRoute: { params: Record<string, unknown> } = {
  params: {
    storyId: 'S1',
    publicationId: 'P1',
    unlockToken: null,
    serverId: undefined,
    guestOrigin: undefined,
  },
};
const mockSourceState: { source: unknown; missing: boolean } = {
  source: { kind: 'guest', origin: 'https://other.example' },
  missing: false,
};

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  __esModule: true,
  useSafeAreaInsets: jest.fn(() => ({ top: 0, right: 0, bottom: 0, left: 0 })),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: (...args: unknown[]) => mockGoBack(...args) }),
  useRoute: () => mockRoute,
}));
jest.mock('@/src/theme', () => {
  const actual = jest.requireActual('@/src/theme');
  return {
    ...actual,
    useTheme: () => ({
      isDarkMode: false,
      setTheme: jest.fn(),
      colors: {
        primary: '#0000ff',
        onPrimary: '#ffffff',
        primaryContainer: '#e0e0ff',
        onPrimaryContainer: '#000088',
        secondary: '#00aa00',
        onSecondary: '#ffffff',
        text: '#111111',
        textSecondary: '#555555',
        background: '#ffffff',
        surface: '#f5f5f5',
        border: '#cccccc',
        error: '#ff0000',
        onError: '#ffffff',
        accent: '#ff8800',
        onAccent: '#000000',
        notification: '#00aaff',
        onNotification: '#000000',
        shadow: '#000000',
      },
    }),
  };
});
jest.mock('@/src/hooks/nav/useScreenHeader', () => ({
  useScreenHeader: (options: unknown) => mockHeader(options),
}));
jest.mock('@/src/hooks/nav/useBackButtonHandler', () => ({ useBackButtonHandler: () => {} }));
jest.mock('@/src/screens/showcase/useShowcaseSource', () => ({
  useShowcaseSource: () => mockSourceState,
}));
jest.mock('@/src/services/showcase/storyDocumentReader', () => ({
  loadStoryDocument: (...args: unknown[]) => mockLoadStoryDocument(...args),
  loadDocumentProgress: (...args: unknown[]) => mockLoadProgress(...args),
  loadDocumentSaves: (...args: unknown[]) => mockLoadSaves(...args),
  loadDocumentSpeed: (...args: unknown[]) => mockLoadSpeed(...args),
  saveDocumentProgress: (...args: unknown[]) => mockSaveProgress(...args),
  saveDocumentSaves: (...args: unknown[]) => mockSaveSaves(...args),
  saveDocumentSpeed: (...args: unknown[]) => mockSaveSpeed(...args),
  loadDocumentPlace: (...args: unknown[]) => mockLoadPlace(...args),
  saveDocumentPlace: (...args: unknown[]) => mockSavePlace(...args),
  loadDocumentFontScale: (...args: unknown[]) => mockLoadFontScale(...args),
  saveDocumentFontScale: (...args: unknown[]) => mockSaveFontScale(...args),
  DOCUMENT_FONT_SCALE_STEP: 0.1,
  clampDocumentFontScale: (value: number) =>
    Number.isFinite(value) ? Math.min(1.6, Math.max(0.8, Math.round(value / 0.1) * 0.1)) : 1,
}));

let branching: StoryDocument;
let linear: StoryDocument;

beforeAll(async () => {
  const scene = (
    id: string,
    name: string,
    index: number,
    body: string,
    overrides: Record<string, unknown> = {},
  ) => ({ id, chapterId: null, name, index, body, isDeleted: false, ...overrides });
  const compiledBranching = await compileStoryDocument(
    {
      storyTitle: 'The Key',
      storyType: 'branching',
      chapters: [],
      scenes: [
        scene('a', 'Hall', 1, 'You stand in the ^^hall^^, %%cold%%.', { isStart: true }),
        scene('b', 'Cellar', 2, 'Damp stone.'),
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
    { language: 'en', includeSceneNames: true },
  );
  branching = compiledBranching.document;
  const compiledLinear = await compileStoryDocument(
    {
      storyTitle: 'A Tale',
      storyType: 'linear',
      chapters: [{ id: 'ch1', name: 'Opening', index: 1, type: 'chapter' }],
      scenes: [
        { ...scene('s1', 'First', 1, 'Once upon a time.'), chapterId: 'ch1' },
        { ...scene('s2', 'Second', 2, 'And then.'), chapterId: 'ch1' },
      ],
      choices: [],
    },
    { language: 'en', includeSceneNames: true },
  );
  linear = compiledLinear.document;
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  mockLoadStoryDocument.mockResolvedValue({ document: branching, mediaUriById: {} });
  mockLoadProgress.mockResolvedValue(null);
  mockLoadSaves.mockResolvedValue([]);
  mockLoadSpeed.mockResolvedValue('instant');
  mockSaveProgress.mockResolvedValue(undefined);
  mockSaveSaves.mockResolvedValue(undefined);
  mockSaveSpeed.mockResolvedValue(undefined);
  mockLoadPlace.mockResolvedValue(null);
  mockSavePlace.mockResolvedValue(undefined);
  mockLoadFontScale.mockResolvedValue(1);
  mockSaveFontScale.mockResolvedValue(undefined);
  mockSourceState.source = { kind: 'guest', origin: 'https://other.example' };
  mockSourceState.missing = false;
});

async function renderScreen() {
  return render(<ShowcaseDocumentReaderScreen />);
}

describe('ShowcaseDocumentReaderScreen', () => {
  it('plays a branching document: begin, choose, inventory, back, path, saves, restart', async () => {
    const labels = branching.labels;
    const view = await renderScreen();

    await waitFor(() => expect(view.getByText('The Key')).toBeTruthy());
    await fireEvent.press(view.getByText(labels.newGame));

    await waitFor(() => expect(view.getByText('Hall')).toBeTruthy());
    expect(view.getByText('You stand in the ^^hall^^, %%cold%%.')).toBeTruthy();
    expect(view.getByText('Fetch the key')).toBeTruthy();

    // Nothing carried yet.
    await fireEvent.press(view.getByText(labels.inventory));
    await waitFor(() => expect(view.getByText(labels.inventoryEmpty)).toBeTruthy());

    await fireEvent.press(view.getByText('Fetch the key'));
    await waitFor(() => expect(view.getByText('Damp stone.')).toBeTruthy());
    await waitFor(() => expect(view.getByText('Brass Key')).toBeTruthy());

    await fireEvent.press(view.getByText(labels.back));
    await waitFor(() => expect(view.queryByText('Damp stone.')).toBeNull());

    await fireEvent.press(view.getByText(labels.path));
    await waitFor(() => expect(view.getByText('1. Hall')).toBeTruthy());

    await fireEvent.press(view.getByText(labels.saves));
    await waitFor(() => expect(view.getByText(labels.noSaves)).toBeTruthy());
    expect(view.getByText(labels.autosave)).toBeTruthy();
    await fireEvent.changeText(view.getByPlaceholderText(labels.saveName), 'My save');
    await fireEvent.press(view.getByText(labels.save));
    await waitFor(() => expect(view.getByText('My save')).toBeTruthy());
    expect(mockSaveSaves).toHaveBeenCalled();

    await fireEvent.press(view.getByText(labels.remove));
    await waitFor(() => expect(view.getByText(labels.noSaves)).toBeTruthy());

    await fireEvent.press(view.getByText(labels.restart));
    await waitFor(() => expect(view.getByText(labels.newGame)).toBeTruthy());
    expect(mockHeader).toHaveBeenCalledWith(expect.objectContaining({ title: 'The Key' }));
  });

  it('saves the chosen text speed from the appearance panel', async () => {
    const view = await renderScreen();
    await waitFor(() => expect(view.getByText('The Key')).toBeTruthy());

    await fireEvent.press(view.getByText(branching.labels.appearance));
    await waitFor(() => expect(view.getByText('reader_text_speed')).toBeTruthy());
    await fireEvent.press(view.getByText('reader_speed_fast'));

    await waitFor(() => expect(mockSaveSpeed).toHaveBeenCalledWith('fast'));
  });

  it('shows the end mark in a scene with no choices left', async () => {
    const endDoc = JSON.parse(JSON.stringify(branching)) as StoryDocument;
    const cellar = endDoc.scenes.find((scene) => scene.id === 'b');
    if (cellar) cellar.choices = [];
    mockLoadStoryDocument.mockResolvedValue({ document: endDoc, mediaUriById: {} });

    const view = await renderScreen();
    await waitFor(() => expect(view.getByText('The Key')).toBeTruthy());
    await fireEvent.press(view.getByText(branching.labels.newGame));
    await waitFor(() => expect(view.getByText('Fetch the key')).toBeTruthy());
    await fireEvent.press(view.getByText('Fetch the key'));

    await waitFor(() => expect(view.getByText(branching.labels.theEnd)).toBeTruthy());
  });

  it('disables a choice that leads nowhere', async () => {
    const stuckDoc = JSON.parse(JSON.stringify(branching)) as StoryDocument;
    const hall = stuckDoc.scenes.find((scene) => scene.id === 'a');
    if (hall?.choices[0]) hall.choices[0].to = null;
    mockLoadStoryDocument.mockResolvedValue({ document: stuckDoc, mediaUriById: {} });

    const view = await renderScreen();
    await waitFor(() => expect(view.getByText('The Key')).toBeTruthy());
    await fireEvent.press(view.getByText(branching.labels.newGame));
    await waitFor(() => expect(view.getByText('Fetch the key')).toBeTruthy());

    await fireEvent.press(view.getByText('Fetch the key'));
    expect(view.queryByText('Damp stone.')).toBeNull();
    expect(view.getByText('Hall')).toBeTruthy();
  });

  it('offers the prompt text on the start options, and says when there are none', async () => {
    const prompted = JSON.parse(JSON.stringify(branching)) as StoryDocument;
    prompted.start.prompt = 'Choose wisely';
    mockLoadStoryDocument.mockResolvedValue({ document: prompted, mediaUriById: {} });

    const view = await renderScreen();
    await waitFor(() => expect(view.getByText('Choose wisely')).toBeTruthy());
    expect(view.getByText('Begin')).toBeTruthy();
    await view.unmount();

    const empty = JSON.parse(JSON.stringify(branching)) as StoryDocument;
    empty.start.options = [];
    mockLoadStoryDocument.mockResolvedValue({ document: empty, mediaUriById: {} });
    const emptyView = await renderScreen();
    await waitFor(() => expect(emptyView.getByText(branching.labels.empty)).toBeTruthy());
  });

  it('reads a linear document from top to bottom, chapters included', async () => {
    mockLoadStoryDocument.mockResolvedValue({ document: linear, mediaUriById: {} });

    const view = await renderScreen();

    await waitFor(() => expect(view.getByText('A Tale')).toBeTruthy());
    expect(view.getByText('Opening')).toBeTruthy();
    expect(view.getByText('First')).toBeTruthy();
    expect(view.getByText('Once upon a time.')).toBeTruthy();
    expect(view.getByText('Second')).toBeTruthy();
    expect(view.getByText('And then.')).toBeTruthy();
    expect(view.queryByText(linear.labels.back)).toBeNull();
  });

  const scrollViewOf = (view: Awaited<ReturnType<typeof render>>) =>
    view.container.queryAll((node) => node.type === 'RCTScrollView')[0];

  it('keeps the linear reading place as the reader scrolls', async () => {
    mockLoadStoryDocument.mockResolvedValue({ document: linear, mediaUriById: {} });
    const view = await renderScreen();
    await waitFor(() => expect(view.getByText('A Tale')).toBeTruthy());

    await fireEvent.scroll(scrollViewOf(view), {
      nativeEvent: {
        contentOffset: { x: 0, y: 500 },
        contentSize: { width: 400, height: 2000 },
        layoutMeasurement: { width: 400, height: 1000 },
      },
    });

    await waitFor(
      () =>
        expect(mockSavePlace).toHaveBeenCalledWith('S1', 'P1', {
          fraction: 0.5,
          sceneId: null,
          chapterId: null,
        }),
      { timeout: 3000 },
    );
  });

  it('silently returns to where the reader left off on reopening', async () => {
    const scrollTo = jest
      .spyOn(ScrollView.prototype as unknown as { scrollTo: () => void }, 'scrollTo')
      .mockImplementation(() => {});
    mockLoadStoryDocument.mockResolvedValue({ document: linear, mediaUriById: {} });
    mockLoadPlace.mockResolvedValue({ fraction: 0.5, sceneId: null, chapterId: null });
    const view = await renderScreen();
    await waitFor(() => expect(view.getByText('A Tale')).toBeTruthy());

    // No offer, no button: the saved place simply applies once sizes are known.
    expect(view.queryByText('reader_continue_from')).toBeNull();
    await fireEvent.scroll(scrollViewOf(view), {
      nativeEvent: {
        contentOffset: { x: 0, y: 0 },
        contentSize: { width: 400, height: 2000 },
        layoutMeasurement: { width: 400, height: 1000 },
      },
    });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 500, animated: false }));
    scrollTo.mockRestore();
  });

  it('keeps saving the place on its own, with no mark action in the header', async () => {
    jest.useFakeTimers();
    try {
      mockLoadStoryDocument.mockResolvedValue({ document: linear, mediaUriById: {} });
      const view = await renderScreen();
      await waitFor(() => expect(view.getByText('A Tale')).toBeTruthy());

      type HeaderOptions = { actions?: { id: string }[] };
      const lastHeader = (): HeaderOptions =>
        mockHeader.mock.calls[mockHeader.mock.calls.length - 1][0] as HeaderOptions;
      expect(lastHeader().actions?.map((candidate) => candidate.id)).not.toContain(
        'reader-mark-place',
      );

      await fireEvent.scroll(scrollViewOf(view), {
        nativeEvent: {
          contentOffset: { x: 0, y: 500 },
          contentSize: { width: 400, height: 2000 },
          layoutMeasurement: { width: 400, height: 1000 },
        },
      });

      // The scroll debounce writes the place once scrolling settles...
      await act(async () => {
        jest.advanceTimersByTime(600);
      });
      expect(mockSavePlace).toHaveBeenCalledWith('S1', 'P1', {
        fraction: 0.5,
        sceneId: null,
        chapterId: null,
      });
      const afterDebounce = mockSavePlace.mock.calls.length;

      // ...and the periodic save keeps writing it while the reader stays still.
      await act(async () => {
        jest.advanceTimersByTime(5000);
      });
      expect(mockSavePlace.mock.calls.length).toBeGreaterThan(afterDebounce);
    } finally {
      jest.useRealTimers();
    }
  });

  it('changes the reading font size from the appearance action and keeps it', async () => {
    mockLoadStoryDocument.mockResolvedValue({ document: linear, mediaUriById: {} });
    const view = await renderScreen();
    await waitFor(() => expect(view.getByText('A Tale')).toBeTruthy());

    type HeaderOptions = { actions?: { id: string; onPress: () => void }[] };
    const lastHeader = (): HeaderOptions =>
      mockHeader.mock.calls[mockHeader.mock.calls.length - 1][0] as HeaderOptions;
    const appearance = lastHeader().actions?.find(
      (candidate) => candidate.id === 'reader-appearance',
    );
    expect(appearance).toBeTruthy();
    appearance?.onPress();

    await waitFor(() => expect(view.getByText('reader_text_size')).toBeTruthy());
    expect(view.getByText('100%')).toBeTruthy();

    // The title wears the reader's font size too, not only the body text.
    const titleFontSize = () =>
      (
        StyleSheet.flatten(view.getByText('A Tale').props.style) as
          | { fontSize?: number }
          | undefined
      )?.fontSize;
    expect(titleFontSize()).toBe(18);

    await fireEvent.press(view.getByLabelText('reader_font_bigger'));
    await waitFor(() => expect(mockSaveFontScale).toHaveBeenCalledWith(1.1));
    await waitFor(() => expect(view.getByText('110%')).toBeTruthy());
    expect(titleFontSize()).toBe(20);
  });

  it('jumps to the picked scene from the manuscript index in the header', async () => {
    const scrollTo = jest
      .spyOn(ScrollView.prototype as unknown as { scrollTo: () => void }, 'scrollTo')
      .mockImplementation(() => {});
    mockLoadStoryDocument.mockResolvedValue({ document: linear, mediaUriById: {} });
    const view = await renderScreen();
    await waitFor(() => expect(view.getByText('A Tale')).toBeTruthy());

    await fireEvent(view.getByTestId('document-scene-s2'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 500, width: 400, height: 300 } },
    });

    type HeaderOptions = { actions?: { id: string; onPress: () => void }[] };
    const lastHeader = (): HeaderOptions =>
      mockHeader.mock.calls[mockHeader.mock.calls.length - 1][0] as HeaderOptions;
    const contents = lastHeader().actions?.find((candidate) => candidate.id === 'reader-contents');
    expect(contents).toBeTruthy();
    contents?.onPress();

    await waitFor(() => expect(view.getByTestId('manuscript-index-modal')).toBeTruthy());
    expect(view.getByTestId('manuscript-index-chapter-ch1')).toBeTruthy();

    await fireEvent.press(view.getByTestId('manuscript-index-scene-s2'));
    expect(scrollTo).toHaveBeenCalledWith({ y: 500, animated: false });
    scrollTo.mockRestore();
  });

  it('lists only chapters in the index when the publication hides scene names', async () => {
    const scrollTo = jest
      .spyOn(ScrollView.prototype as unknown as { scrollTo: () => void }, 'scrollTo')
      .mockImplementation(() => {});
    mockLoadStoryDocument.mockResolvedValue({
      document: { ...linear, showSceneNames: false },
      mediaUriById: {},
    });
    const view = await renderScreen();
    await waitFor(() => expect(view.getByText('Once upon a time.')).toBeTruthy());

    await fireEvent(view.getByTestId('document-scene-s1'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 120, width: 400, height: 300 } },
    });

    type HeaderOptions = { actions?: { id: string; onPress: () => void }[] };
    const lastHeader = (): HeaderOptions =>
      mockHeader.mock.calls[mockHeader.mock.calls.length - 1][0] as HeaderOptions;
    lastHeader()
      .actions?.find((candidate) => candidate.id === 'reader-contents')
      ?.onPress();

    await waitFor(() => expect(view.getByTestId('manuscript-index-modal')).toBeTruthy());
    expect(view.queryByTestId('manuscript-index-scene-s1')).toBeNull();

    await fireEvent.press(view.getByTestId('manuscript-index-chapter-ch1'));
    expect(scrollTo).toHaveBeenCalledWith({ y: 120, animated: false });
    scrollTo.mockRestore();
  });

  it('leaves scene names out of a linear reading when the document asks for none', async () => {
    mockLoadStoryDocument.mockResolvedValue({
      document: { ...linear, showSceneNames: false },
      mediaUriById: {},
    });
    const view = await renderScreen();

    await waitFor(() => expect(view.getByText('Once upon a time.')).toBeTruthy());
    expect(view.getByText('Opening')).toBeTruthy();
    expect(view.queryByText('First')).toBeNull();
    expect(view.queryByText('Second')).toBeNull();
  });

  it('shows download progress while loading', async () => {
    mockLoadStoryDocument.mockImplementation(
      (...args: unknown[]) =>
        new Promise(() => {
          (args[4] as (fraction: number) => void)?.(0.5);
        }),
    );

    const view = await renderScreen();

    await waitFor(() => expect(view.getByText('loading 50%')).toBeTruthy());
  });

  it('reports a document that cannot be loaded', async () => {
    mockLoadStoryDocument.mockRejectedValue(new Error('boom'));

    const view = await renderScreen();

    await waitFor(() => expect(view.getByText('showcase_document_failed')).toBeTruthy());
  });

  it('says so when the source server is gone', async () => {
    mockSourceState.source = null;
    mockSourceState.missing = true;

    const view = await renderScreen();

    await waitFor(() => expect(view.getByText('server_not_found')).toBeTruthy());
    await fireEvent.press(view.getByText('server_not_found'));
  });
});
