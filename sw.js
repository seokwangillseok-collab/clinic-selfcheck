/* 건강 자가 체크 — Service Worker (SPEC-v2 §2)
 * - 앱 셸(index.html, manifest, 아이콘) 사전 캐시. 빌드가 VERSION / PRECACHE 를 채운다.
 * - lottie CDN 스크립트 · Google Fonts: 런타임 캐시(stale-while-revalidate)
 * - 저장 API(POST, script.google.com, *.googleusercontent.com)는 절대 가로채거나 캐시하지 않는다.
 * - 새 버전은 대기(waiting)하다가 앱이 시작 화면에서 {type:"SKIP_WAITING"} 를 보내면 활성화된다.
 * - 환자 데이터는 캐시하지 않는다(GET 정적 자원만).
 */
'use strict';

var VERSION = 'f4f1c1bd33';
var PRECACHE = ["./", "./icons/apple-touch-icon.png", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon.svg", "./icons/maskable-512.png", "./icons/maskable.svg", "./index.html", "./manifest.webmanifest"];
var PREFIX = 'ckl-';
var SHELL_CACHE = PREFIX + 'shell-' + VERSION;
var RUNTIME_CACHE = PREFIX + 'runtime-' + VERSION;

var RUNTIME_HOSTS = ['cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

function isApiHost(host) {
  return host === 'script.google.com' || host === 'googleusercontent.com' || /\.googleusercontent\.com$/.test(host) ||
    host === 'script.googleusercontent.com';
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(function (cache) {
      return cache.addAll(PRECACHE.map(function (u) { return new Request(u, { cache: 'reload' }); }));
    })
  );
  // skipWaiting 하지 않음: 환자가 작성 중일 때 강제 교체 금지. 앱이 SKIP_WAITING 메시지로 요청.
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k.indexOf(PREFIX) === 0 && k !== SHELL_CACHE && k !== RUNTIME_CACHE) return caches.delete(k);
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (event) {
  var d = event.data;
  if (d === 'SKIP_WAITING' || (d && d.type === 'SKIP_WAITING')) {
    self.skipWaiting();
  } else if (d && d.type === 'GET_VERSION') {
    var reply = { type: 'VERSION', version: VERSION };
    if (event.ports && event.ports[0]) event.ports[0].postMessage(reply);
    else if (event.source && event.source.postMessage) event.source.postMessage(reply);
  }
});

function staleWhileRevalidate(event) {
  var req = event.request;
  return caches.open(RUNTIME_CACHE).then(function (cache) {
    return cache.match(req).then(function (cached) {
      var network = fetch(req).then(function (res) {
        if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone()).catch(function () {});
        return res;
      });
      if (cached) {
        event.waitUntil(network.catch(function () {}));
        return cached;
      }
      return network;
    });
  });
}

function shellFirst(event) {
  var req = event.request;
  var isNav = req.mode === 'navigate';
  return caches.open(SHELL_CACHE).then(function (cache) {
    var lookup = isNav ? cache.match('./index.html') : cache.match(req, { ignoreSearch: true });
    return lookup.then(function (hit) {
      if (hit) return hit;
      return fetch(req).catch(function () {
        return isNav ? cache.match('./') : Promise.reject(new Error('offline'));
      });
    });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;            // POST(저장 API) 등은 브라우저에 그대로 맡김
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
  if (isApiHost(url.hostname)) return;          // Apps Script API/HtmlService: 절대 캐시하지 않음

  if (url.origin === self.location.origin) {
    if (url.pathname.slice(-6) === '/sw.js') return;
    event.respondWith(shellFirst(event));
    return;
  }
  if (RUNTIME_HOSTS.indexOf(url.hostname) >= 0) {
    event.respondWith(staleWhileRevalidate(event));
  }
  // 그 밖의 외부 요청은 가로채지 않는다.
});
