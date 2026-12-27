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
export type NotificationCategory = 'stories' | 'news' | 'timeline' | 'social';

export interface OutgoingNotification {
  title: string;
  body: string;
  /** Where opening it takes the person; the digest only focuses the app for now. */
  target?: { kind: 'focus' };
}

export interface NotificationAdapter {
  /** Delivers one notification. Resolves false when the platform cannot (no permission, stub). */
  notify: (notification: OutgoingNotification) => Promise<boolean> | boolean;
  /** Asks the platform for delivery permission. Web needs the settings toggle's gesture for this. */
  requestPermission: () => Promise<boolean>;
  /** Whether the person is currently not looking at the app (hidden tab, blurred window, backgrounded). */
  isOccluded: () => boolean;
  /**
   * Registers this device for server-originated wake-ups, returning the
   * endpoint/plumbing the server would send to. Defined now so the mobile
   * phase (UnifiedPush/Web Push) slots in without touching callers; every
   * adapter except that future one returns `null`.
   */
  registerPushEndpoint?: (serverId: string) => Promise<string | null>;
}
