/**
 * Service worker: shows notifications, nothing else - no caching, no
 * offline support, no fetch handler. Two sources:
 * - the open page, via `registration.showNotification()` (phones refuse
 *   the plain `new Notification(...)` constructor);
 * - Web Push from the Worker in /server, which also works while the app
 *   is closed.
 */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  const alert = event.data ? event.data.json() : {};
  event.waitUntil(
    (async () => {
      // Every push must show something, or iOS withdraws the permission.
      await self.registration.showNotification(alert.title || "FlightWatch", {
        body: alert.body || "",
        icon: "icons/icon-192.png",
        tag: alert.icao24 || "flightwatch",
        data: { icao24: alert.icao24 || null },
      });
      if (alert.test) return;
      // The page owns the alert log; leave it there to be picked up.
      const cache = await caches.open("flightwatch-alerts");
      await cache.put(`./alert/${alert.time}-${alert.icao24}`, new Response(JSON.stringify(alert)));
      for (const client of await self.clients.matchAll({ type: "window" })) client.postMessage({ type: "alert-received" });
    })(),
  );
});

// Tapping an alert brings the app back with that plane selected.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const icao24 = event.notification.data && event.notification.data.icao24;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window" });
      if (windows.length > 0) {
        await windows[0].focus();
        if (icao24) windows[0].postMessage({ type: "open-plane", icao24 });
        return;
      }
      await self.clients.openWindow(icao24 ? `./?plane=${encodeURIComponent(icao24)}` : "./");
    })(),
  );
});
