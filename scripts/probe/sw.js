// The probe's own service worker (docs/NOTIFICATIONS.md §5.2, unit 5.1). Not
// the app's — src/sw.js is a build template and has a job of its own.
//
// `userVisibleOnly: true` is mandatory for a subscription, so a push that
// showed nothing would get the subscription revoked. It shows something, and
// then tells the page what it read: the page is what reports whether the
// payload survived the trip.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let text = null;
  try {
    text = event.data?.text() ?? null;
  } catch {
    text = null;
  }
  event.waitUntil(
    (async () => {
      await self.registration.showNotification('Web Push probe', { body: text ?? '(no payload)', tag: 'probe' });
      for (const client of await self.clients.matchAll({ includeUncontrolled: true, type: 'window' })) {
        client.postMessage({ probe: true, text });
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => event.notification.close());
