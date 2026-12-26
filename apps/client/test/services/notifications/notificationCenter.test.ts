import {
  NotificationCenter,
  buildDigestBody,
  digestNotificationTitle,
  pendingStoryUpdates,
  unseenBadgeCount,
  type DigestLine,
} from '@/src/services/notifications/notificationCenter';
import type { TFunction } from 'i18next';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationSettings,
} from '@/src/utils/ui/notificationSettings';

const settings = (patch: Partial<NotificationSettings> = {}): NotificationSettings => ({
  ...DEFAULT_NOTIFICATION_SETTINGS,
  ...patch,
});

const centerWith = (patch: Partial<NotificationSettings> = {}) =>
  new NotificationCenter(() => settings(patch));

describe('NotificationCenter', () => {
  it('counts each story once per window, per server', () => {
    const center = centerWith();
    center.accumulateStory('srv-a', 'story-1');
    center.accumulateStory('srv-a', 'story-1');
    center.accumulateStory('srv-a', 'story-2');
    center.accumulateStory('srv-b', 'story-1');

    expect(center.takeLines()).toEqual([
      { category: 'stories', serverId: 'srv-a', count: 2 },
      { category: 'stories', serverId: 'srv-b', count: 1 },
    ]);
    // Taken lines are cleared for the next window.
    expect(center.takeLines()).toEqual([]);
  });

  it('counts an unfocused story pending updates only when the person opted in', () => {
    const optedOut = centerWith();
    optedOut.trackUnfocusedStory('srv-a', 'story-1', 'My Story', 3);
    expect(optedOut.takeLines()).toEqual([]);

    const optedIn = centerWith({ unfocusedStories: true });
    optedIn.trackUnfocusedStory('srv-a', 'story-1', 'My Story', 3);
    // A later observation replaces the count; reaching zero (synced in the meantime) drops it.
    optedIn.trackUnfocusedStory('srv-a', 'story-1', 'My Story', 5);
    optedIn.trackUnfocusedStory('srv-a', 'story-2', 'Other Story', 2);
    optedIn.trackUnfocusedStory('srv-a', 'story-2', 'Other Story', 0);
    expect(optedIn.takeLines()).toEqual([
      {
        category: 'stories',
        serverId: 'srv-a',
        count: 5,
        storyId: 'story-1',
        storyTitle: 'My Story',
      },
    ]);
  });

  it('still honours the stories switch for unfocused pendings at flush', () => {
    const center = centerWith({ unfocusedStories: true, stories: false });
    center.trackUnfocusedStory('srv-a', 'story-1', 'My Story', 3);
    expect(center.takeLines()).toEqual([]);
  });

  it('drops unfocused pendings when the opt-in is turned off mid-window', () => {
    let current = settings({ unfocusedStories: true });
    const center = new NotificationCenter(() => current);
    center.trackUnfocusedStory('srv-a', 'story-1', 'My Story', 3);
    current = settings({ unfocusedStories: false });
    expect(center.takeLines()).toEqual([]);
  });

  it('computes pending updates as server version minus the synced cursor', () => {
    expect(pendingStoryUpdates(10, 7)).toBe(3);
    expect(pendingStoryUpdates(7, 7)).toBe(0);
    expect(pendingStoryUpdates(5, 9)).toBe(0);
  });

  it('ignores disabled categories at accumulation and again at flush', () => {
    let current = settings({ stories: true, social: true });
    const center = new NotificationCenter(() => current);
    center.accumulateStory('srv-a', 'story-1');
    center.accumulateSocial('srv-a', 2);
    current = settings({ stories: true, social: false });

    expect(center.takeLines()).toEqual([{ category: 'stories', serverId: 'srv-a', count: 1 }]);
  });

  it('does not accumulate a disabled category at all', () => {
    const center = centerWith({ stories: false });
    center.accumulateStory('srv-a', 'story-1');
    expect(center.takeLines()).toEqual([]);
  });

  it('discards the pending digest when the person comes back', () => {
    const center = centerWith();
    center.accumulateStory('srv-a', 'story-1');
    center.accumulateSocial('srv-a');
    center.discardPending();
    expect(center.takeLines()).toEqual([]);
  });

  it('merges probed lines and remembers what was announced', () => {
    const center = centerWith();
    center.accumulateSocial('srv-a');
    const lines = center.takeLines([{ category: 'news', serverId: 'server:srv-a', count: 3 }]);
    center.noteAnnounced('news', '2026-12-01T10:00:00.000Z');
    center.noteAnnounced('news', '2026-12-01T09:00:00.000Z');

    expect(lines).toEqual([
      { category: 'social', serverId: 'srv-a', count: 1 },
      { category: 'news', serverId: 'server:srv-a', count: 3 },
    ]);
    expect(center.getAnnouncedAt('news')).toBe('2026-12-01T10:00:00.000Z');
  });

  it('a revocation cancels the whole pending digest and survives alone', () => {
    const center = centerWith();
    center.accumulateStory('srv-a', 'story-1');
    center.accumulateSocial('srv-b', 3);

    expect(center.revoke('srv-a', 'Lost Story')).toEqual({
      serverId: 'srv-a',
      storyTitle: 'Lost Story',
    });
    expect(center.takeLines()).toEqual([]);
  });

  it('a revocation with Social off still cancels the digest but does not notify', () => {
    const center = centerWith({ social: false });
    center.accumulateStory('srv-a', 'story-1');

    expect(center.revoke('srv-a', 'Lost Story')).toBeNull();
    expect(center.takeLines()).toEqual([]);
  });
});

