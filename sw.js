// 트레킹 기록기 서비스 워커
// - 앱 파일: 캐시를 먼저 쓰고 뒤에서 새로 받아 둠(오프라인에서도 열림)
// - 화면(index.html): 인터넷이 되면 새 버전, 안 되면 캐시
// - 지도 타일: 일반 지도(OpenStreetMap)의 본 타일과 '지도 저장'으로 받은 타일을 보관(오프라인 지도)
// 앱을 고친 뒤에는 SHELL 이름의 숫자를 올리세요(v2 → v3).
const SHELL = 'trek-shell-v2';
const TILES = 'trek-tiles';
const CORE = [
  './', './index.html', './manifest.webmanifest',
  './vendor/leaflet/leaflet.js', './vendor/leaflet/leaflet.css',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png'
];
const isTileHost = h => /(^|\.)tile\.opentopomap\.org$/.test(h) || h === 'tile.openstreetmap.org';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(CORE)));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('trek-shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

let puts = 0;
async function trimTiles() {
  const c = await caches.open(TILES);
  const keys = await c.keys();
  if (keys.length > 6000) for (const k of keys.slice(0, keys.length - 5000)) await c.delete(k);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);

  if (isTileHost(u.hostname)) {
    // 지형도(OpenTopoMap)는 CORS를 지원하지 않아 저장하지 않고 그대로 통과시킨다.
    // (불투명 응답을 캐시하면 브라우저가 한 장당 수 MB씩 용량을 잡아 기록 저장이 실패할 수 있음)
    if (u.hostname.endsWith('opentopomap.org')) return;
    e.respondWith((async () => {
      const c = await caches.open(TILES);
      const hit = await c.match(u.href);
      if (hit) return hit;
      try {
        const res = await fetch(u.href, { mode: 'cors', credentials: 'omit' });
        if (res.ok) {
          c.put(u.href, res.clone());
          if (++puts % 50 === 0) trimTiles();
        }
        return res;
      } catch (err) {
        try { return await fetch(req); } catch (e2) { return new Response('', { status: 504 }); }
      }
    })());
    return;
  }

  const same = u.origin === location.origin;
  const font = u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com';
  if (!same && !font) return; // 구글 로그인·드라이브·Claude API 등은 그대로 통과

  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const cp = res.clone(); caches.open(SHELL).then(c => c.put('./index.html', cp)); }
      return res;
    }).catch(async () => (await caches.match('./index.html', { ignoreSearch: true })) || Response.error()));
    return;
  }

  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    const hit = await c.match(req);
    const net = fetch(req).then(res => {
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }).catch(() => hit || Response.error());
    return hit || net;
  })());
});
