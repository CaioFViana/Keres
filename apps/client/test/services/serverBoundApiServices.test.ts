/**
 * @jest-environment node
 */
import { FriendshipApiService } from '@/src/services/api/FriendshipApiService';
import {
  PublicationApiService,
  type PublishManuscriptOptions,
} from '@/src/services/api/PublicationApiService';
import { createKeresAxiosInstance } from '@/src/services/api/apiClient';
import { storyInvitationApi } from '@/src/services/api/StoryInvitationApiService';
import { storyPermissionApi } from '@/src/services/social/StoryPermissionService';
import { UserApiService } from '@/src/services/api/UserApiService';

const mockClient = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  delete: jest.fn(),
  setTokenProvider: jest.fn(),
  setActiveServer: jest.fn(),
};
jest.mock('@/src/services/api/apiClient', () => ({ createKeresAxiosInstance: jest.fn() }));
jest.mock('@/src/services/auth/AuthTokenManager', () => ({ authTokenManager: {} }));

const server = { id: 'server', idUser: 'me', url: 'https://target.test' } as any;

beforeEach(() => {
  jest.clearAllMocks();
  (createKeresAxiosInstance as jest.Mock).mockReturnValue(mockClient);
});

describe('server-bound API services', () => {
  it('binds StoryPermissionService requests to the supplied server and sends collaborator data', async () => {
    mockClient.get.mockResolvedValue({ data: [{ id: 'permission' }] });
    mockClient.post.mockResolvedValue({});

    await expect(storyPermissionApi.getCollaborators(server, 'story')).resolves.toEqual([
      { id: 'permission' },
    ]);
    await storyPermissionApi.updateCollaboratorPermission(server, 'story', 'writer', 'writer');

    expect(createKeresAxiosInstance).toHaveBeenCalledWith({ baseURL: server.url });
    expect(mockClient.setTokenProvider).toHaveBeenCalled();
    expect(mockClient.setActiveServer).toHaveBeenCalledWith(server);
    expect(mockClient.get).toHaveBeenCalledWith('/story-permissions/story/story');
    expect(mockClient.post).toHaveBeenCalledWith('/story-permissions/', {
      storyId: 'story',
      targetUserId: 'writer',
      permissionType: 'writer',
    });
    await storyPermissionApi.updateCollaboratorPermission(server, 'story', 'writer', 'reader');
    await storyPermissionApi.removeCollaborator(server, 'story', 'writer');

    expect(mockClient.post).toHaveBeenCalledWith('/story-permissions/', {
      storyId: 'story',
      targetUserId: 'writer',
      permissionType: 'reader',
    });
    // A custom role is sent when assigning one, and sent as null when clearing back to the tier.
    await storyPermissionApi.updateCollaboratorPermission(
      server,
      'story',
      'writer',
      'reader',
      'role-1',
    );
    expect(mockClient.post).toHaveBeenLastCalledWith('/story-permissions/', {
      storyId: 'story',
      targetUserId: 'writer',
      permissionType: 'reader',
      roleId: 'role-1',
    });
    await storyPermissionApi.updateCollaboratorPermission(
      server,
      'story',
      'writer',
      'writer',
      null,
    );
    expect(mockClient.post).toHaveBeenLastCalledWith('/story-permissions/', {
      storyId: 'story',
      targetUserId: 'writer',
      permissionType: 'writer',
      roleId: null,
    });
    expect(mockClient.delete).toHaveBeenCalledWith('/story-permissions/story/story/user/writer');
  });

  it('maps the story invitation endpoints of the supplied server', async () => {
    mockClient.get.mockResolvedValue({ data: [{ id: 'inv' }] });
    mockClient.post.mockResolvedValue({ data: { id: 'inv' } });
    mockClient.put.mockResolvedValue({ data: { storyId: 'story' } });
    mockClient.delete.mockResolvedValue({});

    await expect(storyInvitationApi.list(server)).resolves.toEqual([{ id: 'inv' }]);
    await storyInvitationApi.listForStory(server, 'story');
    await expect(storyInvitationApi.invite(server, 'story', 'bia', 'writer')).resolves.toEqual({
      id: 'inv',
    });
    await expect(storyInvitationApi.accept(server, 'inv')).resolves.toEqual({ storyId: 'story' });
    await storyInvitationApi.remove(server, 'inv');

    expect(mockClient.setActiveServer).toHaveBeenCalledWith(server);
    expect(mockClient.get).toHaveBeenCalledWith('/friend/story-invitations/');
    expect(mockClient.get).toHaveBeenCalledWith('/friend/story-invitations/story/story');
    expect(mockClient.post).toHaveBeenCalledWith('/friend/story-invitations/', {
      storyId: 'story',
      targetUserId: 'bia',
      permissionType: 'writer',
    });
    await storyInvitationApi.invite(server, 'story', 'bia', 'reader', 'role-1');
    expect(mockClient.post).toHaveBeenLastCalledWith('/friend/story-invitations/', {
      storyId: 'story',
      targetUserId: 'bia',
      permissionType: 'reader',
      roleId: 'role-1',
    });
    expect(mockClient.put).toHaveBeenCalledWith('/friend/story-invitations/inv/accept');
    expect(mockClient.delete).toHaveBeenCalledWith('/friend/story-invitations/inv');
  });

  it('maps FriendshipApiService endpoints and treats a missing user detail as absent', async () => {
    mockClient.post.mockResolvedValue({ data: { id: 'friendship' } });
    mockClient.get.mockRejectedValue({ response: { status: 404 } });
    const service = new FriendshipApiService();

    await expect(service.sendFriendRequest(server, 'friend')).resolves.toEqual({
      id: 'friendship',
    });
    await expect(service.getUserDetails(server, 'missing')).resolves.toBeUndefined();
    expect(mockClient.post).toHaveBeenCalledWith('/friend/request/friend');
    expect(mockClient.get).toHaveBeenCalledWith('/user/details/missing');
  });

  it('encodes UserApiService tags and exposes a missing profile as undefined', async () => {
    mockClient.get
      .mockResolvedValueOnce({ data: { id: 'user', username: 'Ada' } })
      .mockRejectedValueOnce({ response: { status: 404 } });
    const service = new UserApiService();

    await expect(service.getUserByTag(server, 'ada/lovelace')).resolves.toEqual({
      id: 'user',
      username: 'Ada',
    });
    await expect(service.getOwnProfile(server)).resolves.toBeUndefined();
    expect(mockClient.get).toHaveBeenNthCalledWith(1, '/user/by-tag/ada%2Flovelace');
    expect(mockClient.get).toHaveBeenNthCalledWith(2, '/user/details/me');
  });

  it('regenerates recovery codes with the current password and returns the fresh batch', async () => {
    mockClient.put.mockResolvedValue({ data: { recoveryCodes: ['AAAAA-11111', 'BBBBB-22222'] } });
    const service = new UserApiService();

    await expect(service.regenerateRecoveryCodes(server, 'hunter2')).resolves.toEqual([
      'AAAAA-11111',
      'BBBBB-22222',
    ]);
    expect(mockClient.put).toHaveBeenCalledWith('/user/recovery-codes', {
      currentPassword: 'hunter2',
    });
  });

  it('maps every FriendshipApiService action to its endpoint and lists friendships', async () => {
    mockClient.put.mockResolvedValue({ data: { id: 'accepted' } });
    mockClient.delete.mockResolvedValue({ data: { id: 'gone' } });
    mockClient.post.mockResolvedValue({ data: { id: 'listed' } });
    mockClient.get.mockResolvedValue({ data: [{ id: 'friend-1' }] });
    const service = new FriendshipApiService();

    await expect(service.acceptFriendRequest(server, 'friend')).resolves.toEqual({
      id: 'accepted',
    });
    await expect(service.declineFriendRequest(server, 'friend')).resolves.toEqual({ id: 'gone' });
    await expect(service.unfriendUser(server, 'friend')).resolves.toEqual({ id: 'gone' });
    await expect(service.cancelSentFriendRequest(server, 'friend')).resolves.toEqual({
      id: 'gone',
    });
    await expect(service.blacklistUser(server, 'friend')).resolves.toEqual({ id: 'listed' });
    await expect(service.unblacklistUser(server, 'friend')).resolves.toEqual({ id: 'gone' });
    await expect(service.getFriendships(server)).resolves.toEqual([{ id: 'friend-1' }]);

    expect(mockClient.put).toHaveBeenCalledWith('/friend/accept/friend');
    expect(mockClient.delete).toHaveBeenCalledWith('/friend/decline/friend');
    expect(mockClient.delete).toHaveBeenCalledWith('/friend/unfriend/friend');
    expect(mockClient.delete).toHaveBeenCalledWith('/friend/request/friend');
    expect(mockClient.post).toHaveBeenCalledWith('/friend/blacklist/friend');
    expect(mockClient.delete).toHaveBeenCalledWith('/friend/blacklist/friend');
    expect(mockClient.get).toHaveBeenCalledWith('/friend/');
  });

  it('returns user details and rethrows a non-404 failure after logging it', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockClient.get
      .mockResolvedValueOnce({ data: { id: 'user', username: 'Ada' } })
      .mockRejectedValueOnce(new Error('boom'));
    const service = new FriendshipApiService();

    await expect(service.getUserDetails(server, 'user')).resolves.toEqual({
      id: 'user',
      username: 'Ada',
    });
    await expect(service.getUserDetails(server, 'user')).rejects.toThrow('boom');
    expect(console.error).toHaveBeenCalledWith('Error fetching user details:', expect.any(Error));
    (console.error as jest.Mock).mockRestore();
  });

  it('edits the tag and profile, changes the password and reads the own profile', async () => {
    mockClient.put.mockResolvedValue({ data: { id: 'me', tag: 'ada' } });
    mockClient.get.mockResolvedValue({ data: { id: 'me', username: 'Ada' } });
    const service = new UserApiService();

    await expect(service.updateOwnTag(server, 'ada')).resolves.toEqual({ id: 'me', tag: 'ada' });
    await expect(service.updateProfile(server, { displayName: 'Ada' } as never)).resolves.toEqual({
      id: 'me',
      tag: 'ada',
    });
    await expect(service.changeOwnPassword(server, 'old', 'new')).resolves.toBeUndefined();
    await expect(service.getOwnProfile(server)).resolves.toEqual({
      id: 'me',
      username: 'Ada',
    });

    expect(mockClient.put).toHaveBeenCalledWith('/user/tag', { tag: 'ada' });
    expect(mockClient.put).toHaveBeenCalledWith('/user/profile', { displayName: 'Ada' });
    expect(mockClient.put).toHaveBeenCalledWith('/user/password', {
      currentPassword: 'old',
      newPassword: 'new',
    });
    expect(mockClient.get).toHaveBeenCalledWith('/user/details/me');
  });

  it('rethrows a non-404 user lookup failure instead of reporting the user absent', async () => {
    mockClient.get.mockRejectedValueOnce(new Error('boom'));
    const service = new UserApiService();

    await expect(service.getUserByTag(server, 'ada')).rejects.toThrow('boom');
    mockClient.get.mockRejectedValueOnce(new Error('boom'));
    await expect(service.getOwnProfile(server)).rejects.toThrow('boom');
  });

  it('reads and writes the author page texts, treating a server without the route as having none', async () => {
    const service = new UserApiService();
    const texts = {
      biography: 'Hi',
      links: [{ label: 'Site', url: 'https://example.com' }],
      theme: null,
    };
    mockClient.get.mockResolvedValueOnce({ data: texts });
    await expect(service.getPublicProfile(server)).resolves.toEqual(texts);
    expect(mockClient.get).toHaveBeenCalledWith('/user/public-profile');

    mockClient.get.mockRejectedValueOnce({ response: { status: 404 } });
    await expect(service.getPublicProfile(server)).resolves.toBeUndefined();
    mockClient.get.mockRejectedValueOnce(new Error('boom'));
    await expect(service.getPublicProfile(server)).rejects.toThrow('boom');

    mockClient.put.mockResolvedValueOnce({ data: texts });
    await expect(service.updatePublicProfile(server, { biography: 'Hi' })).resolves.toEqual(texts);
    expect(mockClient.put).toHaveBeenCalledWith('/user/public-profile', { biography: 'Hi' });
  });

  it('reads the own plan, treats a server without the route as having none, and rethrows other failures', async () => {
    const service = new UserApiService();
    mockClient.get.mockResolvedValueOnce({ data: { tierName: 'Free' } });

    await expect(service.getOwnPlan(server)).resolves.toEqual({ tierName: 'Free' });
    expect(mockClient.get).toHaveBeenCalledWith('/user/plan');

    mockClient.get.mockRejectedValueOnce({ response: { status: 404 } });
    await expect(service.getOwnPlan(server)).resolves.toBeNull();

    mockClient.get.mockRejectedValueOnce(new Error('boom'));
    await expect(service.getOwnPlan(server)).rejects.toThrow('boom');
  });

  it('asks the server whether its public pages are on, and says nothing when it cannot tell', async () => {
    const service = new PublicationApiService();
    mockClient.get.mockResolvedValueOnce({ data: { showcaseEnabled: false } });
    await expect(service.isShowcaseEnabled(server)).resolves.toBe(false);
    expect(mockClient.get).toHaveBeenCalledWith('/public/config');

    mockClient.get.mockResolvedValueOnce({ data: { showcaseEnabled: true } });
    await expect(service.isShowcaseEnabled(server)).resolves.toBe(true);

    mockClient.get.mockResolvedValueOnce({ data: {} });
    await expect(service.isShowcaseEnabled(server)).resolves.toBeUndefined();

    mockClient.get.mockRejectedValueOnce(new Error('offline'));
    await expect(service.isShowcaseEnabled(server)).resolves.toBeUndefined();
  });

  it('maps every PublicationApiService route to its endpoint', async () => {
    mockClient.get.mockResolvedValue({ data: [{ id: 'pub-1' }] });
    mockClient.post.mockResolvedValue({ data: { id: 'pub-2' } });
    mockClient.put.mockResolvedValue({});
    mockClient.delete.mockResolvedValue({});
    const service = new PublicationApiService();

    await expect(service.listVisible(server)).resolves.toEqual([{ id: 'pub-1' }]);
    await expect(service.getStoryShowcase(server, 'story')).resolves.toEqual([{ id: 'pub-1' }]);
    // Visibility travels with the publication so an earlier protection cannot linger silently.
    await expect(
      service.publish(server, 'story', 7, 'both', 'password', 'secret'),
    ).resolves.toEqual({ id: 'pub-2' });
    await service.setVisibility(server, 'story', 'public');
    await service.deletePublication(server, 'story', 'pub-1');
    await service.unpublish(server, 'story');

    expect(mockClient.get).toHaveBeenCalledWith('/stories/publications/mine');
    expect(mockClient.get).toHaveBeenCalledWith('/stories/story/publications');
    // The request always carries the axios config third: empty without options.
    expect(mockClient.post).toHaveBeenCalledWith(
      '/stories/story/publications',
      {
        operationVersion: 7,
        labelMode: 'both',
        visibility: 'password',
        password: 'secret',
        includePackage: true,
      },
      {},
    );

    // The manuscript travels as render options only: no bytes leave the device.
    const manuscript: PublishManuscriptOptions = {
      format: 'md',
      includeLooseScenes: false,
      includeSceneNames: true,
      includeToc: false,
      resetSceneNumbers: false,
      style: { quotes: 'curly' },
      sceneOrder: 'shuffled',
      labels: {
        goToPage: 'Go to page',
        sceneWord: 'scene',
        goToScene: 'See',
        looseHeading: 'Loose scenes',
        tocHeading: 'Contents',
        endOfExcerpt: 'end of this excerpt',
        chooseStart: 'Choose where to begin',
        beginAt: 'Begin',
        pageLabel: 'Page',
        frameLabel: 'Frame',
        mediaRemoved: 'Image removed',
        musicLabel: 'Music',
        songsHeading: 'Songs',
      },
      author: null,
      language: 'en',
    };
    await service.publish(server, 'story', 7, 'both', 'public', undefined, manuscript);
    expect(mockClient.post).toHaveBeenCalledWith(
      '/stories/story/publications',
      {
        operationVersion: 7,
        labelMode: 'both',
        visibility: 'public',
        password: undefined,
        manuscript,
        includePackage: true,
      },
      {},
    );

    // The story file may be left out when something else is published in its place.
    await service.publish(
      server,
      'story',
      7,
      'both',
      'public',
      undefined,
      undefined,
      {} as never,
      false,
    );
    expect(mockClient.post).toHaveBeenLastCalledWith(
      '/stories/story/publications',
      {
        operationVersion: 7,
        labelMode: 'both',
        visibility: 'public',
        password: undefined,
        manuscript: undefined,
        reader: {},
        includePackage: false,
      },
      {},
    );
    expect(mockClient.put).toHaveBeenCalledWith('/stories/story/showcase', {
      visibility: 'public',
      password: undefined,
    });
    expect(mockClient.delete).toHaveBeenCalledWith('/stories/story/publications/pub-1');
    expect(mockClient.delete).toHaveBeenCalledWith('/stories/story/publications');
  });

  it('maps publish options onto the request config', async () => {
    mockClient.post.mockResolvedValue({ data: { id: 'pub-3' } });
    const service = new PublicationApiService();
    const seen: number[] = [];
    const controller = new AbortController();

    await service.publish(
      server,
      'story',
      7,
      'both',
      'public',
      undefined,
      undefined,
      undefined,
      true,
      undefined,
      {
        timeoutMs: 90000,
        signal: controller.signal,
        onUploadProgress: (fraction: number) => seen.push(fraction),
      },
    );

    expect(mockClient.post).toHaveBeenCalledTimes(1);
    const config = mockClient.post.mock.calls[0][2] as {
      timeout?: number;
      signal?: AbortSignal;
      onUploadProgress?: (event: { loaded?: number; total?: number }) => void;
    };
    expect(config.timeout).toBe(90000);
    expect(config.signal).toBe(controller.signal);
    // Loaded over total reaches the callback as a 0–1 fraction.
    config.onUploadProgress?.({ loaded: 1, total: 4 });
    expect(seen).toEqual([0.25]);
  });
});
