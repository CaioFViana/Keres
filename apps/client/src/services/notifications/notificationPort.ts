/**
 * What a notification may say, without saying how it reaches the person.
 *
 * The center (see `notificationCenter.ts`) decides *whether* and *what* to
 * notify; an adapter only delivers it through the channel its platform
 * offers: the browser's `Notification` API on web, the Electron main process
 * on desktop, and `expo-notifications` on native. Screens and services depend
 * on this interface, never on an adapter — the same split the media store
 * uses for its Electron/OPFS backends. Delivery is always client-initiated
 * (digest while alive, periodic summary check while suspended): the server
 * never wakes a device, so there is no registration half to this port.
 */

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
}
