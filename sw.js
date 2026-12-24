// Primero intenta internet (así siempre llega la última versión); si no hay señal, usa lo guardado.
// Al publicar: el número de versión va igual aquí y en index.html (?v=…).
const CACHE = 'compresor', V = '?v=5.3.0';
const BASE = ['./', './index.html', './estilo.css' + V, './i18n.js' + V, './app.js' + V, './ai.js' + V, './seleccion.js' + V, './avif.js' + V, './mediabunny.js', './gifenc.js', './manifest.json',
  './fuentes/Fredoka.woff2', './fuentes/Nunito.woff2', './marca/oso.webp', './marca/letras.webp', './marca/cara.webp',
  './favicon.png', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
self.addEventListener('install', e => {
  // cache: 'reload' para no guardar una copia vieja que el navegador todavía tuviera a mano
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE.map(u => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  // se borra lo de versiones anteriores; lo que se guardó al usar la app (lib/, ort/) se queda
  const c = await caches.open(CACHE), now = new Set(BASE.map(u => new URL(u, self.registration.scope).href)), paths = new Set([...now].map(u => new URL(u).pathname));
  for (const r of await c.keys()) { const p = new URL(r.url).pathname; if (!now.has(r.url) && (paths.has(p) || p.includes('/fuentes/'))) await c.delete(r); }
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  // Archivos que llegan con "Compartir → Kuma" (Android): se guardan un momento y se abre la app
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
