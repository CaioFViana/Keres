import type { FriendStatus } from '../../metadata/FriendStatus';

/**
 * The wire shapes of the per-server notification summary (see
 * `docs/structure/notifications.md`, ADR-05): one authenticated call answers
 * "what changed since my server-issued watermark" for every category, with
 * references and counts only — never message bodies or rendered text. The
 * client composes every word locally under its own settings.
 */

/** One story the device holds, with the pull cursor it has applied up to. */
export interface StorySyncManifestEntry {
  storyId: string;
  /** The device's local pull cursor (`lastServerSyncedLog`) for this story. */
  localVersion: number;
}

/** What a device asks: its server-issued watermark plus its story manifest. */
export interface NotificationSummaryRequest {
  /** Server-issued ISO instant from a previous answer; `null` baselines (first look). */
  since: string | null;
  stories: StorySyncManifestEntry[];
}

/** One story's unapplied remote operations, as the server computed them. */
export interface StoryPendingSummary {
  storyId: string;
  /** `serverVersion − localVersion`, clamped at 0; only positive values are returned. */
  pending: number;
}

/** A count since the watermark, with the newest item's instant (the next watermark candidate). */
export interface NotificationKindSummary {
  count: number;
  newestAt: string | null;
}

/** An open invitation arrived since the watermark: who sent it, never any story content. */
export interface NotificationInvitationSummary {
  id: string;
  fromUserId: string;
}

/** A friendship changed since the watermark: who acted, and the resulting status. */
export interface NotificationFriendshipSummary {
  id: string;
  fromUserId: string;
  status: FriendStatus;
}

/**
 * One conversation with something new since the watermark. References only:
 * the peer (`null` for the administrators) and the last message's id, which
 * is the client's dedup key. The body is fetched only when the person opens
 * the conversation.
 */
export interface NotificationMessageSummary {
  peerUserId: string | null;
  lastMessageId: string;
  at: string;
}

export interface NotificationSummary {
  /** The server's own clock at answer time — the watermark the client stores next. */
  serverNow: string;
  stories: StoryPendingSummary[];
  /** Accessible story ids absent from the manifest: a new story to download. */
  newStories: string[];
  /** Manifest ids the server no longer lists for this user (access lost). */
  missingStories: string[];
  news: NotificationKindSummary;
  timeline: NotificationKindSummary;
  social: {
    invitations: NotificationInvitationSummary[];
    friendships: NotificationFriendshipSummary[];
  };
  messages: NotificationMessageSummary[];
}

/**
 * What a device registers so a server can wake it when it has no live socket.
 * A Web Push subscription carries its encryption keys; a UnifiedPush
 * registration is only the distributor endpoint. The wake payload itself is
 * content-free either way (see `WakePayload`).
 */
export type PushSubscriptionRegistration =
  | {
      kind: 'web-vapid';
      endpoint: string;
      keys: { p256dh: string; auth: string };
    }
  | { kind: 'unifiedpush'; endpoint: string };

/** The only thing a push ever carries: wake up and look. Decoded by the client after gap sync. */
export interface WakePayload {
  v: 1;
  serverId: string;
}

/** What the server advertises about push while answering `GET /push/public-key`. */
export type VapidPublicKeyResponse = { enabled: true; publicKey: string } | { enabled: false };
