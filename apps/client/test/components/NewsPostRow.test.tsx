import { fireEvent, render } from '@testing-library/react-native';
import type { NewsPostSummary } from '@keres/shared';
import NewsPostRow from '@/src/components/features/showcase/NewsPostRow';

jest.mock('@/src/theme', () => ({
  useTheme: () => ({
    colors: {
      background: '#fff',
      border: '#ddd',
      primary: '#00f',
      onPrimary: '#fff',
      surface: '#fff',
      text: '#111',
      textSecondary: '#555',
      error: '#f00',
    },
  }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('@/src/services/api/ShowcaseApiService', () => ({
  showcasePostMediaUrl: (_source: unknown, postId: string, hash: string) =>
    `post://${postId}/${hash}`,
  showcaseApiService: { fetchPostImageObjectUrl: async () => null },
}));

const post: NewsPostSummary = {
  id: 'post-1',
  kind: 'official',
  title: 'Version 1.11 is out',
  excerpt: 'A short announcement.',
  isNsfw: false,
  publishedAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-02T10:00:00Z',
  isEdited: true,
  author: {
    username: 'root',
    tag: 'root#1',
    avatarColor: '#000',
    avatarIcon: 'star',
    isAdmin: true,
  },
  cover: null,
  attachmentCount: 0,
  referencedStory: { storyId: 'S1', title: 'The Valley', linkable: true },
  reactions: {
    counts: { like: 3, love: 1, fire: 0, applause: 0, wow: 0, joy: 0 },
    total: 4,
    mine: 'love',
  },
};
const source = { kind: 'server', server: { id: 'srv-1', url: 'https://keres.example' } } as never;

describe('NewsPostRow', () => {
  it('shows the author, the Admin badge, the edited mark, the marked story and the counts', async () => {
    const view = await render(
      <NewsPostRow post={post} source={source} canReact={false} onPress={() => {}} />,
    );

    expect(view.getByText('Version 1.11 is out')).toBeTruthy();
    expect(view.getByText('news_admin_badge')).toBeTruthy();
    expect(view.getByText('news_edited')).toBeTruthy();
    expect(view.getByText('news_story: The Valley')).toBeTruthy();
    // Without a session the reactions are read-only counts, not buttons.
    expect(view.queryByTestId('news-reaction-like')).toBeNull();
  });

  it('reacts through the callback when the viewer may', async () => {
    const onReact = jest.fn();
    const view = await render(
      <NewsPostRow post={post} source={source} canReact onPress={() => {}} onReact={onReact} />,
    );

    await fireEvent.press(view.getByTestId('news-reaction-fire'));
    expect(onReact).toHaveBeenCalledWith('fire');
  });

  it('opens the post when the row is pressed', async () => {
    const onPress = jest.fn();
    const view = await render(
      <NewsPostRow post={post} source={source} canReact={false} onPress={onPress} />,
    );

    await fireEvent.press(view.getByTestId('news-post-post-1'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
