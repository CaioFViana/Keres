/** @jest-environment node */
import type { AppDrizzleClient } from '@/src/db';
import { createUserProfileService } from '@/src/services/social/UserProfileService';

function fakeDb() {
  return {
    query: {
      users: { findFirst: jest.fn() },
      stories: { findFirst: jest.fn() },
      servers: { findFirst: jest.fn() },
    },
  };
}

it('returns the cached local profile slice for a user', async () => {
  const db = fakeDb();
  db.query.users.findFirst.mockResolvedValue({
    displayName: 'Lia',
    avatarColor: '#123456',
    avatarIcon: 'star',
  });

  const service = createUserProfileService(db as unknown as AppDrizzleClient);

  await expect(service.getLocalProfile('friend-1')).resolves.toEqual({
    displayName: 'Lia',
    avatarColor: '#123456',
    avatarIcon: 'star',
  });
  expect(db.query.users.findFirst).toHaveBeenCalledTimes(1);
});

it('returns undefined when there is no local user row', async () => {
  const db = fakeDb();
  db.query.users.findFirst.mockResolvedValue(undefined);

  const service = createUserProfileService(db as unknown as AppDrizzleClient);

  await expect(service.getLocalProfile('nobody')).resolves.toBeUndefined();
});

it('resolves the server linked to a story', async () => {
  const db = fakeDb();
  db.query.stories.findFirst.mockResolvedValue({ serverId: 'server-1' });
  db.query.servers.findFirst.mockResolvedValue({ id: 'server-1', url: 'https://example.test' });

  const service = createUserProfileService(db as unknown as AppDrizzleClient);

  await expect(service.getServerForStory('story-1')).resolves.toEqual({
    id: 'server-1',
    url: 'https://example.test',
  });
});

it('returns undefined for a local-only story without asking for a server', async () => {
  const db = fakeDb();
  db.query.stories.findFirst.mockResolvedValue({ serverId: null });

  const service = createUserProfileService(db as unknown as AppDrizzleClient);

  await expect(service.getServerForStory('story-1')).resolves.toBeUndefined();
  expect(db.query.servers.findFirst).not.toHaveBeenCalled();
});
