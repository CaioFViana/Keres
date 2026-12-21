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

const withCover: NewsPostSummary = {
  ...post,
  cover: { hash: 'h1', mimeType: 'image/png', sizeBytes: 10, sortOrder: 0, caption: null },
};

describe('NewsPostRow', () => {
  it('shows the author, the Admin badge, the edited mark, the marked story and the counts', async () => {
    const view = await render(
      <NewsPostRow post={post} coverUrl={null} canReact={false} onPress={() => {}} />,
    );

    expect(view.getByText('Version 1.11 is out')).toBeTruthy();
    expect(view.getByText('A short announcement.')).toBeTruthy();
    expect(view.getByText('news_admin_badge')).toBeTruthy();
    expect(view.getByText('news_edited')).toBeTruthy();
    expect(view.getByText('news_story: The Valley')).toBeTruthy();
    // Without a session the reactions are read-only counts, not buttons.
    expect(view.queryByTestId('news-reaction-like')).toBeNull();
  });

  it('draws the cover the screen resolved for it', async () => {
    const view = await render(
      <NewsPostRow
        post={withCover}
        coverUrl="post://post-1/h1"
        canReact={false}
        onPress={() => {}}
      />,
    );

    const cover = view.getByTestId('news-cover-post-1');
    expect(cover.props.source).toEqual({ uri: 'post://post-1/h1' });
  });

  it('falls back to the placeholder while no cover address exists', async () => {
    const view = await render(
      <NewsPostRow post={withCover} coverUrl={null} canReact={false} onPress={() => {}} />,
    );

    expect(view.queryByTestId('news-cover-post-1')).toBeNull();
  });

  it('reacts through the callback when the viewer may', async () => {
    const onReact = jest.fn();
    const view = await render(
      <NewsPostRow post={post} coverUrl={null} canReact onPress={() => {}} onReact={onReact} />,
    );

    await fireEvent.press(view.getByTestId('news-reaction-fire'));
    expect(onReact).toHaveBeenCalledWith('fire');
  });

  it('offers the cover itself as a press when the screen wants it viewed in full screen', async () => {
    const onCoverPress = jest.fn();
    const onPress = jest.fn();
    const view = await render(
      <NewsPostRow
        post={withCover}
        coverUrl="post://post-1/h1"
        canReact={false}
        onPress={onPress}
        onCoverPress={onCoverPress}
      />,
    );

    await fireEvent.press(view.getByTestId('news-cover-press-post-1'));
    expect(onCoverPress).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('offers a linkable marked story as its own press', async () => {
    const onStoryPress = jest.fn();
    const onPress = jest.fn();
    const view = await render(
      <NewsPostRow
        post={post}
        coverUrl={null}
        canReact={false}
        onPress={onPress}
        onStoryPress={onStoryPress}
      />,
    );

    await fireEvent.press(view.getByTestId('news-story-press-post-1'));
    expect(onStoryPress).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('keeps a story the viewer may not open as plain text', async () => {
    const onStoryPress = jest.fn();
    const view = await render(
      <NewsPostRow
        post={{ ...post, referencedStory: { storyId: 'S1', title: 'The Valley', linkable: false } }}
        coverUrl={null}
        canReact={false}
        onPress={() => {}}
        onStoryPress={onStoryPress}
      />,
    );

    expect(view.queryByTestId('news-story-press-post-1')).toBeNull();
    expect(view.getByText('news_story: The Valley')).toBeTruthy();
  });

  it('offers favourite stars for the author, the marked story and the post itself only when asked', async () => {
    const onAuthorFavoritePress = jest.fn();
    const onStoryFavoritePress = jest.fn();
    const onPostFavoritePress = jest.fn();
    const onPress = jest.fn();
    const view = await render(
      <NewsPostRow
        post={post}
        coverUrl={null}
        canReact={false}
        onPress={onPress}
        authorFavorite={false}
        onAuthorFavoritePress={onAuthorFavoritePress}
        storyFavorite
        onStoryFavoritePress={onStoryFavoritePress}
        postFavorite={false}
        onPostFavoritePress={onPostFavoritePress}
      />,
    );

    const authorStar = view.getByTestId('news-favorite-author-post-1');
    expect(authorStar.props.accessibilityState).toEqual({ selected: false });
    await fireEvent.press(authorStar);
    expect(onAuthorFavoritePress).toHaveBeenCalledTimes(1);

    const storyStar = view.getByTestId('news-favorite-story-post-1');
    expect(storyStar.props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(storyStar);
    expect(onStoryFavoritePress).toHaveBeenCalledTimes(1);

    const postStar = view.getByTestId('news-favorite-post-post-1');
    expect(postStar.props.accessibilityState).toEqual({ selected: false });
    await fireEvent.press(postStar);
    expect(onPostFavoritePress).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('draws no favourite star without the callbacks', async () => {
    const view = await render(
      <NewsPostRow post={post} coverUrl={null} canReact={false} onPress={() => {}} />,
    );
    expect(view.queryByTestId('news-favorite-author-post-1')).toBeNull();
    expect(view.queryByTestId('news-favorite-story-post-1')).toBeNull();
    expect(view.queryByTestId('news-favorite-post-post-1')).toBeNull();
  });

  it('opens the post when the row is pressed', async () => {
    const onPress = jest.fn();
    const view = await render(
      <NewsPostRow post={post} coverUrl={null} canReact={false} onPress={onPress} />,
    );

    await fireEvent.press(view.getByTestId('news-post-post-1'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
