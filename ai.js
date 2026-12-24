// Inteligencia artificial en el navegador: quitar el fondo (ISNet: general y anime) y mejorar la calidad (Real-ESRGAN).
// Se carga solo cuando hace falta. Nada se sube: solo se descarga el modelo.
import * as ort from './ort/ort.webgpu.min.mjs';

ort.env.wasm.wasmPaths = new URL('./ort/', import.meta.url).href;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
// Cómo trabaja la IA según el equipo:
// - rápido: con la tarjeta gráfica (PC, y celulares potentes: 8 GB o más, 8 núcleos y una GPU moderna)
// - seguro: con el procesador en segundo plano y con pausas (celulares sencillos: con la tarjeta gráfica
//   un Moto G52 se congelaba entero, porque la pantalla también la necesita)
// La persona puede elegirlo a mano (se guarda en este navegador).
const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const MODE_KEY = 'compresor.iaModo';
export const getMode = () => { try { const v = JSON.parse(localStorage.getItem(MODE_KEY)); return v === 'fast' || v === 'safe' ? v : 'auto'; } catch (e) { return 'auto'; } };
export const setMode = v => { try { localStorage.setItem(MODE_KEY, JSON.stringify(v)); } catch (e) {} };
let tierP = null, ortStarted = false;
export function tier() {
  return tierP || (tierP = (async () => {
    const mode = /[?&]cpu=1/.test(self.location.search) ? 'safe' : getMode();
    let adapter = null, info = {};
    try { adapter = navigator.gpu ? await navigator.gpu.requestAdapter() : null; } catch (e) {}
    try { if (adapter) info = adapter.info || (adapter.requestAdapterInfo ? await adapter.requestAdapterInfo() : {}); } catch (e) {}
    const desc = [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' ').toLowerCase();
    const mem = navigator.deviceMemory || (mobile ? 4 : 8), cores = navigator.hardwareConcurrency || 4;
    const weakGpu = /adreno-[2-6]xx|adreno[^0-9]*[2-6]\d\d\b|bifrost|midgard|powervr|img-tec|mali-[gt][0-6]\d\b/.test(desc);
    const strong = !mobile || (mem >= 8 && cores >= 8 && !!adapter && !weakGpu);
    const fast = mode === 'fast' ? true : mode === 'safe' ? false : strong;
    const gpu = fast && !!adapter;
    // en segundo plano: la página no se traba. No se puede cambiar una vez que ONNX arrancó.
    if (!ortStarted) ort.env.wasm.proxy = mobile && !gpu;
    return { fast, gpu, mobile, strong, mode, desc };
  })());
}

const MODELS = {
  samEnc: { url: new URL('./modelos/mobilesam-encoder.onnx', import.meta.url).href, size: 28157093, cache: true },
  // el decodificador es liviano y con la tarjeta gráfica cierra la pestaña de Chrome: siempre con el procesador.
  // Está preparado para Kuma a partir del original: da las cuatro máscaras posibles de cada pedido, en chico
  samDec: { url: new URL('./modelos/sam-decoder2.onnx', import.meta.url).href, size: 8380098, cache: true, cpu: true, old: './modelos/sam-decoder.onnx' },
  bg: { url: new URL('./modelos/isnet-general.onnx', import.meta.url).href, size: 88152708, cache: true },
  anime: { url: new URL('./modelos/isnet-anime.onnx', import.meta.url).href, size: 88070593, cache: true },
  up: { url: new URL('./modelos/realesr-general-x4v3.onnx', import.meta.url).href, size: 4866396, cache: true }
};
const sessions = {};
let gpuOk = null;
async function hasGPU() {
  if (gpuOk !== null) return gpuOk;
  return (gpuOk = (await tier()).gpu);
}

// Descarga con avance; el modelo grande queda guardado en el navegador para la próxima vez
async function fetchModel(m, onProg) {
  let cache = null;
  if (m.cache && 'caches' in self) {
    try { cache = await caches.open('compresor-modelos'); if (m.old) await cache.delete(new URL(m.old, import.meta.url).href); const hit = await cache.match(m.url); if (hit) { onProg && onProg(1); return new Uint8Array(await hit.arrayBuffer()); } } catch (e) { cache = null; }
  }
  const res = await fetch(m.url);
  if (!res.ok) throw new Error('model-download ' + res.status);
  const total = +res.headers.get('content-length') || m.size;
  const reader = res.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProg && onProg(Math.min(1, got / total)); }
  const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  if (cache) { try { await cache.put(m.url, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } })); } catch (e) {} }
  return buf;
}

