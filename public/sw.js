// Minimal service worker: NEXORA needs the internet, so the only job here is to show a friendly page when the connection is down.
// It never stores pages, API answers or anything from your account.
const OFFLINE = "/offline.html";
const CACHE = "nexora-offline-v1";
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.add(OFFLINE)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});
