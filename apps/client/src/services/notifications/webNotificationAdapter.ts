import type { NotificationAdapter, OutgoingNotification } from './notificationPort';

/**
 * The browser's `Notification` API: works while the tab lives (focused or
 * not) and needs a permission the settings toggle asks for in a user gesture.
 * Occlusion is the tab being hidden **or** its window blurred — a visible
 * tab behind another window is not being read either. Delivery is while-open
 * only: the client asks, the server never wakes a closed tab.
 */
export class WebNotificationAdapter implements NotificationAdapter {
  private windowFocused = typeof document === 'undefined' ? true : document.hasFocus();

  constructor() {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    window.addEventListener('focus', this.onFocus);
    window.addEventListener('blur', this.onBlur);
  }

  private onFocus = () => {
    this.windowFocused = true;
  };

  private onBlur = () => {
    this.windowFocused = false;
  };

  async requestPermission(): Promise<boolean> {
    if (typeof Notification === 'undefined') return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission !== 'default') return false;
    return (await Notification.requestPermission()) === 'granted';
  }

  isOccluded(): boolean {
    if (typeof document === 'undefined') return false;
    return document.hidden || !this.windowFocused;
  }

  notify({ title, body, tag }: OutgoingNotification): boolean {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return false;
    }
    new Notification(title, tag ? { body, tag } : { body });
    return true;
  }
}
