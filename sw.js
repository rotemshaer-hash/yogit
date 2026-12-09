/* myreports: עבודה גם בלי אינטרנט.
   האתר נטען מהרשת כשיש חיבור (תמיד הגרסה העדכנית), ונשמר בזיכרון של הדפדפן.
   בלי חיבור, הדפדפן פותח את העותק השמור. הנתונים עצמם נשמרים ממילא במכשיר. */
const CACHE = 'myreports-v24';
const CORE = ['./', './index.html'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const put = (req, res) => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return res; };

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // השרת (/api): תמיד ישר מהרשת, אף פעם לא נשמר בזיכרון
  if (url.origin === location.origin && url.pathname.startsWith('/api/')) return;
  // סרטוני הדרכה: ישר מהרשת (קבצים גדולים, לא נשמרים בזיכרון)
  if (url.origin === location.origin && url.pathname.includes('/training/')) return;
  if (url.origin === location.origin) {
    // רשת קודם (תמיד הגרסה הכי חדשה, בלי זיכרון ביניים), ובלי חיבור: העותק השמור
    e.respondWith(
      fetch(req, { cache: 'no-store' }).then(res => (res.ok ? put(req, res) : res))
        .catch(() => caches.match(req).then(m => m || caches.match('./index.html')))
    );
  } else if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    // גופנים: מהזיכרון קודם
    e.respondWith(caches.match(req).then(m => m || fetch(req).then(res => put(req, res))));
  }
});
