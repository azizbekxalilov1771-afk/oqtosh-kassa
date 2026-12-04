// Xodim sahifalari (kassa, ofitsiant, kuryer, ombor) uchun service worker — admin saytida /xodim/sw.js.
// Internet bor paytda har doim serverdagi yangi fayl olinadi va nusxasi saqlanadi (network-first);
// internet uzilsa — sahifa, JS, CSS va rasmlar shu nusxadan ochiladi (oq "sahifa topilmadi" oynasi chiqmaydi).
// /api so'rovlari, POST va boshqa saytlar hech qachon saqlanmaydi: buyurtma va to'lov faqat server orqali.

const CACHE = 'oq-xodim-v3';
const SHELL = ['kassa.html', 'ofitsiant.html', 'kuryer.html', 'ombor.html', 'oshxona.html', 'styles.css', 'order.css', 'pos.css', 'kassa.css', 'oshxona.css', 'fonts.css', 'logo.jpg', 'favicon.png'];
const NAV_WAIT_MS = 5000; // internet sekin bo'lsa sahifa shuncha kutilgach nusxadan ochiladi (yangisi fonda olinadi)

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(SHELL.map((f) => c.add(new URL(f, self.registration.scope)).catch(() => {})))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('oq-xodim-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

const scope = () => new URL(self.registration.scope);
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const s = scope();
  if (url.origin !== s.origin || !url.pathname.startsWith(s.pathname) || url.pathname.endsWith('/sw.js')) return;
  if (req.headers.get('accept')?.includes('text/event-stream')) return;
  // ?v=... — mazmuni o'zgarmaydigan fayl (versiya xeshi): avval nusxadan, internet kutilmaydi
  if (url.searchParams.has('v') || url.pathname.includes('/fonts/')) e.respondWith(cacheFirst(req));
  else e.respondWith(networkFirst(req, req.mode === 'navigate' ? NAV_WAIT_MS : 0));
});

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
    return res;
  } catch (err) {
    const old = await cache.match(req, { ignoreSearch: true }); // internet yo'q — eski nusxa bo'lsa ham
    if (old) return old;
    throw err;
  }
}

async function networkFirst(req, waitMs) {
  const cache = await caches.open(CACHE);
  const net = fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
    return res;
  });
  const fallback = () => cache.match(req, { ignoreSearch: req.mode === 'navigate' });
  if (waitMs) {
    // sekin internet: nusxa bo'lsa — shuni ochamiz, yangisi fonda keshga yoziladi
    const slow = new Promise((resolve) => setTimeout(() => resolve('slow'), waitMs));
    const first = await Promise.race([net.catch(() => 'err'), slow]);
    if (first !== 'slow' && first !== 'err') return first;
    const hit = await fallback();
    if (hit) {
      net.catch(() => {});
      return hit;
    }
    return net;
  }
  try {
    return await net;
  } catch (err) {
    const hit = await fallback();
    if (hit) return hit;
    throw err;
  }
}
