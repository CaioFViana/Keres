import { render } from '@testing-library/react-native';
import type { StoryDocumentBlock } from '@keres/shared';
import {
  DocumentSceneBlocks,
  sceneRevealText,
} from '@/src/components/features/showcase/DocumentSceneBlocks';

jest.mock('@/src/theme', () => ({
  useTheme: () => ({
    colors: {
      background: '#000',
      border: '#444',
      error: '#c33',
      onPrimary: '#fff',
      primary: '#85f',
      primaryContainer: '#223',
      surface: '#111',
      text: '#fff',
      textSecondary: '#aaa',
    },
  }),
}));

const blocks: StoryDocumentBlock[] = [
  {
    kind: 'paragraph',
    spans: [{ text: 'Say ' }, { text: 'brave', wavy: true }, { text: ' words now.' }],
  },
  { kind: 'bullet', spans: [{ text: 'One item', shaky: true }] },
];

describe('DocumentSceneBlocks', () => {
  it('joins reveal text block by block', () => {
    expect(sceneRevealText(blocks)).toBe('Say brave words now.\nOne item');
  });

  it('slices spans to the reveal budget', async () => {
    const view = await render(
      <DocumentSceneBlocks blocks={blocks} mediaUriById={{}} visibleChars={10} />,
    );
    expect(view.getByText('brave')).toBeTruthy();
    expect(view.queryByText('One item')).toBeNull();
  });

  it('shows everything without a budget', async () => {
    const view = await render(
      <DocumentSceneBlocks blocks={blocks} mediaUriById={{}} visibleChars={null} />,
    );
    expect(view.getByText(' words now.')).toBeTruthy();
    expect(view.getByText('One item')).toBeTruthy();
  });
});
