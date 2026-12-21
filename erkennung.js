/*
 * Histamin-Check: Fotoerkennung auf dem Gerät (Testfunktion)
 * Autor: KaiX.
 *
 * Was hier passiert:
 *   - Das Bild wird NUR im Browser ausgewertet. Es wird nirgends hingeschickt.
 *   - Modell: CLIP ViT-B/32 (OpenAI, MIT-Lizenz), Bildteil als ONNX, 8-Bit.
 *     Laufzeit: ONNX Runtime Web (Microsoft, MIT-Lizenz), WebAssembly.
 *   - Alle Dateien liegen unter ./modell/ auf der eigenen Domain. Sie werden
 *     nur geladen, wenn Chris die Testfunktion in «Info» einschaltet, und
 *     danach in einem eigenen Cache für den Offline-Betrieb gehalten.
 *   - Das Modell liefert keine Einstufung. Es schlägt nur vor, welcher
 *     Listeneintrag auf dem Foto zu sehen sein könnte (Zuordnung:
 *     erkennung/labels.tsv -> modell/texte.json). Die Ampel kommt immer aus
 *     der Liste von NoraX, nach Bestätigung durch Chris.
 *
 * Schnittstelle: window.HCErkennung
 *   .status()                  -> Promise<{installiert, bytes, veraltet}>
 *   .installieren(onProzent)   -> Promise (lädt Dateien in den Modell-Cache)
 *   .entfernen()               -> Promise (löscht den Modell-Cache)
 *   .erkennen(bildElement, n)  -> Promise<[{label, ids:[...], wert}]>  (n beste Beschreibungen)
 *   .erkennenMehrfach(bild, onTeil) -> Promise<[{label, ids, wert}]>  (seit v1.3.0)
 *        Gesamtbild plus vier überlappende Ausschnitte (Ecken, je 60 %), damit
 *        bei mehreren Lebensmitteln auf einem Foto nicht nur das auffälligste
 *        vorgeschlagen wird. onTeil(zwischenstand) nach jedem Durchgang. Am
 *        Modell ändert das nichts, es rechnet nur fünfmal.
 */
