const CACHE_NAME = "rental-connect-shell-v3";
const APP_SHELL = ["/", "/manifest.webmanifest", "/app-icon.svg", "/launcher-icon-192.png", "/launcher-icon-512.png"];
self.addEventListener("install", event => { event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL))); self.skipWaiting(); });
self.addEventListener("activate", event => { event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))); self.clients.claim(); });
self.addEventListener("fetch", event => { if (event.request.method !== "GET" || new URL(event.request.url).origin !== self.location.origin) return; if (event.request.mode === "navigate") event.respondWith(fetch(event.request).catch(() => caches.match("/"))); });
