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

  it('shows the favourites total when the server sent one, and nothing when it did not', async () => {
    const withTotal = await render(
      <NewsPostRow
        post={{ ...post, favoritesCount: 7 }}
        coverUrl={null}
        canReact={false}
        onPress={() => {}}
      />,
    );
    expect(withTotal.getByText('★ 7')).toBeTruthy();
    await withTotal.unmount();

    const withoutTotal = await render(
      <NewsPostRow post={post} coverUrl={null} canReact={false} onPress={() => {}} />,
    );
    expect(withoutTotal.queryByText('★ 7')).toBeNull();
    await withoutTotal.unmount();
  });

  it('moves the favourites total only when the server confirms the star', async () => {
    // A guest's device favourite (or a write the server never answered): the star is pressed
    // through the handler, the total does not move - it counts server favourites only.
    const unconfirmed = jest.fn(async () => false);
    const guestView = await render(
      <NewsPostRow
        post={{ ...post, favoritesCount: 3 }}
        coverUrl={null}
        canReact={false}
        onPress={() => {}}
        postFavorite={false}
        onPostFavoritePress={unconfirmed}
      />,
    );
    await fireEvent.press(guestView.getByTestId('news-favorite-post-post-1'));
    expect(unconfirmed).toHaveBeenCalledTimes(1);
    expect(guestView.getByText('★ 3')).toBeTruthy();
    await guestView.unmount();

    // The server took it: the total follows at once.
    const confirmed = jest.fn(async () => true);
    const memberView = await render(
      <NewsPostRow
        post={{ ...post, favoritesCount: 3 }}
        coverUrl={null}
        canReact={false}
        onPress={() => {}}
        postFavorite={false}
        onPostFavoritePress={confirmed}
      />,
    );
    await fireEvent.press(memberView.getByTestId('news-favorite-post-post-1'));
    expect(memberView.getByText('★ 4')).toBeTruthy();
    await memberView.unmount();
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

  it('offers only this post’s favourite star, and only when asked', async () => {
    const onPostFavoritePress = jest.fn();
    const onPress = jest.fn();
    const view = await render(
      <NewsPostRow
        post={post}
        coverUrl={null}
        canReact={false}
        onPress={onPress}
        postFavorite
        onPostFavoritePress={onPostFavoritePress}
      />,
    );

    // Each thing is favourited from its own page: a row carries only its own post's star -
    // neither the author's (their page) nor the marked story's (the story's page).
    expect(view.queryByTestId('news-favorite-author-post-1')).toBeNull();
    expect(view.queryByTestId('news-favorite-story-post-1')).toBeNull();

    const postStar = view.getByTestId('news-favorite-post-post-1');
    expect(postStar.props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(postStar);
    expect(onPostFavoritePress).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('offers the author’s name as a link only when asked', async () => {
    const onAuthorPress = jest.fn();
    const view = await render(
      <NewsPostRow
        post={post}
        coverUrl={null}
        canReact={false}
        onAuthorPress={onAuthorPress}
        onPress={jest.fn()}
      />,
    );

    await fireEvent.press(view.getByTestId('news-author-post-1'));
    expect(onAuthorPress).toHaveBeenCalledTimes(1);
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