(function () {
'use strict';

// build.py setzt die Version aus dem Hash der Modelldateien. Neues Modell
// oder neue Textvektoren ergeben einen neuen Cache-Namen: die App meldet
// dann «Aktualisierung nötig» und lädt nach Tippen neu. Nicht von Hand ändern.
var MODELL_CACHE = 'histamin-check-modell-00c24ff76b66';
var BASIS = './modell/';
var DATEIEN = [
  { url: BASIS + 'ort/ort.wasm.min.js' },
  { url: BASIS + 'ort/ort-wasm-simd-threaded.mjs' },
  { url: BASIS + 'ort/ort-wasm-simd-threaded.wasm' },
  { url: BASIS + 'texte.json' },
  { url: BASIS + 'clip-vision.onnx' }
];
var MITTEL = [0.48145466, 0.4578275, 0.40821073];
var STREUUNG = [0.26862954, 0.26130258, 0.27577711];
var GROESSE = 224;

var sitzung = null, texte = null, ladeVersprechen = null;

function absolute(u) { return new URL(u, location.href).href; }

function status() {
  if (!('caches' in window)) return Promise.resolve({ installiert: false, bytes: 0, veraltet: false });
  var veraltet = false;
  return caches.keys().then(function (keys) {
    veraltet = keys.some(function (k) { return k.indexOf('histamin-check-modell-') === 0 && k !== MODELL_CACHE; });
    return caches.open(MODELL_CACHE);
  }).then(function (c) {
    return Promise.all(DATEIEN.map(function (d) { return c.match(absolute(d.url)); }));
  }).then(function (antworten) {
    var alle = antworten.every(Boolean);
    var bytes = 0;
    antworten.forEach(function (a) { if (a) bytes += Number(a.headers.get('x-hc-bytes') || 0); });
    return { installiert: alle, bytes: bytes, veraltet: veraltet && !alle };
  });
}

/* Lädt eine Datei von der eigenen Domain mit Fortschrittsanzeige. */
function ladeMitFortschritt(url, onBytes) {
  return fetch(url, { cache: 'reload' }).then(function (r) {
    if (!r.ok) throw new Error('Datei nicht erreichbar (' + r.status + '): ' + url);
    if (!r.body || !r.body.getReader) return r.arrayBuffer().then(function (b) { onBytes(b.byteLength); return b; });
    var leser = r.body.getReader(), teile = [], n = 0;
    function weiter() {
      return leser.read().then(function (x) {
        if (x.done) {
          var aus = new Uint8Array(n), p = 0;
          teile.forEach(function (t) { aus.set(t, p); p += t.length; });
          return aus.buffer;
        }
        teile.push(x.value); n += x.value.length; onBytes(x.value.length);
        return weiter();
      });
    }
    return weiter();
  });
}

function typVon(url) {
  if (/\.m?js$/.test(url)) return 'text/javascript';
  if (/\.wasm$/.test(url)) return 'application/wasm';
  if (/\.json$/.test(url)) return 'application/json';
  return 'application/octet-stream';
}

function installieren(onProzent) {
  var gesamt = 0, geladen = 0;
  // Ungefähre Gesamtgrösse für die Anzeige (genaue Werte in BETRIEB-UND-INSTALLATION.md).
  var SCHAETZUNG = 79e6;
  return caches.delete(MODELL_CACHE).then(function () {
    return caches.keys();
  }).then(function (keys) {
    // ältere Modell-Caches entfernen
    return Promise.all(keys.filter(function (k) { return k.indexOf('histamin-check-modell-') === 0 && k !== MODELL_CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () {
    return caches.open(MODELL_CACHE);
  }).then(function (cache) {
    return DATEIEN.reduce(function (p, d) {
      return p.then(function () {
        return ladeMitFortschritt(d.url, function (b) {
          geladen += b; if (onProzent) onProzent(Math.min(99, Math.round(geladen / SCHAETZUNG * 100)));
        }).then(function (buf) {
          gesamt += buf.byteLength;
          return cache.put(absolute(d.url), new Response(buf, { headers: {
            'Content-Type': typVon(d.url), 'x-hc-bytes': String(buf.byteLength) } }));
        });
      });
    }, Promise.resolve());
  }).then(function () { if (onProzent) onProzent(100); return gesamt; });
}

function entfernen() {
  sitzung = null; texte = null; ladeVersprechen = null;
  return caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('histamin-check-modell-') === 0; })
      .map(function (k) { return caches.delete(k); }));
  });
}

function ausCache(url) {
  return caches.open(MODELL_CACHE).then(function (c) { return c.match(absolute(url)); }).then(function (r) {
    if (!r) throw new Error('Erkennungsmodell ist nicht installiert (Info -> Fotoerkennung).');
    return r;
  });
}

function skriptLaden(url) {
  return new Promise(function (ok, fehler) {
    if (window.ort) return ok();
    var s = document.createElement('script');
    s.src = url; s.onload = function () { ok(); };
    s.onerror = function () { fehler(new Error('Laufzeit konnte nicht geladen werden.')); };
    document.head.appendChild(s);
  });
}

function texteEntpacken(j) {
  var roh = atob(j.vektorenInt8), q = new Int8Array(roh.length);
  for (var i = 0; i < roh.length; i++) q[i] = (roh.charCodeAt(i) << 24) >> 24;
  var n = j.eintraege.length, dim = j.dim, v = new Float32Array(n * dim);
  for (var k = 0; k < n; k++) for (var d = 0; d < dim; d++) v[k * dim + d] = q[k * dim + d] * j.skala[k];
  return { eintraege: j.eintraege, dim: dim, v: v, logit: j.logitSkala || 100 };
}

function laden() {
  if (ladeVersprechen) return ladeVersprechen;
  ladeVersprechen = ausCache(BASIS + 'clip-vision.onnx').then(function () {
    // Die Laufzeit kommt über den Service Worker aus dem Modell-Cache.
    return skriptLaden(BASIS + 'ort/ort.wasm.min.js');
  }).then(function () {
    var ort = window.ort;
    ort.env.wasm.wasmPaths = absolute(BASIS + 'ort/');
    ort.env.wasm.numThreads = 1;      // ohne Cross-Origin-Isolation ohnehin nur ein Thread
    ort.env.wasm.proxy = false;
    return Promise.all([
      ausCache(BASIS + 'clip-vision.onnx').then(function (r) { return r.arrayBuffer(); }),
      ausCache(BASIS + 'texte.json').then(function (r) { return r.json(); })
    ]);
  }).then(function (x) {
    texte = texteEntpacken(x[1]);
    return window.ort.InferenceSession.create(new Uint8Array(x[0]), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  }).then(function (s) { sitzung = s; return true; })
    .catch(function (e) { ladeVersprechen = null; throw e; });
  return ladeVersprechen;
}

/* Bild -> Tensor [1,3,224,224]: kürzere Seite auf 224, Mitte ausschneiden, normieren (wie CLIP). */
function vorverarbeiten(img) {
  var w = img.naturalWidth || img.width, hh = img.naturalHeight || img.height;
  var f = GROESSE / Math.min(w, hh);
  var sw = GROESSE / f, sx = (w - sw) / 2, sy = (hh - sw) / 2;
  var c = document.createElement('canvas'); c.width = c.height = GROESSE;
  var ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sw, 0, 0, GROESSE, GROESSE);
  var px = ctx.getImageData(0, 0, GROESSE, GROESSE).data;
  c.width = c.height = 0;
  var n = GROESSE * GROESSE, out = new Float32Array(3 * n);
  for (var i = 0; i < n; i++) {
    out[i] = (px[i * 4] / 255 - MITTEL[0]) / STREUUNG[0];
    out[n + i] = (px[i * 4 + 1] / 255 - MITTEL[1]) / STREUUNG[1];
    out[2 * n + i] = (px[i * 4 + 2] / 255 - MITTEL[2]) / STREUUNG[2];
  }
  return out;
}

function erkennen(img, anzahl) {
  anzahl = anzahl || 3;
  return laden().then(function () {
    var ort = window.ort;
    var feeds = {}; feeds[sitzung.inputNames[0]] = new ort.Tensor('float32', vorverarbeiten(img), [1, 3, GROESSE, GROESSE]);
    return sitzung.run(feeds);
  }).then(function (aus) {
    var e = aus.image_embeds || aus[sitzung.outputNames[0]];
    var dim = texte.dim, bild = e.data, s = 0, i, k;
    for (i = 0; i < dim; i++) s += bild[i] * bild[i];
    s = Math.sqrt(s);
    // Ähnlichkeit pro Beschreibung (gleiche Beschreibung = eine Gruppe von ids)
    var gruppen = {}, reihe = [];
    for (k = 0; k < texte.eintraege.length; k++) {
      var d = 0;
      for (i = 0; i < dim; i++) d += bild[i] * texte.v[k * dim + i];
      var lab = texte.eintraege[k].label;
      if (!gruppen[lab]) { gruppen[lab] = { label: lab, ids: [], roh: d / s }; reihe.push(gruppen[lab]); }
      gruppen[lab].ids.push(texte.eintraege[k].id);
    }
    // Softmax über die Beschreibungen (nur für die Reihenfolge und eine grobe Sicherheit)
    var max = -Infinity; reihe.forEach(function (g) { if (g.roh > max) max = g.roh; });
    var summe = 0; reihe.forEach(function (g) { g.wert = Math.exp((g.roh - max) * texte.logit); summe += g.wert; });
    reihe.forEach(function (g) { g.wert = g.wert / summe; delete g.roh; });
    reihe.sort(function (a, b) { return b.wert - a.wert; });
    return reihe.slice(0, anzahl);
  });
}

/* Mehrere Lebensmittel auf einem Bild. Schwellen (relative Sicherheit pro Durchgang):
   Gesamtbild die besten 3 (ab dem 2. erst ab 5 %), Ausschnitte der beste ab 20 %, der
   zweitbeste ab 35 %. Neue Vorschläge werden hinten angehängt, damit die Liste beim
   Antippen nicht springt. Höchstens 8 Beschreibungen. Werte vorläufig, am iPhone mit
   echten Fotos nachzuschärfen. */
function ausschnitt(img, x, y, w, hh) {
  var c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(hh));
  c.getContext('2d').drawImage(img, x, y, w, hh, 0, 0, c.width, c.height);
  return c;
}
function erkennenMehrfach(img, onTeil) {
  var w = img.naturalWidth || img.width, hh = img.naturalHeight || img.height;
  var tw = w * 0.6, th = hh * 0.6;
  var ansichten = [function () { return img; },
    function () { return ausschnitt(img, 0, 0, tw, th); }, function () { return ausschnitt(img, w - tw, 0, tw, th); },
    function () { return ausschnitt(img, 0, hh - th, tw, th); }, function () { return ausschnitt(img, w - tw, hh - th, tw, th); }];
  var gemerkt = {}, reihe = [];
  function merke(gruppen, regeln) {
    gruppen.forEach(function (g, i) {
      if (i >= regeln.length || g.wert < regeln[i]) return;
      if (gemerkt[g.label]) { gemerkt[g.label].wert = Math.max(gemerkt[g.label].wert, g.wert); return; }
      if (reihe.length >= 8) return;
      gemerkt[g.label] = { label: g.label, ids: g.ids, wert: g.wert };
      reihe.push(gemerkt[g.label]);
    });
  }
  return ansichten.reduce(function (p, mach, i) {
    return p.then(function () {
      var a = mach();
      return erkennen(a, 3).then(function (g) {
        if (a !== img) a.width = a.height = 0;   // Speicher auf iOS freigeben
        merke(g, i === 0 ? [0, 0.05, 0.05] : [0.2, 0.35]);
        if (onTeil) onTeil(reihe.slice(), i + 1, ansichten.length);
      });
    });
  }, Promise.resolve()).then(function () { return reihe.slice(); });
}

window.HCErkennung = { status: status, installieren: installieren, entfernen: entfernen, laden: laden, erkennen: erkennen,
                       erkennenMehrfach: erkennenMehrfach,
                       MODELL_CACHE: MODELL_CACHE };
})();
