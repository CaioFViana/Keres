import { act, render } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import type { StoryDocumentBlock } from '@keres/shared';
import {
  DocumentSceneBlocks,
  sceneRevealText,
} from '@/src/components/features/showcase/DocumentSceneBlocks';

jest.mock('@/src/theme', () => ({
  __esModule: true,
  useTheme: () => ({
    colors: {
      background: '#fff',
      border: '#ddd',
      card: '#fff',
      error: '#f00',
      notification: '#fa0',
      onPrimary: '#fff',
      primary: '#00f',
      primaryContainer: '#ccf',
      surface: '#eee',
      text: '#111',
      textSecondary: '#555',
    },
  }),
}));

let mockReduceMotion = jest.fn<Promise<boolean>, []>(async () => false);

beforeEach(() => {
  jest.clearAllMocks();
  mockReduceMotion = jest.fn<Promise<boolean>, []>(async () => false);
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(mockReduceMotion);
});

afterEach(() => {
  jest.useRealTimers();
});

const paragraph = (text: string): StoryDocumentBlock => ({
  kind: 'paragraph',
  spans: [{ text }],
});

function styleOf(screen: Awaited<ReturnType<typeof render>>, text: string) {
  return screen.getByText(text).props.style as Record<string, unknown>;
}

type JsonNode = {
  type: string;
  props?: { source?: { uri?: string } };
  children?: (JsonNode | string)[] | null;
};

