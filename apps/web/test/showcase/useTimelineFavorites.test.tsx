import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useTimelineFavorites } from '@/showcase/hooks/useTimelineFavorites';
import { click, flush, render } from '@test/helpers/react';

const mocks = vi.hoisted(() => ({
  fetchTimelineFavorites: vi.fn(),
  setTimelineFavoriteAuthor: vi.fn(),
  setTimelineFavoriteStory: vi.fn(),
  setTimelineFavoritePost: vi.fn(),
  auth: {
    status: 'anonymous' as 'loading' | 'anonymous' | 'signed-in',
    viewer: null as null | {
      userId: string;
      username: string;
      tag: string;
      isAdultVerified: boolean;
      showNsfw: boolean;
    },
    seesNsfw: false,
    login: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
  },
}));

vi.mock('@/showcase/api/showcaseApi', () => ({
  fetchTimelineFavorites: mocks.fetchTimelineFavorites,
  setTimelineFavoriteAuthor: mocks.setTimelineFavoriteAuthor,
  setTimelineFavoriteStory: mocks.setTimelineFavoriteStory,
  setTimelineFavoritePost: mocks.setTimelineFavoritePost,
}));
vi.mock('@/showcase/auth/ShowcaseAuthProvider', () => ({
  useShowcaseAuth: () => mocks.auth,
}));

const loaded = {
  authors: [{ username: 'ana', tag: '0042' }],
  stories: [{ storyId: 'story-1', title: 'My story' }],
  posts: [{ postId: 'post-1', title: 'Teaser' }],
};

/** A minimal screen over the hook: what the state is, plus the toggles it offers. */
function Probe() {
  const favorites = useTimelineFavorites();
  return (
    <div>
      <output data-testid="state">
        {JSON.stringify({
          available: favorites.available,
          favorites: favorites.favorites,
          ana: favorites.isAuthorFavorite('ANA'),
          story1: favorites.isStoryFavorite('story-1'),
          story2: favorites.isStoryFavorite('story-2'),
          post1: favorites.isPostFavorite('post-1'),
        })}
      </output>
      <button
        type="button"
        data-testid="toggle-author"
        onClick={() => favorites.toggleAuthor({ username: 'ana', tag: '0042' })}
      >
        author
      </button>
      <button
        type="button"
        data-testid="toggle-story"
        onClick={() => favorites.toggleStory({ storyId: 'story-1', title: 'My story' })}
      >
        story
      </button>
      <button
        type="button"
        data-testid="toggle-post"
        onClick={() => favorites.togglePost({ postId: 'post-1', title: 'Teaser' })}
      >
        post
      </button>
    </div>
  );
}

const stateOf = (container: HTMLElement) =>
  JSON.parse(container.querySelector('[data-testid="state"]')!.textContent!) as {
    available: boolean;
    favorites: typeof loaded | null;
    ana: boolean;
    story1: boolean;
    story2: boolean;
    post1: boolean;
  };

const signedIn = () => {
  mocks.auth.status = 'signed-in';
  mocks.auth.viewer = {
    userId: 'user-2',
    username: 'bia',
    tag: '0007',
    isAdultVerified: true,
    showNsfw: true,
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.status = 'anonymous';
  mocks.auth.viewer = null;
  mocks.fetchTimelineFavorites.mockResolvedValue(loaded);
  mocks.setTimelineFavoriteAuthor.mockResolvedValue({ favorited: true });
  mocks.setTimelineFavoriteStory.mockResolvedValue({ favorited: true });
  mocks.setTimelineFavoritePost.mockResolvedValue({ favorited: true });
});

