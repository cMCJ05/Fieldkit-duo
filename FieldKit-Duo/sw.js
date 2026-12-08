// Offline cache for Field Kit.
// Checks the network first, so a new version shows up the first time the app is
// opened after an upload. With no signal (or a slow one) it uses the saved copy.
// Bump VERSION if you add or rename files.
var VERSION = 'fieldkit-duo-v12';
var FILES = ['./', 'index.html', 'core.js', 'app.js', 'manifest.webmanifest',
  'fonts/Archivo.woff', 'fonts/DMMono-Regular.woff', 'fonts/DMMono-Medium.woff', 'fonts/PlexCond-SemiBold.woff',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(caches.open(VERSION).then(function (c) {
    return c.match(e.request, { ignoreSearch: true }).then(function (hit) {
      var net = fetch(e.request, { cache: 'no-cache' }).then(function (res) {
        if (res && res.ok) { c.put(e.request, res.clone()); return res; }
        return hit || res;
      });
      if (!hit) return net;
      // A weak signal on set shouldn't hold the app up: after 2.5 s use the saved copy.
      var slow = new Promise(function (r) { setTimeout(function () { r(hit); }, 2500); });
      return Promise.race([net.catch(function () { return hit; }), slow]);
    });
  }));
});
