/**
 * What a notification may say, without saying how it reaches the person.
 *
 * The center (see `notificationCenter.ts`) decides *whether* and *what* to
 * notify; an adapter only delivers it through the channel its platform
 * offers: the browser's `Notification` API on web, the Electron main process
 * on desktop, and a stub on native until the mobile push phase fills the
 * registration half of this port. Screens and services depend on this
 * interface, never on an adapter — the same split the media store uses for
 * its Electron/OPFS backends.
 */
import type { PushSubscriptionRegistration } from '@keres/shared';

/** Re-exported so presenters and callers name one registration shape, defined with the wire. */
export type { PushSubscriptionRegistration };

export type NotificationCategory = 'stories' | 'news' | 'timeline' | 'social';

export interface OutgoingNotification {
  title: string;
  body: string;
  /** Where opening it takes the person; the digest only focuses the app for now. */
  target?: { kind: 'focus' };
  /**
   * Stable identity for replacement: a second notification with the same tag replaces the first
   * instead of stacking (browser `Notification.tag`, Android per-category tag). Absent: each
   * notification stands alone, as the in-page digest does today.
   */
  tag?: string;
  /** Android channel ids are per category, so the OS itself can mute one feature at a time. */
  channelId?: NotificationCategory | 'messages';
}

export interface NotificationAdapter {
  /** Delivers one notification. Resolves false when the platform cannot (no permission, stub). */
  notify: (notification: OutgoingNotification) => Promise<boolean> | boolean;
  /** Asks the platform for delivery permission. Web needs the settings toggle's gesture for this. */
  requestPermission: () => Promise<boolean>;
  /** Whether the person is currently not looking at the app (hidden tab, blurred window, backgrounded). */
  isOccluded: () => boolean;
  /**
   * Registers this device for server-originated wake-ups, returning the registration the server
   * stores (a Web Push subscription with its keys, or a UnifiedPush endpoint). `null` when this
   * platform cannot be woken. Unregistration rides the same server route with the endpoint.
   */
  registerPushEndpoint?: (serverId: string) => Promise<PushSubscriptionRegistration | null>;
  /** Stops server wakes for one previously registered endpoint (logout, category toggle-off). */
  unregisterPushEndpoint?: (endpoint: string) => Promise<boolean>;
}