export async function isModelCached(name) {
  const m = MODELS[name]; if (!m.cache) return true;
  try { const c = await caches.open('compresor-modelos'); return !!(await c.match(m.url)); } catch (e) { return false; }
}

// Los modelos se preparan de a uno: en celulares ONNX corre en segundo plano y, si se piden dos a la vez
// mientras ese motor arranca, falla con "worker not ready".
let createQ = Promise.resolve();
const create = (bytes, opts) => { const p = createQ.then(async () => { await tier(); ortStarted = true; return ort.InferenceSession.create(bytes, opts); }); createQ = p.catch(() => {}); return p; };
async function session(name, onProg) {
  if (sessions[name]) return sessions[name];
  sessions[name] = (async () => {
    const bytes = await fetchModel(MODELS[name], onProg);
    const cpuOnlyModel = MODELS[name].cpu || new RegExp('[?&]cpumodel=' + name + '\\b').test(self.location.search);
    const gpu = !cpuOnlyModel && await hasGPU(), eps = gpu ? ['webgpu', 'wasm'] : ['wasm'];
    let ses;
    try { ses = await create(bytes, { executionProviders: eps, graphOptimizationLevel: 'all' }); }
    catch (e) { if (!gpu) throw e; gpuOk = false; ses = await create(bytes, { executionProviders: ['wasm'] }); }
    return { ses, bytes, gpu: gpu && gpuOk };
  })();
  sessions[name].catch(() => { delete sessions[name]; });
  return sessions[name];
}
// Ejecuta el modelo. Si la tarjeta gráfica falla a mitad de camino (pasa en celulares: el sistema
// corta el trabajo o se queda sin memoria), se sigue con el procesador y no se vuelve a usar la GPU.
async function run(name, feeds) {
  const S = await session(name);
  try { return await S.ses.run(feeds); }
  catch (e) {
    if (!S.gpu) throw e;
    console.warn('WebGPU falló, se sigue con el procesador:', e);
    gpuOk = false;
    for (const k of Object.keys(sessions)) if (k !== name) delete sessions[k];
    S.gpu = false;
    try { S.ses.release(); } catch (x) {}
    S.ses = await create(S.bytes, { executionProviders: ['wasm'] });
    return S.ses.run(feeds);
  }
}
// el modo elegido a mano se aplica si todavía no se cargó ningún modelo (si no, al recargar la página)
export function resetTier() { if (Object.keys(sessions).length || ortStarted) return false; tierP = null; gpuOk = null; return true; }
export const backend = async () => (await hasGPU()) ? 'webgpu' : 'wasm';

const canvas = (w, h) => { const c = new OffscreenCanvas(w, h); return [c, c.getContext('2d', { willReadFrequently: true })]; };

