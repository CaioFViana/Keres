import { storyOwnerName } from '@/src/screens/enter-stack/account/storyChoiceLabel';

describe('storyOwnerName', () => {
  it('names a pulled story by the server account, a local one by this device’s username', () => {
    expect(
      storyOwnerName({
        storyUserId: 'server-user',
        serverIdUser: 'server-user',
        serverUserName: 'caio',
        localUsername: 'local',
      }),
    ).toBe('caio');
    expect(
      storyOwnerName({
        storyUserId: 'local-user',
        serverIdUser: 'server-user',
        serverUserName: 'caio',
        localUsername: 'local',
      }),
    ).toBe('local');
    expect(
      storyOwnerName({
        storyUserId: null,
        serverIdUser: null,
        serverUserName: null,
        localUsername: null,
      }),
    ).toBe('');
  });
});