/** Every host node of the rendered tree, so pictures can be found without type queries. */
function collectNodes(screen: Awaited<ReturnType<typeof render>>): JsonNode[] {
  const out: JsonNode[] = [];
  const walk = (node: JsonNode | string | null | undefined) => {
    if (!node || typeof node === 'string') return;
    out.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  walk(screen.toJSON() as JsonNode | null);
  return out;
}

describe('sceneRevealText', () => {
  it('joins the text blocks and leaves page pictures out', () => {
    const blocks: StoryDocumentBlock[] = [
      { kind: 'paragraph', spans: [{ text: 'One' }, { text: ' two' }] },
      {
        kind: 'page',
        id: 'pg1',
        label: 'Page 1',
        number: 1,
        spread: false,
        text: [],
        mediaId: null,
        placeholder: 'Missing page',
      },
      { kind: 'bullet', spans: [{ text: 'Item' }] },
    ];

    expect(sceneRevealText(blocks)).toBe('One two\nItem');
    expect(sceneRevealText([])).toBe('');
  });
});

describe('DocumentSceneBlocks', () => {
  it('paints marks: bold, italic, underline, strike, wavy and their mix', async () => {
    const screen = await render(
      <DocumentSceneBlocks
        mediaUriById={{}}
        visibleChars={null}
        blocks={[
          {
            kind: 'paragraph',
            spans: [
              { text: 'plain' },
              { text: 'strong', bold: true },
              { text: 'soft', italic: true },
              { text: 'marked', underline: true },
              { text: 'struck', strikethrough: true },
              { text: 'both', underline: true, strikethrough: true },
              { text: 'waves', wavy: true },
            ],
          },
        ]}
      />,
    );

    expect(styleOf(screen, 'plain')).toMatchObject({ fontWeight: '400', fontStyle: 'normal' });
    expect(styleOf(screen, 'strong')).toMatchObject({ fontWeight: '700' });
    expect(styleOf(screen, 'soft')).toMatchObject({ fontStyle: 'italic' });
    expect(styleOf(screen, 'marked')).toMatchObject({ textDecorationLine: 'underline' });
    expect(styleOf(screen, 'struck')).toMatchObject({ textDecorationLine: 'line-through' });
    expect(styleOf(screen, 'both')).toMatchObject({
      textDecorationLine: 'underline line-through',
    });
    expect(styleOf(screen, 'waves')).toMatchObject({ textDecorationLine: 'underline' });
  });

  it('honours the reveal budget across spans and blocks', async () => {
    const blocks: StoryDocumentBlock[] = [
      { kind: 'paragraph', spans: [{ text: 'abc' }] },
      { kind: 'paragraph', spans: [{ text: 'def' }] },
      { kind: 'paragraph', spans: [{ text: 'ghi' }] },
    ];

    // Budget cuts the first block mid-span.
    const cut = await render(
      <DocumentSceneBlocks blocks={blocks} mediaUriById={{}} visibleChars={2} />,
    );
    expect(cut.getByText('ab')).toBeTruthy();
    expect(cut.queryByText('def')).toBeNull();
    await cut.unmount();

    // Budget lands exactly after the separator: the second block stays hidden.
    const atSeparator = await render(
      <DocumentSceneBlocks blocks={blocks} mediaUriById={{}} visibleChars={4} />,
    );
    expect(atSeparator.getByText('abc')).toBeTruthy();
    expect(atSeparator.queryByText('def')).toBeNull();
    await atSeparator.unmount();

    // One more character reveals the head of the second block only.
    const intoSecond = await render(
      <DocumentSceneBlocks blocks={blocks} mediaUriById={{}} visibleChars={5} />,
    );
    expect(intoSecond.getByText('d')).toBeTruthy();
    expect(intoSecond.queryByText('ghi')).toBeNull();
  });

  it('shows list markers and keeps an empty block as a blank line', async () => {
    const screen = await render(
      <DocumentSceneBlocks
        mediaUriById={{}}
        visibleChars={null}
        blocks={[
          { kind: 'bullet', spans: [{ text: 'Item one' }] },
          { kind: 'ordered', index: 3, spans: [{ text: 'Third' }] },
          { kind: 'paragraph', spans: [] },
          paragraph('After'),
        ]}
      />,
    );

    expect(screen.getByText('\u2022 ')).toBeTruthy();
    expect(screen.getByText('3. ')).toBeTruthy();
    expect(screen.getByText('After')).toBeTruthy();
  });

  it('shows a page picture with its caption, or the placeholder without one', async () => {
    const page = (mediaId: string | null): StoryDocumentBlock => ({
      kind: 'page',
      id: 'pg1',
      label: 'Plate I',
      number: 1,
      spread: false,
      text: [],
      mediaId,
      placeholder: 'Picture unavailable',
    });

    const withMedia = await render(
      <DocumentSceneBlocks
        blocks={[page('img1')]}
        mediaUriById={{ img1: 'data:image/png;base64,AA==' }}
        visibleChars={null}
      />,
    );
    expect(withMedia.getByText('Plate I')).toBeTruthy();
    expect(withMedia.queryByText('Picture unavailable')).toBeNull();
    expect(
      collectNodes(withMedia).some(
        (node) => node.props?.source?.uri === 'data:image/png;base64,AA==',
      ),
    ).toBe(true);
    await withMedia.unmount();

    const withoutMedia = await render(
      <DocumentSceneBlocks blocks={[page(null)]} mediaUriById={{}} visibleChars={null} />,
    );
    expect(withoutMedia.getByText('Picture unavailable')).toBeTruthy();
    expect(collectNodes(withoutMedia).some((node) => node.props?.source?.uri)).toBe(false);
  });

  it('hides a page the reveal has not reached yet', async () => {
    const screen = await render(
      <DocumentSceneBlocks
        mediaUriById={{}}
        visibleChars={3}
        blocks={[
          paragraph('abc'),
          {
            kind: 'page',
            id: 'pg2',
            label: 'Late plate',
            number: 2,
            spread: false,
            text: [],
            mediaId: null,
            placeholder: 'Later',
          },
        ]}
      />,
    );

    expect(screen.getByText('abc')).toBeTruthy();
    expect(screen.queryByText('Late plate')).toBeNull();
  });

  it('shakes a shaky span over time unless reduced motion is on', async () => {
    jest.useFakeTimers();
    const blocks: StoryDocumentBlock[] = [
      { kind: 'paragraph', spans: [{ text: 'trembling', shaky: true }] },
    ];

    const calm = await render(
      <DocumentSceneBlocks blocks={blocks} mediaUriById={{}} visibleChars={null} />,
    );
    await act(async () => {});
    const first = styleOf(calm, 'trembling').transform as unknown[];
    expect(first).toBeDefined();

    await act(async () => {
      jest.advanceTimersByTime(140);
    });
    const second = styleOf(calm, 'trembling').transform as Record<string, unknown>[];
    expect(second[0]).toMatchObject({ translateX: 0.6 });
    await calm.unmount();

    mockReduceMotion.mockResolvedValue(true);
    const still = await render(
      <DocumentSceneBlocks blocks={blocks} mediaUriById={{}} visibleChars={null} />,
    );
    await act(async () => {});
    expect(styleOf(still, 'trembling').transform).toBeUndefined();
    await act(async () => {
      jest.advanceTimersByTime(1400);
    });
    expect(styleOf(still, 'trembling').transform).toBeUndefined();
  });

  it('renders nothing for an empty scene with a spent budget', async () => {
    const screen = await render(
      <DocumentSceneBlocks blocks={[]} mediaUriById={{}} visibleChars={0} />,
    );

    expect(collectNodes(screen)).toHaveLength(1);
  });
});
