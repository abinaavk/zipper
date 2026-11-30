/* Bump this version whenever an app-shell file changes. */
const VER = 'zipper-v4';
// Keep the local share handoff compatible with tabs opened before the rename.
const SHARES = 'unpack-shares';
const SHELL = ['/', '/manifest.webmanifest', '/static/style.css', '/static/app.js', '/static/fflate.min.js', '/static/icon.svg', '/static/icon-192.png', '/static/icon-512.png', '/static/icon-maskable-512.png'];
self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(VER).then(c => c.addAll(SHELL)));
  // Updates wait for existing tabs to close, avoiding interruptions to archive work.
});
self.addEventListener('activate', ev => {
  ev.waitUntil((async () => {
    for (const key of await caches.keys()) if ((key.startsWith('unpack-') || key.startsWith('zipper-')) && key !== VER && key !== SHARES) await caches.delete(key);
    await self.clients.claim();
  })());
});

// Shared bytes are consumed here, never forwarded to Flask or the network.
async function share(req) {
  try {
    const data = await req.formData(), file = data.get('archive');
    if (!(file instanceof File)) throw new Error('No file');
    if (file.size > 1500 * 1000 * 1000) throw new Error('Too large');
    const cache = await caches.open(SHARES);
    await cache.put('/__shared_archive__', new Response(file, {headers:{'Content-Type':'application/octet-stream','X-Unpack-Name':encodeURIComponent(file.name)}}));
    return Response.redirect(new URL('/?shared=1',self.location.origin),303);
  } catch { return Response.redirect(new URL('/?share-error=1',self.location.origin),303); }
}
self.addEventListener('fetch', ev => {
  const req = ev.request, url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/share-target' && req.method === 'POST') { ev.respondWith(share(req)); return; }
  if (req.method !== 'GET') return;
  if (req.mode === 'navigate') {
    // The query string must never create a second copy of the app shell.
    const refresh = fetch('/').then(async res => { if (res.ok) { const c = await caches.open(VER); await c.put('/',res.clone()); } return res; });
    ev.waitUntil(refresh.catch(() => {}));
    ev.respondWith((async () => (await caches.open(VER)).match('/').then(res => res || refresh))());
  } else if (url.pathname.startsWith('/static/') || url.pathname === '/manifest.webmanifest') {
    const key = url.pathname;
    const refresh = fetch(req).then(async res => { if (res.ok) { const c = await caches.open(VER); await c.put(key,res.clone()); } return res; });
    ev.waitUntil(refresh.catch(() => {}));
    ev.respondWith((async () => (await caches.open(VER)).match(key).then(res => res || refresh))());
  }
});
