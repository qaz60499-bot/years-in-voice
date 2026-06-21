const CACHE_NAME = "years-in-voice-v2-2-bugfix-1";
const CORE = [
  "./",
  "./index.html",
  "./assets/css/app.css",
  "./assets/data/questions.js",
  "./assets/js/app.js",
  "./assets/js/audio.js",
  "./assets/js/export.js",
  "./assets/js/photos.js",
  "./assets/js/storage.js",
  "./assets/js/stories.js",
  "./manifest.webmanifest"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
      const copy = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
      return response;
    }).catch(() => caches.match("./index.html")))
  );
});