describe('useTimelineFavorites', () => {
  it('reads nothing for a signed-out visitor, and answers every favourite as no', async () => {
    const view = await render(<Probe />);
    await flush();

    expect(mocks.fetchTimelineFavorites).not.toHaveBeenCalled();
    expect(stateOf(view.container)).toMatchObject({
      available: false,
      favorites: null,
      ana: false,
      story1: false,
      post1: false,
    });

    // Toggling with nothing loaded writes nothing.
    await click(view.container.querySelector('[data-testid="toggle-author"]')!);
    await click(view.container.querySelector('[data-testid="toggle-story"]')!);
    await click(view.container.querySelector('[data-testid="toggle-post"]')!);
    await flush();
    expect(mocks.setTimelineFavoriteAuthor).not.toHaveBeenCalled();
    expect(mocks.setTimelineFavoriteStory).not.toHaveBeenCalled();
    expect(mocks.setTimelineFavoritePost).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('loads the viewer’s favourites and answers membership by username case-insensitively', async () => {
    signedIn();
    const view = await render(<Probe />);
    await flush();

    expect(mocks.fetchTimelineFavorites).toHaveBeenCalledTimes(1);
    expect(stateOf(view.container)).toMatchObject({
      available: true,
      favorites: loaded,
      ana: true,
      story1: true,
      story2: false,
      post1: true,
    });
    await view.unmount();
  });

  it('writes nothing while the favourites are still loading', async () => {
    signedIn();
    mocks.fetchTimelineFavorites.mockReturnValue(new Promise(() => {}));
    const view = await render(<Probe />);
    await flush();

    expect(stateOf(view.container).favorites).toBeNull();
    await click(view.container.querySelector('[data-testid="toggle-author"]')!);
    await click(view.container.querySelector('[data-testid="toggle-story"]')!);
    await click(view.container.querySelector('[data-testid="toggle-post"]')!);
    await flush();
    expect(mocks.setTimelineFavoriteAuthor).not.toHaveBeenCalled();
    expect(mocks.setTimelineFavoriteStory).not.toHaveBeenCalled();
    expect(mocks.setTimelineFavoritePost).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('toggles an author off and back on, writing each state absolutely', async () => {
    signedIn();
    const view = await render(<Probe />);
    await flush();

    await click(view.container.querySelector('[data-testid="toggle-author"]')!);
    await flush();
    expect(mocks.setTimelineFavoriteAuthor).toHaveBeenCalledWith('ana', false);
    expect(stateOf(view.container)).toMatchObject({
      ana: false,
      favorites: { authors: [], stories: loaded.stories, posts: loaded.posts },
    });

    await click(view.container.querySelector('[data-testid="toggle-author"]')!);
    await flush();
    expect(mocks.setTimelineFavoriteAuthor).toHaveBeenCalledWith('ana', true);
    expect(stateOf(view.container)).toMatchObject({ ana: true, favorites: loaded });
    await view.unmount();
  });

  it('toggles a story off and back on, writing each state absolutely', async () => {
    signedIn();
    const view = await render(<Probe />);
    await flush();

    await click(view.container.querySelector('[data-testid="toggle-story"]')!);
    await flush();
    expect(mocks.setTimelineFavoriteStory).toHaveBeenCalledWith('story-1', false);
    expect(stateOf(view.container)).toMatchObject({
      story1: false,
      favorites: { authors: loaded.authors, stories: [], posts: loaded.posts },
    });

    await click(view.container.querySelector('[data-testid="toggle-story"]')!);
    await flush();
    expect(mocks.setTimelineFavoriteStory).toHaveBeenCalledWith('story-1', true);
    expect(stateOf(view.container)).toMatchObject({ story1: true, favorites: loaded });
    await view.unmount();
  });

  it('puts the author back when the write fails', async () => {
    signedIn();
    mocks.setTimelineFavoriteAuthor.mockRejectedValueOnce(new Error('down'));
    const view = await render(<Probe />);
    await flush();

    await click(view.container.querySelector('[data-testid="toggle-author"]')!);
    await flush();

    expect(mocks.setTimelineFavoriteAuthor).toHaveBeenCalledWith('ana', false);
    expect(stateOf(view.container)).toMatchObject({ ana: true, favorites: loaded });
    await view.unmount();
  });

  it('ignores a favourites answer that arrives after the screen went away', async () => {
    signedIn();
    let resolveFetch!: (value: typeof loaded) => void;
    mocks.fetchTimelineFavorites.mockImplementation(
      () =>
        new Promise<typeof loaded>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const view = await render(<Probe />);
    await flush();
    await view.unmount();

    await act(async () => {
      resolveFetch(loaded);
    });
    // No throw, no update on the unmounted screen: the answer simply lands nowhere.
    expect(mocks.fetchTimelineFavorites).toHaveBeenCalledTimes(1);
  });

  it('ignores a favourites failure that arrives after the screen went away', async () => {
    signedIn();
    let rejectFetch!: (error: Error) => void;
    mocks.fetchTimelineFavorites.mockImplementation(
      () =>
        new Promise<typeof loaded>((_resolve, reject) => {
          rejectFetch = reject;
        }),
    );
    const view = await render(<Probe />);
    await flush();
    await view.unmount();

    await act(async () => {
      rejectFetch(new Error('down'));
    });
    expect(mocks.fetchTimelineFavorites).toHaveBeenCalledTimes(1);
  });
});
