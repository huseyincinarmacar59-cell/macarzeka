/* Macar Gübre service worker — önce internetten en yeni sürümü alır, internet yoksa kayıtlı kopyayla açılır */
const SURUM = "macar-gubre-3";
const DOSYALAR = ["./", "index.html", "manifest.webmanifest", "macar-depo.js", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png"];
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(SURUM).then((c) => c.addAll(DOSYALAR))); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== SURUM).map((x) => caches.delete(x)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req).then((r) => { const k = r.clone(); caches.open(SURUM).then((c) => c.put(req, k)); return r; })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((x) => x || caches.match("index.html")))
  );
});
