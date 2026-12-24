import { isWebPlatform } from '@/src/utils/platform/clientFlavor';
import { MobileNotificationAdapter } from './mobileNotificationAdapter';
import type { NotificationAdapter } from './notificationPort';
import { WebNotificationAdapter } from './webNotificationAdapter';

/**
 * The one adapter this build delivers through. Desktop is detected in its own
 * adapter module by the preload bridge it exposes; until that bridge exists
 * the desktop shell is a web build and takes the web adapter.
 */
export function getNotificationAdapter(): NotificationAdapter {
  return isWebPlatform() ? new WebNotificationAdapter() : new MobileNotificationAdapter();
}
