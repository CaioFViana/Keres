import type { BackgroundDeliveryPort } from './backgroundDeliveryPort';
import { ExpoBackgroundDelivery } from './expoBackgroundDelivery';

/**
 * Android variant (Metro resolves this ahead of `backgroundDeliveryFactory.ts`): WorkManager
 * periodic wakes via `expo-background-task`. The Expo task modules are native-only, which is why
 * the selection lives in a platform variant instead of a runtime branch.
 */
export function getBackgroundDeliveryPort(): BackgroundDeliveryPort {
  return new ExpoBackgroundDelivery();
}
