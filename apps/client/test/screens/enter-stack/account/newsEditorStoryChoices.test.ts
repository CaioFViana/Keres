import {
  filterStoriesByQuery,
  storyOwnerName,
} from '@/src/screens/enter-stack/account/storyChoiceLabel';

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

describe('filterStoriesByQuery', () => {
  const choices = [
    { id: 's1', title: 'Falls', userId: 'server-user' },
    { id: 's2', title: 'Rises', userId: 'local-user' },
  ];
  const ownerOf = (story: (typeof choices)[number]) =>
    storyOwnerName({
      storyUserId: story.userId,
      serverIdUser: 'server-user',
      serverUserName: 'caio',
      localUsername: 'local',
    });

  it('keeps every choice when the search is blank', () => {
    expect(filterStoriesByQuery(choices, '  ', ownerOf)).toEqual(choices);
  });

  it('matches by title and by the owner’s @name alike', () => {
    expect(filterStoriesByQuery(choices, 'fall', ownerOf).map((s) => s.id)).toEqual(['s1']);
    expect(filterStoriesByQuery(choices, '@CAI', ownerOf).map((s) => s.id)).toEqual(['s1']);
    expect(filterStoriesByQuery(choices, 'local', ownerOf).map((s) => s.id)).toEqual(['s2']);
    expect(filterStoriesByQuery(choices, 'zzz', ownerOf)).toEqual([]);
  });
});
