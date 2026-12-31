import type { PushSubscriptionRegistration } from '@keres/shared';
import { isHostedByApi } from '@/src/utils/platform/clientFlavor';
import { logger } from '@/src/utils/logging/logger';
import type { NotificationAdapter, OutgoingNotification } from './notificationPort';

const BUNDLE_DIRECTORY = '/_expo/static/js/web/';

/**
 * Where the wake worker lives: next to the app's bundle, so its scope is the hosted client's base
 * path — the same derivation `crossOriginIsolation.workerUrlOf` uses for the COI worker. The
 * fallback is the hosted prefix itself, the only place this registration ever runs.
 */
function pushWorkerUrl(): string {
  const bundle = Array.from(globalThis.document?.scripts ?? []).find((script) =>
    script.src.includes(BUNDLE_DIRECTORY),
  );
  if (bundle) {
    return `${bundle.src.slice(0, bundle.src.indexOf(BUNDLE_DIRECTORY) + 1)}push-sw.js`;
  }
  return new URL('/client/push-sw.js', globalThis.location.href).href;
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const base64Standard = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = globalThis.atob(base64Standard);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

/**
 * The browser's `Notification` API: works while the tab lives (focused or
 * not) and needs a permission the settings toggle asks for in a user gesture.
 * Occlusion is the tab being hidden **or** its window blurred — a visible
 * tab behind another window is not being read either.
 *
 * Push registration (the tab-closed half) exists only in the hosted build
 * (`isHostedByApi`): a browser holds one subscription per service-worker
 * registration, bound to one VAPID key, and the hosted client talks to exactly
 * the server that served it. Multi-server and serverless builds keep the
 * in-page behaviour and register nothing.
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

  async registerPushEndpoint(_serverId = ''): Promise<PushSubscriptionRegistration | null> {
    if (!isHostedByApi()) return null;
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return null;
    try {
      const keyResponse = await fetch('/api/notifications/push/public-key', {
        credentials: 'same-origin',
      });
      const keyData = (await keyResponse.json()) as { enabled?: boolean; publicKey?: string };
      if (!keyResponse.ok || !keyData.enabled || !keyData.publicKey) return null;

      const registration = await navigator.serviceWorker.register(pushWorkerUrl());
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
      });
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return null;

      const record: PushSubscriptionRegistration = {
        kind: 'web-vapid',
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      };
      const stored = await fetch('/api/notifications/push/subscriptions', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(record),
      });
      return stored.ok ? record : null;
    } catch (error) {
      logger.debug('Web Push registration failed.', error);
      return null;
    }
  }

  async unregisterPushEndpoint(endpoint: string): Promise<boolean> {
    if (!isHostedByApi()) return false;
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.getRegistration(pushWorkerUrl());
        const subscription = await registration?.pushManager.getSubscription();
        if (subscription?.endpoint === endpoint) await subscription.unsubscribe();
      }
      const response = await fetch('/api/notifications/push/subscriptions', {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint }),
      });
      return response.ok;
    } catch (error) {
      logger.debug('Web Push unregistration failed.', error);
      return false;
    }
  }
}
