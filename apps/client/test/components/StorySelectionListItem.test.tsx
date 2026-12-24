/**
 * @jest-environment ./test/helpers/jsdomEnvironment.js
 */
import { fireEvent, render } from '@testing-library/react-native';
import type { Story } from '@keres/shared/entities/story/Story';
import StorySelectionListItem from '@/src/components/features/list-items/StorySelectionListItem';
import { useStoryPendingStore } from '@/src/state/ui/storyPendingStore';

jest.mock('@/src/theme/useThemeColors', () => ({
  useThemeColors: () => ({
    primary: '#B58500',
    onPrimary: '#FFFFFF',
    primaryContainer: '#FFE08A',
    onPrimaryContainer: '#241A00',
    text: '#171C22',
    textSecondary: '#52606E',
    card: '#E7F1FA',
    border: '#BFCBDA',
    star: '#8A6500',
  }),
}));

// The cover reads the Gallery: nothing this card test is about.
jest.mock('@/src/components/common/display/CoverImage/CoverImage', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const story = {
  id: 'story-1',
  title: 'Sea Chronicle',
  type: 'linear',
  description: 'A long description that should be shown without a hard character cut.',
  genre: 'Fantasy',
  serverId: 'server-1',
  isFavorite: false,
  theme: 'seaOfStars',
} as Story;

describe('StorySelectionListItem', () => {
  beforeEach(() => useStoryPendingStore.getState().reset());

  const renderItem = () =>
    render(
      <StorySelectionListItem
        story={story}
        serverName="Local Atlas"
        onSelectStory={jest.fn()}
        onToggleFavorite={jest.fn()}
        onEditStory={jest.fn()}
      />,
    );

  it('shows no pending badge while the server is not ahead', async () => {
    const view = await renderItem();

    expect(view.queryByTestId('story-pending-updates-story-1')).toBeNull();
  });

  it('badges the pending count, capped, and names it accessibly', async () => {
    useStoryPendingStore.getState().setPending('story-1', 3);
    const view = await renderItem();

    expect(view.getByTestId('story-pending-updates-story-1')).toBeTruthy();
    expect(view.getByText('3')).toBeTruthy();
    expect(view.getByLabelText(/story_pending_updates/)).toBeTruthy();
    await view.unmount();

    useStoryPendingStore.getState().setPending('story-1', 150);
    const capped = await renderItem();
    expect(capped.getByText('99+')).toBeTruthy();
  });

  it('hides the badge once the pending count reaches zero', async () => {
    useStoryPendingStore.getState().setPending('story-1', 5);
    const view = await renderItem();
    expect(view.getByTestId('story-pending-updates-story-1')).toBeTruthy();
    await view.unmount();

    useStoryPendingStore.getState().setPending('story-1', 0);
    const cleared = await renderItem();
    expect(cleared.queryByTestId('story-pending-updates-story-1')).toBeNull();
  });

  it('opens the story from the card and keeps actions separate', async () => {
    const onSelectStory = jest.fn();
    const onToggleFavorite = jest.fn();
    const onEditStory = jest.fn();

    const view = await render(
      <StorySelectionListItem
        story={story}
        serverName="Local Atlas"
        onSelectStory={onSelectStory}
        onToggleFavorite={onToggleFavorite}
        onEditStory={onEditStory}
      />,
    );

    expect(view.getByText('Sea Chronicle')).toBeTruthy();
    expect(view.getByText('linear')).toBeTruthy();
    expect(view.getByText('Fantasy · Local Atlas')).toBeTruthy();
    expect(
      view.getByText('A long description that should be shown without a hard character cut.'),
    ).toBeTruthy();

    await fireEvent.press(view.getByLabelText('Sea Chronicle'));
    expect(onSelectStory).toHaveBeenCalledWith(story);

    await fireEvent.press(view.getByLabelText('favorite'));
    expect(onToggleFavorite).toHaveBeenCalledWith('story-1', false);
    expect(onSelectStory).toHaveBeenCalledTimes(1);

    await fireEvent.press(view.getByLabelText('edit_story'));
    expect(onEditStory).toHaveBeenCalledWith('story-1');
    expect(onSelectStory).toHaveBeenCalledTimes(1);
  });
});
