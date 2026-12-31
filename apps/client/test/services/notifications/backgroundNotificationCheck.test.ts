import type { NotificationSummary } from '@keres/shared';
import { FriendStatus } from '@keres/shared';
import {
  runBackgroundNotificationCheck,
  type BackgroundCheckDeps,
} from '@/src/services/notifications/backgroundNotificationCheck';
import {
  EMPTY_CHECKPOINT,
  type ServerNotificationCheckpoint,
} from '@/src/state/ui/notificationCheckpointStore';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationSettings,
} from '@/src/utils/ui/notificationSettings';
import type { OutgoingNotification } from '@/src/services/notifications/notificationPort';

const server = { id: 'srv-1', url: 'https://keres.example', name: 'Keres' } as never;
const t = ((key: string, options?: Record<string, unknown>) =>
  options?.count !== undefined
    ? `${key}:${options.count}`
    : options?.name !== undefined
      ? `${key}:${options.name}`
      : key) as never;

function summary(patch: Partial<NotificationSummary> = {}): NotificationSummary {
  return {
    serverNow: '2026-12-31T01:00:00.000Z',
    stories: [{ storyId: 's1', pending: 3 }],
    newStories: ['s-new'],
    missingStories: [],
    news: { count: 2, newestAt: '2026-12-31T00:30:00.000Z' },
    timeline: { count: 0, newestAt: null },
    social: {
      invitations: [{ id: 'i1', fromUserId: 'u1' }],
      friendships: [],
    },
    messages: [{ peerUserId: 'u1', lastMessageId: 'm1', at: '2026-12-31T00:40:00.000Z' }],
    ...patch,
  };
}

function harness(
  options: {
    advertises?: boolean;
    answer?: NotificationSummary | null;
    previews?: Map<string, number>;
    settings?: Partial<NotificationSettings>;
    checkpoint?: ServerNotificationCheckpoint;
  } = {},
) {
  const presented: OutgoingNotification[] = [];
  const advances: {
    serverId: string;
    marks: Parameters<BackgroundCheckDeps['advanceCheckpoint']>[1];
  }[] = [];
  const deps: BackgroundCheckDeps = {
    servers: async () => [server],
    manifestForServer: async () => [{ storyId: 's1', localVersion: 2 }],
    storyTitleById: async () => new Map([['s1', 'Moon Story']]),
    notifyWorthyStoryIds: async () => new Set(['s1']),
    settings: () => ({
      ...DEFAULT_NOTIFICATION_SETTINGS,
      unfocusedStories: true,
      ...options.settings,
    }),
    checkpointOf: () => options.checkpoint ?? EMPTY_CHECKPOINT,
    advanceCheckpoint: async (serverId, marks) => {
      advances.push({ serverId, marks });
    },
    advertisesSummary: async () => options.advertises ?? true,
    fetchSummary: async () => options.answer ?? summary(),
    fetchPreviews: async () => options.previews ?? new Map(),
    peerName: async (_serverId, peerUserId) => (peerUserId ? 'Ana' : 'Administrators'),
    present: async (notification) => {
      presented.push(notification);
      return true;
    },
    serverName: () => 'Keres',
    t,
  };
  return { deps, presented, advances };
}

describe('runBackgroundNotificationCheck', () => {
  it('posts one notification per category present, plus message and new-story alerts, then advances marks', async () => {
    const { deps, presented, advances } = harness();
    const outcome = await runBackgroundNotificationCheck(deps);

    expect(outcome).toEqual({ serversChecked: 1, serversViaSummary: 1, notificationsPosted: 5 });
    expect(presented.map((n) => n.tag)).toEqual([
      'stories-srv-1',
      'news-srv-1',
      'social-srv-1',
      'stories-new-srv-1',
      'messages-srv-1-u1',
    ]);
    expect(presented.find((n) => n.channelId === 'messages')?.title).toBe('message_received:Ana');
    expect(advances).toEqual([
      {
        serverId: 'srv-1',
        marks: {
          watermark: '2026-12-31T01:00:00.000Z',
          newsAt: '2026-12-31T00:30:00.000Z',
          timelineAt: null,
          messageIdByPeer: { u1: 'm1' },
        },
      },
    ]);
  });

  it('falls back to previews-only stories against a 1.11 server', async () => {
    const { deps, presented, advances } = harness({
      advertises: false,
      previews: new Map([['s1', 9]]),
    });
    const outcome = await runBackgroundNotificationCheck(deps);

    expect(outcome.serversViaSummary).toBe(0);
    expect(presented).toHaveLength(1);
    expect(presented[0].tag).toBe('stories-srv-1');
    expect(presented[0].channelId).toBe('stories');
    // No summary watermark exists to advance on the fallback path.
    expect(advances[0].marks.watermark).toBeNull();
  });

  it('announces nothing new for an already-announced message', async () => {
    const { deps, presented } = harness({
      checkpoint: { ...EMPTY_CHECKPOINT, lastMessageIdByPeer: { u1: 'm1' } },
    });
    const outcome = await runBackgroundNotificationCheck(deps);
    expect(presented.some((n) => n.channelId === 'messages')).toBe(false);
    expect(outcome.notificationsPosted).toBe(4);
  });

  it('keeps messages immediate even when every digest category is off', async () => {
    const { deps, presented } = harness({
      settings: {
        stories: false,
        news: false,
        timeline: false,
        social: false,
        unfocusedStories: false,
      },
    });
    await runBackgroundNotificationCheck(deps);
    expect(presented.map((n) => n.channelId)).toEqual(['messages']);
  });

  it('friendship-only social change still posts the social channel', async () => {
    const answer = summary({
      stories: [],
      newStories: [],
      news: { count: 0, newestAt: null },
      messages: [],
      social: {
        invitations: [],
        friendships: [{ id: 'f1', fromUserId: 'u2', status: FriendStatus.PENDING }],
      },
    });
    const { deps, presented } = harness({ answer });
    await runBackgroundNotificationCheck(deps);
    expect(presented).toHaveLength(1);
    expect(presented[0].channelId).toBe('social');
  });
});