// ---- Quitar el fondo: devuelve una máscara (alfa 0–255) del tamaño de la imagen ----
// kind: 'bg' (fotos, se estira a 1024×1024) o 'anime' (dibujos, se encuadra sin deformar)
const S = 1024;
// la parte de la imagen que se ve: si los bordes son transparentes (un sticker), el modelo confunde el marco con un objeto
function seen(src, w, h) {
  const n = 128, [, x] = canvas(n, n); x.drawImage(src, 0, 0, n, n);
  const p = x.getImageData(0, 0, n, n).data; let x0 = n, y0 = n, x1 = -1, y1 = -1;
  for (let y = 0, i = 3; y < n; y++) for (let u = 0; u < n; u++, i += 4) if (p[i] > 8) { if (u < x0) x0 = u; if (u > x1) x1 = u; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return [0, 0, w, h];
  const a = Math.floor(x0 * w / n), b = Math.floor(y0 * h / n);
  return [a, b, Math.max(1, Math.ceil((x1 + 1) * w / n) - a), Math.max(1, Math.ceil((y1 + 1) * h / n) - b)];
}
export async function bgMask(src, w, h, onProg, kind = 'bg') {
  const s = (await session(kind, onProg)).ses, [ax, ay, aw, ah] = seen(src, w, h);
  const [c, cx] = canvas(S, S);
  let dx = 0, dy = 0, dw = S, dh = S;
  if (kind === 'anime') { const k = S / Math.max(aw, ah); dw = Math.max(1, Math.round(aw * k)); dh = Math.max(1, Math.round(ah * k)); dx = (S - dw) >> 1; dy = (S - dh) >> 1; }
  cx.drawImage(src, ax, ay, aw, ah, dx, dy, dw, dh);
  const px = cx.getImageData(0, 0, S, S).data, N = S * S, data = new Float32Array(3 * N);
  const off = kind === 'anime' ? 0 : 0.5;
  for (let i = 0, p = 0; i < N; i++, p += 4) for (let k = 0; k < 3; k++) data[k * N + i] = px[p + k] / 255 - off;
  const out = await run(kind, { [s.inputNames[0]]: new ort.Tensor('float32', data, [1, 3, S, S]) });
  const o = out[s.outputNames[0]].data;
  let mn = Infinity, mx = -Infinity; for (let i = 0; i < N; i++) { if (o[i] < mn) mn = o[i]; if (o[i] > mx) mx = o[i]; }
  const sc = kind === 'anime' ? 1 : (mx - mn > 1e-6 ? 1 / (mx - mn) : 1), base = kind === 'anime' ? 0 : mn;
  const [mc, mcx] = canvas(S, S), md = mcx.createImageData(S, S), m = md.data;
  for (let i = 0, p = 0; i < N; i++, p += 4) { m[p] = m[p + 1] = m[p + 2] = 255; m[p + 3] = Math.max(0, Math.min(255, Math.round((o[i] - base) * sc * 277 - 11))); }   // lo casi invisible se borra y lo casi entero queda entero
  mcx.putImageData(md, 0, 0);
  const [rc, rcx] = canvas(w, h); rcx.imageSmoothingQuality = 'high'; rcx.drawImage(mc, dx, dy, dw, dh, ax, ay, aw, ah);
  const r = rcx.getImageData(0, 0, w, h).data, alpha = new Uint8ClampedArray(w * h);
  for (let i = 0, p = 3; i < alpha.length; i++, p += 4) alpha[i] = r[p];
  return alpha;
}

// ---- Mejorar la calidad: Real-ESRGAN ×4 por bloques (OS = 2 reduce cada bloque a la mitad) ----
// descarga y prepara el modelo de mejorar calidad (para avisar del avance antes de empezar)
export async function upModel(onProg) { await session('up', onProg); onProg && onProg(1); }
export async function upscale(src, w, h, onProg, isCancelled, OS = 4, alpha = false) {
  const s = (await session('up')).ses;
  const tr = await tier(), gpu = await hasGPU();
  const T = gpu ? (mobile ? 128 : 192) : 64, PAD = 10, SC = 4;
  // descanso después de cada bloque, en proporción a lo que tardó (así se adapta a la rapidez del equipo)
  const rest = !mobile ? 0 : tr.fast ? 0.12 : 0.4;
  const [ic, icx] = canvas(w, h); icx.drawImage(src, 0, 0, w, h);
  const img = icx.getImageData(0, 0, w, h).data;
  const [oc, ocx] = canvas(w * OS, h * OS);
  ocx.imageSmoothingEnabled = true; ocx.imageSmoothingQuality = 'high';
  const tiles = []; for (let y = 0; y < h; y += T) for (let x = 0; x < w; x += T) tiles.push([x, y]);
  let k = 0;
  for (const [x0, y0] of tiles) {
    if (isCancelled && isCancelled()) throw new Error('cancelado');
    const x1 = Math.min(w, x0 + T), y1 = Math.min(h, y0 + T);
    const ax = Math.max(0, x0 - PAD), ay = Math.max(0, y0 - PAD), bx = Math.min(w, x1 + PAD), by = Math.min(h, y1 + PAD);
    const tw = bx - ax, th = by - ay, N = tw * th, data = new Float32Array(3 * N);
    for (let yy = 0; yy < th; yy++) for (let xx = 0; xx < tw; xx++) { const q = ((ay + yy) * w + ax + xx) * 4, i = yy * tw + xx; data[i] = img[q] / 255; data[N + i] = img[q + 1] / 255; data[2 * N + i] = img[q + 2] / 255; }
    const t0 = performance.now();
    const out = await run('up', { [s.inputNames[0]]: new ort.Tensor('float32', data, [1, 3, th, tw]) });
    const dt = performance.now() - t0;
    const o = out[s.outputNames[0]].data, OW = tw * SC, OH = th * SC, ON = OW * OH;
    // solo se copia la parte central del bloque (sin el borde de solapamiento)
    const cx0 = (x0 - ax) * SC, cy0 = (y0 - ay) * SC, cw = (x1 - x0) * SC, ch = (y1 - y0) * SC;
    const part = ocx.createImageData(cw, ch), pd = part.data;
    for (let yy = 0; yy < ch; yy++) for (let xx = 0; xx < cw; xx++) {
      const i = (cy0 + yy) * OW + cx0 + xx, q = (yy * cw + xx) * 4;
      pd[q] = o[i] * 255; pd[q + 1] = o[ON + i] * 255; pd[q + 2] = o[2 * ON + i] * 255; pd[q + 3] = 255;
    }
    if (OS === SC) ocx.putImageData(part, x0 * SC, y0 * SC);
    else { const [tc, tcx] = canvas(cw, ch); tcx.putImageData(part, 0, 0); ocx.drawImage(tc, x0 * OS, y0 * OS, (x1 - x0) * OS, (y1 - y0) * OS); }
    onProg && onProg(++k / tiles.length);
    // en el celular se descansa un poco después de cada bloque: un celular lento descansa más.
    // Así no va al 100 % todo el rato, no se calienta y sigue respondiendo.
    if (rest) await new Promise(r => setTimeout(r, Math.min(800, dt * rest)));
  }
  // se conserva la transparencia original, si la había (sin copiar la imagen grande a la memoria)
  if (alpha) { ocx.globalCompositeOperation = 'destination-in'; ocx.imageSmoothingQuality = 'high'; ocx.drawImage(src, 0, 0, w * OS, h * OS); ocx.globalCompositeOperation = 'source-over'; }
  return oc;
}

// ---- Elegir a mano qué se queda: Segment Anything (MobileSAM). Un toque marca una pieza y el modelo la encuentra
// entera (las decisiones están en seleccion.js). El codificador se corre una vez por imagen; cada toque es rápido.
export async function samReady(onProg) {
  let a = 0, b = 0; const upd = () => onProg && onProg(Math.min(1, (a * 28.2 + b * 8.4) / 36.6));
  await Promise.all([session('samEnc', p => { a = p; upd(); }), session('samDec', p => { b = p; upd(); })]);
}
export const SAM_SIDE = 1024;
export async function samEmbed(src, w, h) {
  const s = (await session('samEnc')).ses;
  const k = SAM_SIDE / Math.max(w, h), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
  const [c, cx] = canvas(W, H); cx.imageSmoothingQuality = 'high'; cx.drawImage(src, 0, 0, W, H);
  const px = cx.getImageData(0, 0, W, H).data, data = new Float32Array(W * H * 3);
  for (let i = 0, p = 0; p < px.length; p += 4) { data[i++] = px[p]; data[i++] = px[p + 1]; data[i++] = px[p + 2]; }
  const out = await run('samEnc', { [s.inputNames[0]]: new ort.Tensor('float32', data, [H, W, 3]) });
  const e = out[s.outputNames[0]];
  // se guarda una copia: en segundo plano (celulares) ONNX se queda con los datos que recibe
  return { emb: { data: new Float32Array(e.data), dims: e.dims.slice() }, k, w, h };
}
// pts: [{x, y, l}] en píxeles de la imagen (l = 1 adentro, 0 afuera). low: una máscara anterior de 256×256, para partir
// de ella. Devuelve cuatro máscaras de 256×256 seguidas (> 0 = la pieza; la primera es la que mejor cumple con todos los
// puntos, las otras tres son la misma pieza en tres tamaños) y qué tan buena cree el modelo que es cada una.
const EMPTY = new Float32Array(65536);
export async function samMasks(E, pts, low) {
  const n = pts.length + 1, co = new Float32Array(n * 2), lb = new Float32Array(n);
  pts.forEach((p, i) => { co[i * 2] = p.x * E.k; co[i * 2 + 1] = p.y * E.k; lb[i] = p.l ? 1 : 0; });
  lb[n - 1] = -1;   // punto de relleno (como en el ejemplo oficial)
  const out = await run('samDec', {
    image_embeddings: new ort.Tensor('float32', E.emb.data.slice(), E.emb.dims),
    point_coords: new ort.Tensor('float32', co, [1, n, 2]),
    point_labels: new ort.Tensor('float32', lb, [1, n]),
    mask_input: new ort.Tensor('float32', (low || EMPTY).slice(), [1, 1, 256, 256]),
    has_mask_input: new ort.Tensor('float32', new Float32Array([low ? 1 : 0]), [1])
  });
  return { m: new Float32Array(out.masks.data), iou: Array.from(out.iou.data) };
}
