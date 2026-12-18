// Primero intenta internet (así siempre llega la última versión); si no hay señal, usa lo guardado.
const CACHE = 'compresor';
const BASE = ['./', './index.html', './app.js', './i18n.js', './ai.js', './manifest.json', './mediabunny.js', './gifenc.js', './fuentes/Inter.woff2', './fuentes/SpaceGrotesk.woff2', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)));
  self.skipWaiting();
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  // Archivos que llegan con "Compartir → Compresor" (Android): se guardan un momento y se abre la app
  if (r.method === 'POST' && u.origin === self.location.origin && u.pathname.endsWith('/compartir')) {
    e.respondWith((async () => {
      try {
        const fd = await r.formData(), c = await caches.open('compresor-compartido');
        let i = 0;
        for (const f of fd.getAll('files')) {
          if (!f || typeof f === 'string') continue;
          await c.put(new Request('./compartido/' + Date.now() + '-' + (i++)), new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name || 'archivo') } }));
        }
      } catch (x) {}
      return Response.redirect(new URL('./?compartido=1', self.registration.scope).href, 303);
    })());
    return;
  }
  if (r.method !== 'GET' || !r.url.startsWith(self.location.origin)) return;
  // los modelos de IA los guarda ai.js por su cuenta (son grandes: no se guardan dos veces)
  if (u.pathname.includes('/modelos/')) return;
  if (u.pathname.includes('/descargas/')) return;   // la app de Android se descarga directo, sin guardarla aquí
  e.respondWith(
    fetch(r).then(res => {
      if (res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(r, cp)); }
      return res;
    }).catch(() => caches.match(r).then(m => m || (r.mode === 'navigate' ? caches.match('./index.html') : undefined)))
  );
});
