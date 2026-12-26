import { fireEvent, render } from '@testing-library/react-native';
import NewsPostStoryPicker from '@/src/screens/enter-stack/account/NewsPostStoryPicker';
import type { StorySelect } from '@/src/db/schemas/stories';

jest.mock('react-native-safe-area-context', () => ({
  __esModule: true,
  useSafeAreaInsets: jest.fn(() => ({ top: 0, right: 0, bottom: 0, left: 0 })),
}));

jest.mock('@/src/theme', () => ({
  useTheme: () => ({
    colors: {
      background: '#fff',
      border: '#ddd',
      primary: '#00f',
      primaryContainer: '#ddf',
      surface: '#fff',
      text: '#111',
      textSecondary: '#555',
    },
    isDarkMode: false,
  }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const story = (id: string, title: string): StorySelect => ({ id, title }) as unknown as StorySelect;

const ownerNameFor = (candidate: StorySelect): string => (candidate.id === 's1' ? 'caio' : '');

describe('NewsPostStoryPicker', () => {
  it('opens the search modal from the select and marks the chosen story', async () => {
    const onSelectStory = jest.fn();
    const screen = await render(
      <NewsPostStoryPicker
        storyChoices={[story('s1', 'Falls'), story('s2', 'Rises')]}
        storyId={null}
        busy={false}
        ownerNameFor={ownerNameFor}
        onSelectStory={onSelectStory}
      />,
    );

    expect(screen.getByText('news_editor_story_none')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('news-editor-story-select'));
    expect(screen.getByText('Falls (@caio)')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('multiselect-option-s2'));
    expect(onSelectStory).toHaveBeenCalledWith('s2');
  });

  it('clears the mark when the marked story is chosen again', async () => {
    const onSelectStory = jest.fn();
    const screen = await render(
      <NewsPostStoryPicker
        storyChoices={[story('s1', 'Falls')]}
        storyId="s1"
        busy={false}
        ownerNameFor={ownerNameFor}
        onSelectStory={onSelectStory}
      />,
    );

    await fireEvent.press(screen.getByTestId('news-editor-story-select'));
    await fireEvent.press(screen.getByTestId('multiselect-option-s1'));
    expect(onSelectStory).toHaveBeenCalledWith(null);
  });

  it('shows the hint and opens nothing when no story can be marked', async () => {
    const onSelectStory = jest.fn();
    const screen = await render(
      <NewsPostStoryPicker
        storyChoices={[]}
        storyId={null}
        busy={false}
        ownerNameFor={ownerNameFor}
        onSelectStory={onSelectStory}
      />,
    );

    expect(screen.getByText('news_editor_story_none_hint')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('news-editor-story-select'));
    expect(screen.queryByTestId('multiselect-option-s1')).toBeNull();
    expect(onSelectStory).not.toHaveBeenCalled();
  });
});
