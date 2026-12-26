import { isWebPlatform } from '@/src/utils/platform/clientFlavor';
import { DesktopNotificationAdapter, electronNotifyBridge } from './desktopNotificationAdapter';
import { MobileNotificationAdapter } from './mobileNotificationAdapter';
import type { NotificationAdapter } from './notificationPort';
import { WebNotificationAdapter } from './webNotificationAdapter';

/**
 * The one adapter this build delivers through, by what the runtime actually
 * is: the Electron preload bridge means desktop (even though the payload is
 * a web build), a web platform means the browser adapter, anything else is
 * native — the mobile stub until the push phase.
 */
export function getNotificationAdapter(): NotificationAdapter {
  const bridge = electronNotifyBridge();
  if (bridge) return new DesktopNotificationAdapter(bridge);
  return isWebPlatform() ? new WebNotificationAdapter() : new MobileNotificationAdapter();
}
