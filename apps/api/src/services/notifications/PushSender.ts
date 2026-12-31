import type { WakePayload } from '@keres/shared';
import { logger } from '@/utils/logger';
import type { StoredPushSubscription } from './PushSubscriptionService';
import { encryptWebPushPayload, vapidAuthorization } from './WebPushEncryption';

/**
 * How a wake reaches one registered device. The port exists so the wake gate (coalescing, live
 * sockets) never learns transport details, and so the encryption can be swapped if the platform
 * spike ever disagrees with a real push service. Sends never throw: outcomes are values.
 */
export type PushSendOutcome = 'sent' | 'gone' | 'failed';

export interface PushSenderPort {
  send(subscription: StoredPushSubscription, wake: WakePayload): Promise<PushSendOutcome>;
}

type FetchLike = (url: string, init: RequestInit) => Promise<{ status: number }>;

interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** Standard Web Push: VAPID-signed, payload-encrypted POST to the subscription endpoint. */
export class WebPushSender implements PushSenderPort {
  constructor(
    private readonly vapid: VapidConfig,
    private readonly fetchFn: FetchLike = (url, init) => fetch(url, init),
    private readonly nowSeconds: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  async send(subscription: StoredPushSubscription, wake: WakePayload): Promise<PushSendOutcome> {
    if (!subscription.p256dh || !subscription.auth) return 'failed';
    try {
      const body = encryptWebPushPayload({
        uaPublicKey: subscription.p256dh,
        authSecret: subscription.auth,
        plaintext: Buffer.from(JSON.stringify(wake), 'utf8'),
      });
      const response = await this.fetchFn(subscription.endpoint, {
        method: 'POST',
        headers: {
          Authorization: vapidAuthorization({
            endpoint: subscription.endpoint,
            publicKey: this.vapid.publicKey,
            privateKey: this.vapid.privateKey,
            subject: this.vapid.subject,
            nowSeconds: this.nowSeconds(),
          }),
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/json',
          TTL: '3600',
        },
        body: new Uint8Array(body),
      });
      if (response.status === 410 || response.status === 404) return 'gone';
      if (response.status >= 200 && response.status < 300) return 'sent';
      logger.info('Web Push answered non-2xx; wake left for the next attempt.', {
        status: response.status,
      });
      return 'failed';
    } catch (error) {
      logger.info('Web Push send failed; wake left for the next attempt.', {
        message: error instanceof Error ? error.message : String(error),
      });
      return 'failed';
    }
  }
}

/**
 * UnifiedPush wake: the distributor endpoint receives the same content-free wake JSON and wakes
 * the app, which then gap-syncs over HTTP. Distributors vary in verbosity; the payload is the
 * contract, and failures are outcomes, never exceptions into the emit path.
 */
export class UnifiedPushSender implements PushSenderPort {
  constructor(private readonly fetchFn: FetchLike = (url, init) => fetch(url, init)) {}

  async send(subscription: StoredPushSubscription, wake: WakePayload): Promise<PushSendOutcome> {
    try {
      const response = await this.fetchFn(subscription.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(wake),
      });
      if (response.status === 410 || response.status === 404) return 'gone';
      if (response.status >= 200 && response.status < 300) return 'sent';
      logger.info('UnifiedPush distributor answered non-2xx; wake left for the next attempt.', {
        status: response.status,
      });
      return 'failed';
    } catch (error) {
      logger.info('UnifiedPush send failed; wake left for the next attempt.', {
        message: error instanceof Error ? error.message : String(error),
      });
      return 'failed';
    }
  }
}
