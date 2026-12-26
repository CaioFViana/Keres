import { AppState } from 'react-native';
import type { NotificationAdapter } from './notificationPort';

/**
 * The mobile placeholder of the notification port. Delivery is a no-op for
 * now: on native the in-app toasts and drawer dots remain the only signal,
 * exactly as before this port existed. The mobile phase fills this adapter
 * (UnifiedPush/Web Push registration and wake-up delivery) behind the same
 * interface; callers must not need to change when it does.
 */
export class MobileNotificationAdapter implements NotificationAdapter {
  async requestPermission(): Promise<boolean> {
    return false;
  }

  isOccluded(): boolean {
    return AppState.currentState !== 'active';
  }

  notify(): boolean {
    return false;
  }

  async registerPushEndpoint(): Promise<null> {
    return null;
  }
}
