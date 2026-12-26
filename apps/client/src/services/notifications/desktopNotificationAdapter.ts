import type { NotificationAdapter, OutgoingNotification } from './notificationPort';

/** The bridge `apps/desktop`'s preload exposes: the main process shows the OS notification. */
export interface ElectronNotifyBridge {
  show: (title: string, body: string) => Promise<boolean>;
}

declare global {
  interface Window {
    keresNotify?: ElectronNotifyBridge;
  }
}

/** The desktop bridge when this build runs inside the Electron shell, else `undefined`. */
export function electronNotifyBridge(): ElectronNotifyBridge | undefined {
  return typeof window === 'undefined' ? undefined : window.keresNotify;
}

/**
 * Desktop delivery through the Electron main process (Windows toast, macOS
 * Notification Center, Linux libnotify). There is no permission prompt to
 * ask — the OS settings govern it — so `requestPermission` is a plain yes.
 * Occlusion is the window minimized/hidden or simply not focused, tracked
 * the same way the web adapter tracks its tab.
 */
export class DesktopNotificationAdapter implements NotificationAdapter {
  private windowFocused = typeof document === 'undefined' ? true : document.hasFocus();

  constructor(private readonly bridge: ElectronNotifyBridge) {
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
    return true;
  }

  isOccluded(): boolean {
    if (typeof document === 'undefined') return false;
    return document.hidden || !this.windowFocused;
  }

  async notify({ title, body }: OutgoingNotification): Promise<boolean> {
    return this.bridge.show(title, body);
  }
}
