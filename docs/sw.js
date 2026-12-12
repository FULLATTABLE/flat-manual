/* FLATマニュアル：画面のファイル（HTML・JS・CSS・画像）をスマホにしまっておき、2回目からすぐ出す。
 * いつもしまってある分をまず返し、裏でネットから最新を取って入れ替える（次に開いたときに新しくなる）。
 * GAS（データ）やYouTubeは対象外。LINEのSDKだけは外のサイトでもしまう。 */
const CACHE = 'fm-pages-v1';
const LIFF_SDK = 'https://static.line-scdn.net/liff/edge/2/sdk.js';

self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.indexOf('fm-pages-') === 0 && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  if (!same && req.url !== LIFF_SDK) return;
  if (same && url.pathname.indexOf('/sw.js') >= 0) return;
  // ページ（HTML）は ?id= などを無視して同じものを使う。JS・CSSは ?v= ごとに別
  const isPage = req.mode === 'navigate' || /\.html$|\/$/.test(url.pathname);
  const key = isPage ? new Request(url.origin + url.pathname) : req;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(key);
    const net = fetch(req).then(res => {
      if (res && (res.ok || res.type === 'opaque')) cache.put(key, res.clone()).catch(() => {});
      return res;
    });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net;
  }));
});