describe('digest text and badge', () => {
  const t = ((key: string) => key) as unknown as TFunction;

  it('orders lines by category and names their servers', () => {
    const body = buildDigestBody(
      [
        { category: 'social', serverId: 'srv-b', count: 1 },
        { category: 'stories', serverId: 'srv-a', count: 2 },
        { category: 'news', serverId: 'server:srv-a', count: 1 },
      ],
      t,
      (serverId) => `name:${serverId}`,
    );

    expect(body).toBe(
      'name:srv-a · notification_category_stories: 2\n' +
        'name:server:srv-a · notification_category_news: 1\n' +
        'name:srv-b · notification_category_social: 1',
    );
  });

  it('names an unfocused story with its pending count and server in the digest body', () => {
    const interpolating = ((key: string, options?: Record<string, unknown>) =>
      options?.title
        ? `${key}:${String(options.title)}:${String(options.count)}:${String(options.server)}`
        : key) as unknown as TFunction;
    const body = buildDigestBody(
      [
        {
          category: 'stories',
          serverId: 'srv-a',
          count: 4,
          storyId: 'story-1',
          storyTitle: 'My Story',
        },
        { category: 'stories', serverId: 'srv-a', count: 1 },
      ],
      interpolating,
      (serverId) => `name:${serverId}`,
    );

    expect(body).toBe(
      'notification_digest_story:My Story:4:name:srv-a\nname:srv-a · notification_category_stories: 1',
    );
  });

  it('titles a single-category digest by that category and a mixed one generically', () => {
    const storiesOnly: DigestLine[] = [
      { category: 'stories', serverId: 'srv-a', count: 2 },
      { category: 'stories', serverId: 'srv-b', count: 1, storyId: 's1', storyTitle: 'Mine' },
    ];
    expect(digestNotificationTitle(storiesOnly, t)).toBe('notification_title_stories');
    expect(digestNotificationTitle([{ category: 'news', serverId: 'srv-a', count: 1 }], t)).toBe(
      'notification_title_news',
    );
    expect(digestNotificationTitle([], t)).toBe('notification_digest_title');
    expect(
      digestNotificationTitle(
        [...storiesOnly, { category: 'social', serverId: 'srv-a', count: 1 }],
        t,
      ),
    ).toBe('notification_digest_title');
  });

  it('counts unseen conversations plus one per enabled unseen category', () => {
    expect(unseenBadgeCount(2, true, true, settings())).toBe(4);
    expect(unseenBadgeCount(2, true, true, settings({ news: false, timeline: false }))).toBe(2);
    expect(unseenBadgeCount(0, false, false, settings())).toBe(0);
  });
});
