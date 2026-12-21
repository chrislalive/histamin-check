/*
 * Service Worker: Histamin-Check
 * Autor: KaiX.
 *
 * Aufgabe: ausschliesslich App-Shell-Caching für den Offline-Betrieb.
 * Gecacht werden NUR die eigenen, lokalen Dateien. Kein Zugriff auf
 * externe Ressourcen, kein Tracking, kein Push, kein Hintergrund-Sync.
 * Eigene Daten und Fotos (IndexedDB) liegen NICHT im Cache und verlassen
 * das Gerät nicht. Lebensmittelliste und Rezeptindex sind in index.html
 * eingebettet. Private Rezepte (seit v1.3.0, aus einer Datei importiert)
 * liegen nur in IndexedDB, nie in diesem Cache und nie auf dem Server.
 * Links zu Rezeptquellen (fremde Seiten) öffnet der Browser
 * selbst, dieser Service Worker fasst fremde Adressen nie an.
 *
 * Fotoerkennung (Testfunktion): Modell und Laufzeit unter ./modell/ liegen
 * in einem EIGENEN Cache («histamin-check-modell-…»). Den füllt die App nur,
 * wenn Chris die Funktion in «Info» einschaltet. Er wird bei App-Updates
 * NICHT gelöscht (sonst jedes Mal rund 80 MB neu laden), nur durch «Entfernen»
 * in der App oder bei einer neuen Modellversion.
 *
 * CACHE_VERSION setzt build.py automatisch aus einem Inhalts-Hash. Jede
 * geänderte Datei (Code oder Liste) ergibt eine neue Version: der alte
 * Cache wird verworfen, die neue Hülle geladen. Nicht von Hand ändern.
 */
'use strict';

var CACHE_VERSION = 'histamin-check-75e6605aa45b';

// Nur eigene, relative Pfade. Keine absolute URL, keine externe Domain.
var APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './erkennung.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(function (cache) {
      // cache: 'reload' umgeht den HTTP-Cache, damit wirklich die neue Version landet.
      return cache.addAll(APP_SHELL.map(function (u) { return new Request(u, { cache: 'reload' }); }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        // Modell-Cache bleibt stehen, nur alte App-Hüllen werden entfernt.
        if (k !== CACHE_VERSION && k.indexOf('histamin-check-modell-') !== 0) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  // Fremde Herkunft wird weder abgefangen noch weitergeleitet.
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // Seitenaufruf (auch mit ?-Parametern): immer die gecachte App-Shell.
    event.respondWith(
      caches.match('./index.html').then(function (c) { return c || fetch(req); })
    );
    return;
  }
  event.respondWith(
    caches.match(req).then(function (cached) {
      return cached || fetch(req).catch(function () {
        return new Response('', { status: 503, statusText: 'Offline' });
      });
    })
  );
});
