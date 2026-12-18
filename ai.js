// Inteligencia artificial en el navegador: quitar el fondo (ISNet: general y anime) y mejorar la calidad (Real-ESRGAN).
// Se carga solo cuando hace falta. Nada se sube: solo se descarga el modelo.
import * as ort from './ort/ort.webgpu.min.mjs';

ort.env.wasm.wasmPaths = new URL('./ort/', import.meta.url).href;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
// En celulares la IA corre en el procesador y en segundo plano (un "worker"): con la tarjeta gráfica,
// un celular sencillo (p. ej. Moto G52) se congela entero, porque la pantalla también la necesita.
const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const cpuOnly = mobile || /[?&]cpu=1/.test(self.location.search);
if (cpuOnly) ort.env.wasm.proxy = true;

const MODELS = {
  bg: { url: new URL('./modelos/isnet-general.onnx', import.meta.url).href, size: 88152708, cache: true },
  anime: { url: new URL('./modelos/isnet-anime.onnx', import.meta.url).href, size: 88070593, cache: true },
  up: { url: new URL('./modelos/realesr-general-x4v3.onnx', import.meta.url).href, size: 4866396, cache: true }
};
const sessions = {};
let gpuOk = null;
async function hasGPU() {
  if (gpuOk !== null) return gpuOk;
  if (cpuOnly) return (gpuOk = false);
  try { gpuOk = !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch (e) { gpuOk = false; }
  return gpuOk;
}

// Descarga con avance; el modelo grande queda guardado en el navegador para la próxima vez
async function fetchModel(m, onProg) {
  let cache = null;
  if (m.cache && 'caches' in self) {
    try { cache = await caches.open('compresor-modelos'); const hit = await cache.match(m.url); if (hit) { onProg && onProg(1); return new Uint8Array(await hit.arrayBuffer()); } } catch (e) { cache = null; }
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

async function session(name, onProg) {
  if (sessions[name]) return sessions[name];
  sessions[name] = (async () => {
    const bytes = await fetchModel(MODELS[name], onProg);
    const gpu = await hasGPU(), eps = gpu ? ['webgpu', 'wasm'] : ['wasm'];
    let ses;
    try { ses = await ort.InferenceSession.create(bytes, { executionProviders: eps, graphOptimizationLevel: 'all' }); }
    catch (e) { if (!gpu) throw e; gpuOk = false; ses = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] }); }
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
    S.ses = await ort.InferenceSession.create(S.bytes, { executionProviders: ['wasm'] });
    return S.ses.run(feeds);
  }
}
export const backend = async () => (await hasGPU()) ? 'webgpu' : 'wasm';

const canvas = (w, h) => { const c = new OffscreenCanvas(w, h); return [c, c.getContext('2d', { willReadFrequently: true })]; };

// ---- Quitar el fondo: devuelve una máscara (alfa 0–255) del tamaño de la imagen ----
// kind: 'bg' (fotos, se estira a 1024×1024) o 'anime' (dibujos, se encuadra sin deformar)
const S = 1024;
export async function bgMask(src, w, h, onProg, kind = 'bg') {
  const s = (await session(kind, onProg)).ses;
  const [c, cx] = canvas(S, S);
  let dx = 0, dy = 0, dw = S, dh = S;
  if (kind === 'anime') { const k = S / Math.max(w, h); dw = Math.round(w * k); dh = Math.round(h * k); dx = (S - dw) >> 1; dy = (S - dh) >> 1; }
  cx.drawImage(src, dx, dy, dw, dh);
  const px = cx.getImageData(0, 0, S, S).data, N = S * S, data = new Float32Array(3 * N);
  const off = kind === 'anime' ? 0 : 0.5;
  for (let i = 0, p = 0; i < N; i++, p += 4) for (let k = 0; k < 3; k++) data[k * N + i] = px[p + k] / 255 - off;
  const out = await run(kind, { [s.inputNames[0]]: new ort.Tensor('float32', data, [1, 3, S, S]) });
  const o = out[s.outputNames[0]].data;
  let mn = Infinity, mx = -Infinity; for (let i = 0; i < N; i++) { if (o[i] < mn) mn = o[i]; if (o[i] > mx) mx = o[i]; }
  const sc = kind === 'anime' ? 1 : (mx - mn > 1e-6 ? 1 / (mx - mn) : 1), base = kind === 'anime' ? 0 : mn;
  const [mc, mcx] = canvas(S, S), md = mcx.createImageData(S, S), m = md.data;
  for (let i = 0, p = 0; i < N; i++, p += 4) { m[p] = m[p + 1] = m[p + 2] = 255; m[p + 3] = Math.max(0, Math.min(255, Math.round((o[i] - base) * sc * 255))); }
  mcx.putImageData(md, 0, 0);
  const [rc, rcx] = canvas(w, h); rcx.imageSmoothingQuality = 'high'; rcx.drawImage(mc, dx, dy, dw, dh, 0, 0, w, h);
  const r = rcx.getImageData(0, 0, w, h).data, alpha = new Uint8ClampedArray(w * h);
  for (let i = 0, p = 3; i < alpha.length; i++, p += 4) alpha[i] = r[p];
  return alpha;
}

// Aplica la máscara: fondo transparente o de un color ('#rrggbb')
export function applyMask(src, w, h, alpha, bg) {
  const [c, cx] = canvas(w, h);
  cx.drawImage(src, 0, 0, w, h);
  const d = cx.getImageData(0, 0, w, h), p = d.data;
  if (!bg) { for (let i = 0, q = 3; i < alpha.length; i++, q += 4) p[q] = Math.min(p[q], alpha[i]); }
  else {
    const br = parseInt(bg.slice(1, 3), 16), bgc = parseInt(bg.slice(3, 5), 16), bb = parseInt(bg.slice(5, 7), 16);
    for (let i = 0, q = 0; i < alpha.length; i++, q += 4) { const a = alpha[i] / 255 * p[q + 3] / 255; p[q] = p[q] * a + br * (1 - a); p[q + 1] = p[q + 1] * a + bgc * (1 - a); p[q + 2] = p[q + 2] * a + bb * (1 - a); p[q + 3] = 255; }
  }
  cx.putImageData(d, 0, 0);
  return c;
}

// ---- Mejorar la calidad: Real-ESRGAN ×4 por bloques (OS = 2 reduce cada bloque a la mitad) ----
export async function upscale(src, w, h, onProg, isCancelled, OS = 4, alpha = false) {
  const s = (await session('up')).ses;
  const T = cpuOnly ? 64 : 192, PAD = 10, SC = 4;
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
    // en el celular se descansa después de cada bloque, en proporción a lo que tardó: un celular lento
    // descansa más. Así el procesador no va al 100 % todo el rato, el celular no se calienta y sigue respondiendo.
    if (cpuOnly) await new Promise(r => setTimeout(r, Math.min(800, dt * 0.4)));
  }
  // se conserva la transparencia original, si la había (sin copiar la imagen grande a la memoria)
  if (alpha) { ocx.globalCompositeOperation = 'destination-in'; ocx.imageSmoothingQuality = 'high'; ocx.drawImage(src, 0, 0, w * OS, h * OS); ocx.globalCompositeOperation = 'source-over'; }
  return oc;
}
