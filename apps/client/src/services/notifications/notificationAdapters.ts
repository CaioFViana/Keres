import { getPlatformOS, isWebPlatform } from '@/src/utils/platform/clientFlavor';
import { NoopBackgroundDelivery, type BackgroundDeliveryPort } from './backgroundDeliveryPort';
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
/**
 * The background scheduler this build can arm: only native has one (WorkManager via
 * `expo-background-task`, wired in the Android phase); everywhere else the no-op keeps the
 * lifecycle coordinator inert and the sockets in charge, exactly as today.
 */
export function getBackgroundDeliveryPort(): BackgroundDeliveryPort {
  if (getPlatformOS() === 'android') {
    // Lazy: the Expo task modules are native-only, and defining the task must wait for the
    // first foreground composition that asks for background delivery.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('./expoBackgroundDelivery') as typeof import('./expoBackgroundDelivery');
    const { ExpoBackgroundDelivery } = mod;
    return new ExpoBackgroundDelivery();
  }
  return new NoopBackgroundDelivery();
}

export function getNotificationAdapter(): NotificationAdapter {
  const bridge = electronNotifyBridge();
  if (bridge) return new DesktopNotificationAdapter(bridge);
  return isWebPlatform() ? new WebNotificationAdapter() : new MobileNotificationAdapter();
}
