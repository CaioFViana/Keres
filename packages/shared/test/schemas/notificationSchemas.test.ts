import { describe, expect, it } from 'vitest';
import {
  hasNotificationSummary,
  NOTIFICATION_MANIFEST_MAX,
  NotificationSummaryRequestSchema,
  NotificationSummarySchema,
  PushSubscriptionRegistrationSchema,
  VapidPublicKeyResponseSchema,
  WakePayloadSchema,
} from '../../index';

describe('NotificationSummaryRequestSchema', () => {
  it('baselines on first look and defaults an empty manifest', () => {
    expect(NotificationSummaryRequestSchema.parse({ since: null })).toEqual({
      since: null,
      stories: [],
    });
  });

  it('accepts a server-issued watermark and manifest entries', () => {
    const parsed = NotificationSummaryRequestSchema.parse({
      since: '2026-12-31T00:00:00.000Z',
      stories: [{ storyId: 's1', localVersion: 7 }],
    });
    expect(parsed.stories).toEqual([{ storyId: 's1', localVersion: 7 }]);
  });

  it('refuses a non-ISO watermark, negative versions and an oversized manifest', () => {
    expect(NotificationSummaryRequestSchema.safeParse({ since: 'tomorrow' }).success).toBe(false);
    expect(
      NotificationSummaryRequestSchema.safeParse({
        since: null,
        stories: [{ storyId: 's1', localVersion: -1 }],
      }).success,
    ).toBe(false);
    expect(
      NotificationSummaryRequestSchema.safeParse({
        since: null,
        stories: Array.from({ length: NOTIFICATION_MANIFEST_MAX + 1 }, () => ({
          storyId: 's',
          localVersion: 0,
        })),
      }).success,
    ).toBe(false);
  });
});

describe('NotificationSummarySchema', () => {
  it('parses a full answer with every category', () => {
    const answer = {
      serverNow: '2026-12-31T01:00:00.000Z',
      stories: [{ storyId: 's1', pending: 3 }],
      newStories: ['s2'],
      missingStories: ['s-old'],
      news: { count: 2, newestAt: '2026-12-31T00:30:00.000Z' },
      timeline: { count: 0, newestAt: null },
      social: {
        invitations: [{ id: 'i1', fromUserId: 'u1' }],
        friendships: [{ id: 'f1', fromUserId: 'u2', status: 'pending' }],
      },
      messages: [{ peerUserId: 'u3', lastMessageId: 'm1', at: '2026-12-31T00:45:00.000Z' }],
    };
    expect(NotificationSummarySchema.parse(answer)).toEqual(answer);
  });

  it('refuses a non-positive pending (the server only returns positive deltas)', () => {
    expect(
      NotificationSummarySchema.safeParse({
        serverNow: '2026-12-31T01:00:00.000Z',
        stories: [{ storyId: 's1', pending: 0 }],
        newStories: [],
        missingStories: [],
        news: { count: 0, newestAt: null },
        timeline: { count: 0, newestAt: null },
        social: { invitations: [], friendships: [] },
        messages: [],
      }).success,
    ).toBe(false);
  });
});

describe('PushSubscriptionRegistrationSchema', () => {
  it('accepts both registration kinds', () => {
    expect(
      PushSubscriptionRegistrationSchema.parse({
        kind: 'web-vapid',
        endpoint: 'https://push.example/sub/1',
        keys: { p256dh: 'k', auth: 'a' },
      }).kind,
    ).toBe('web-vapid');
    expect(
      PushSubscriptionRegistrationSchema.parse({
        kind: 'unifiedpush',
        endpoint: 'https://ntfy.example/up/1',
      }).kind,
    ).toBe('unifiedpush');
  });

  it('refuses web-vapid without keys and unknown kinds', () => {
    expect(
      PushSubscriptionRegistrationSchema.safeParse({
        kind: 'web-vapid',
        endpoint: 'https://push.example/sub/1',
      }).success,
    ).toBe(false);
    expect(
      PushSubscriptionRegistrationSchema.safeParse({
        kind: 'fcm',
        endpoint: 'https://push.example/sub/1',
      }).success,
    ).toBe(false);
  });
});

describe('WakePayloadSchema and VapidPublicKeyResponseSchema', () => {
  it('accepts the content-free wake and both key answers', () => {
    expect(WakePayloadSchema.parse({ v: 1, serverId: 'srv-1' })).toEqual({
      v: 1,
      serverId: 'srv-1',
    });
    expect(VapidPublicKeyResponseSchema.parse({ enabled: true, publicKey: 'pk' })).toEqual({
      enabled: true,
      publicKey: 'pk',
    });
    expect(VapidPublicKeyResponseSchema.parse({ enabled: false })).toEqual({ enabled: false });
  });
});

describe('hasNotificationSummary', () => {
  it('is the capability check old servers fail by omission', () => {
    expect(hasNotificationSummary({ notificationSummary: true })).toBe(true);
    expect(hasNotificationSummary({ version: '1.11.1' })).toBe(false);
    expect(hasNotificationSummary({ notificationSummary: false })).toBe(false);
    expect(hasNotificationSummary(null)).toBe(false);
    expect(hasNotificationSummary('yes')).toBe(false);
  });
});
