import { NoopBackgroundDelivery, type BackgroundDeliveryPort } from './backgroundDeliveryPort';

/**
 * The background scheduler this build can arm. Default (web/desktop/iOS): no scheduler exists, so
 * the no-op keeps the lifecycle coordinator inert and the sockets in charge. Android has its own
 * variant beside this file (`backgroundDeliveryFactory.android.ts`), the platform-variant pattern
 * Metro resolves before this default.
 */
export function getBackgroundDeliveryPort(): BackgroundDeliveryPort {
  return new NoopBackgroundDelivery();
}
