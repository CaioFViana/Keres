import { z } from 'zod';
import { FriendStatus } from '../../metadata/FriendStatus';
import type {
  NotificationSummary,
  NotificationSummaryRequest,
  PushSubscriptionRegistration,
  VapidPublicKeyResponse,
  WakePayload,
} from './NotificationWire';

/**
 * Zod mirrors of `NotificationWire.ts`, for the API routes to validate with
 * and the client to parse defensively. `since` is always a server-issued
 * instant (or `null` on first look) — a client-supplied clock is never trusted.
 */

/** Ceiling for the story manifest in one summary call: a device holds stories in the dozens. */
export const NOTIFICATION_MANIFEST_MAX = 500;

export const StorySyncManifestEntrySchema = z.object({
  storyId: z.string().min(1),
  localVersion: z.number().int().nonnegative(),
});

export const NotificationSummaryRequestSchema = z.object({
  since: z.iso.datetime({ offset: true }).nullable(),
  stories: z.array(StorySyncManifestEntrySchema).max(NOTIFICATION_MANIFEST_MAX).default([]),
}) satisfies z.ZodType<NotificationSummaryRequest>;

export const StoryPendingSummarySchema = z.object({
  storyId: z.string(),
  pending: z.number().int().positive(),
});

export const NotificationKindSummarySchema = z.object({
  count: z.number().int().nonnegative(),
  newestAt: z.iso.datetime({ offset: true }).nullable(),
});

export const NotificationSummarySchema = z.object({
  serverNow: z.iso.datetime({ offset: true }),
  stories: z.array(StoryPendingSummarySchema),
  newStories: z.array(z.string()),
  missingStories: z.array(z.string()),
  news: NotificationKindSummarySchema,
  timeline: NotificationKindSummarySchema,
  social: z.object({
    invitations: z.array(z.object({ id: z.string(), fromUserId: z.string() })),
    friendships: z.array(
      z.object({
        id: z.string(),
        fromUserId: z.string(),
        status: z.enum([FriendStatus.PENDING, FriendStatus.FRIEND, FriendStatus.BLACKLISTED]),
      }),
    ),
  }),
  messages: z.array(
    z.object({
      peerUserId: z.string().nullable(),
      lastMessageId: z.string(),
      at: z.iso.datetime({ offset: true }),
    }),
  ),
}) satisfies z.ZodType<NotificationSummary>;

const PushKeysSchema = z.object({
  p256dh: z.string().min(1),
  auth: z.string().min(1),
});

export const PushSubscriptionRegistrationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('web-vapid'), endpoint: z.url(), keys: PushKeysSchema }),
  z.object({ kind: z.literal('unifiedpush'), endpoint: z.url() }),
]) satisfies z.ZodType<PushSubscriptionRegistration>;

export const PushSubscriptionDeleteSchema = z.object({
  endpoint: z.url(),
});

export const WakePayloadSchema = z.object({
  v: z.literal(1),
  serverId: z.string().min(1),
}) satisfies z.ZodType<WakePayload>;

export const VapidPublicKeyResponseSchema = z.discriminatedUnion('enabled', [
  z.object({ enabled: z.literal(true), publicKey: z.string().min(1) }),
  z.object({ enabled: z.literal(false) }),
]) satisfies z.ZodType<VapidPublicKeyResponse>;

/** Whether a `/kerescheck` answer advertises the summary route (older servers omit it). */
export function hasNotificationSummary(capabilities: unknown): boolean {
  return (
    typeof capabilities === 'object' &&
    capabilities !== null &&
    (capabilities as { notificationSummary?: unknown }).notificationSummary === true
  );
}
