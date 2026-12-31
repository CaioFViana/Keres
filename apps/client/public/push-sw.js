/*
 * Wake worker for the hosted web client (served by the API under /client, ADR-03): the server
 * sends a content-free, encrypted wake ({ v: 1, serverId }) when a user with no live socket has
 * activity; this worker shows ONE generic, tagged alert — it never composes category text,
 * because the client decides categories, favourites and toggles after gap-syncing on open.
 * Registered only by the hosted build (see webNotificationAdapter.ts); the serverless build's
 * COI worker (coi-sw.js) never coexists with it in the same origin scope.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

function wakeText() {
  const pt = typeof self.navigator !== 'undefined' && self.navigator.language.startsWith('pt');
  return pt
    ? 'Há novidades no Keres. Toque para abrir.'
    : 'There are updates in Keres. Tap to open.';
}

self.addEventListener('push', (event) => {
  // The payload is deliberately generic; even if parsing fails, the wake itself is the message.
  event.waitUntil(
    self.registration.showNotification('Keres', {
      body: wakeText(),
      tag: 'keres-wake',
      data: { url: self.registration.scope },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target =
    (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(target) && 'focus' in client) {
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});

// The browser rotated the subscription: re-subscribe with the same key and re-register, or
// wakes stop reaching this device until the page next registers.
self.addEventListener('pushsubscriptionchange', (event) => {
  const applicationServerKey =
    event.oldSubscription && event.oldSubscription.options
      ? event.oldSubscription.options.applicationServerKey
      : null;
  if (!applicationServerKey) return;
  event.waitUntil(
    self.registration.pushManager
      .subscribe({ userVisibleOnly: true, applicationServerKey })
      .then((subscription) => {
        const json = subscription.toJSON();
        return fetch(new URL('/api/notifications/push/subscriptions', self.location.origin), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: 'web-vapid',
            endpoint: subscription.endpoint,
            keys: json.keys,
          }),
        });
      })
      .catch(() => {}),
  );
});
