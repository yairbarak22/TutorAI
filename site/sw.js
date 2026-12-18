// Replaces the service worker of the old hosted app (same path, sw.js). Browsers that still have
// the app's offline copy fetch this file on their next visit: it deletes that copy, unregisters
// itself and reloads the open tabs, which then get the info and download page. It caches nothing.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) await caches.delete(key);
      await self.clients.claim();
      await self.registration.unregister();
      const tabs = await self.clients.matchAll({ type: "window" });
      await Promise.all(tabs.map((tab) => tab.navigate(tab.url.split("#")[0]).catch(() => {})));
    })(),
  );
});
