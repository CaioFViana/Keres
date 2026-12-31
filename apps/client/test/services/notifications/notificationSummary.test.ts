import type { NotificationSummary } from '@keres/shared';
import { FriendStatus } from '@keres/shared';
import {
  digestFromSummary,
  isSyncParticipant,
  messagePeerKey,
} from '@/src/services/notifications/notificationSummary';
import {
  EMPTY_CHECKPOINT,
  type ServerNotificationCheckpoint,
} from '@/src/state/ui/notificationCheckpointStore';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationSettings,
} from '@/src/utils/ui/notificationSettings';

const settings = (patch: Partial<NotificationSettings> = {}): NotificationSettings => ({
  ...DEFAULT_NOTIFICATION_SETTINGS,
  unfocusedStories: true,
  ...patch,
});

const summary = (patch: Partial<NotificationSummary> = {}): NotificationSummary => ({
  serverNow: '2026-12-31T01:00:00.000Z',
  stories: [{ storyId: 's1', pending: 4 }],
  newStories: ['s-new'],
  missingStories: ['s-gone'],
  news: { count: 2, newestAt: '2026-12-31T00:30:00.000Z' },
  timeline: { count: 1, newestAt: '2026-12-31T00:20:00.000Z' },
  social: {
    invitations: [{ id: 'i1', fromUserId: 'u1' }],
    friendships: [{ id: 'f1', fromUserId: 'u2', status: FriendStatus.PENDING }],
  },
  messages: [
    { peerUserId: 'u1', lastMessageId: 'm1', at: '2026-12-31T00:40:00.000Z' },
    { peerUserId: null, lastMessageId: 'm2', at: '2026-12-31T00:41:00.000Z' },
  ],
  ...patch,
});

const context = (patch: Partial<Parameters<typeof digestFromSummary>[1]> = {}) => ({
  serverId: 'srv-1',
  settings: settings(),
  storyTitleById: new Map([['s1', 'Moon Story']]),
  notifyWorthyStoryIds: new Set(['s1']),
  checkpoint: EMPTY_CHECKPOINT,
  ...patch,
});

describe('isSyncParticipant', () => {
  const account = 'me';

  it('announces stories this account owns on the server, favourited or not', () => {
    expect(isSyncParticipant(account, { storyId: 's1', ownerUserId: 'me' }, new Set())).toBe(true);
  });

  it('announces stories this account collaborates on (owner is someone else)', () => {
    expect(
      isSyncParticipant(account, { storyId: 's1', ownerUserId: 'other' }, new Set(['s1'])),
    ).toBe(true);
    expect(isSyncParticipant(account, { storyId: 's1', ownerUserId: null }, new Set(['s1']))).toBe(
      true,
    );
  });

  it('stays silent for stories this account neither owns nor collaborates on', () => {
    expect(
      isSyncParticipant(account, { storyId: 's1', ownerUserId: 'other' }, new Set(['s2'])),
    ).toBe(false);
    expect(isSyncParticipant(account, { storyId: 's1', ownerUserId: null }, new Set())).toBe(false);
  });
});

describe('digestFromSummary', () => {
  it('builds one line per category, with the story titled and social combined', () => {
    const result = digestFromSummary(summary(), context());
    expect(result.lines).toEqual([
      { category: 'stories', serverId: 'srv-1', count: 4, storyId: 's1', storyTitle: 'Moon Story' },
      { category: 'news', serverId: 'srv-1', count: 2 },
      { category: 'timeline', serverId: 'srv-1', count: 1 },
      { category: 'social', serverId: 'srv-1', count: 2 },
    ]);
    expect(result.newStories).toEqual(['s-new']);
    expect(result.missingStories).toEqual(['s-gone']);
    expect(result.messagesToAnnounce).toHaveLength(2);
  });

  it('honours the category switches and the unfocused-stories opt-in', () => {
    const result = digestFromSummary(
      summary(),
      context({ settings: settings({ news: false, unfocusedStories: false }) }),
    );
    expect(result.lines.map((line) => line.category)).toEqual(['timeline', 'social']);
    // Stories arrive through applied pulls instead; only the opt-in names unfocused ones.
    const pulledOnly = digestFromSummary(
      summary(),
      context({ settings: settings({ stories: false }) }),
    );
    expect(pulledOnly.lines.map((line) => line.category)).toEqual(['news', 'timeline', 'social']);
  });

  it('drops stories the favourites gate or the title lookup does not let through', () => {
    expect(
      digestFromSummary(summary(), context({ notifyWorthyStoryIds: new Set() })).lines,
    ).not.toEqual(expect.arrayContaining([expect.objectContaining({ category: 'stories' })]));
    expect(digestFromSummary(summary(), context({ storyTitleById: new Map() })).lines).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ category: 'stories' })]),
    );
  });

  it('does not re-announce news newer marks already covered, nor messages already announced', () => {
    const checkpoint: ServerNotificationCheckpoint = {
      ...EMPTY_CHECKPOINT,
      announcedNewsAt: '2026-12-31T00:30:00.000Z',
      lastMessageIdByPeer: { u1: 'm1' },
    };
    const result = digestFromSummary(summary(), context({ checkpoint }));
    expect(result.lines.map((line) => line.category)).not.toContain('news');
    expect(result.messagesToAnnounce).toEqual([
      { peerUserId: null, lastMessageId: 'm2', at: '2026-12-31T00:41:00.000Z' },
    ]);
    expect(messagePeerKey(null)).toBe('admin');
  });
});
