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
  // el decodificador es liviano y con la tarjeta gráfica cierra la pestaña de Chrome: siempre con el procesador
  samDec: { url: new URL('./modelos/sam-decoder.onnx', import.meta.url).href, size: 16501323, cache: true, cpu: true },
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

// ---- Elegir a mano qué se queda: Segment Anything (MobileSAM). Un clic o un trazo marca una pieza
// y el modelo encuentra toda la pieza. El codificador se corre una vez por imagen; cada clic es rápido.
export async function samReady(onProg) {
  let a = 0, b = 0; const upd = () => onProg && onProg(Math.min(1, (a * 28 + b * 16.5) / 44.5));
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
// pts: [{x, y, l}] en píxeles de la imagen (l = 1 se queda, 0 se quita). prev: máscara anterior (para seguir
// a un personaje de un cuadro al siguiente). Devuelve la probabilidad (0–1) del tamaño w×h y la máscara chica.
export async function samMask(E, pts, prev) {
  const s = (await session('samDec')).ses;
  const n = pts.length + 1, co = new Float32Array(n * 2), lb = new Float32Array(n);
  pts.forEach((p, i) => { co[i * 2] = p.x * E.k; co[i * 2 + 1] = p.y * E.k; lb[i] = p.l ? 1 : 0; });
  lb[n - 1] = -1;   // punto de relleno (como en el ejemplo oficial)
  const feeds = {
    image_embeddings: new ort.Tensor('float32', E.emb.data.slice(), E.emb.dims),
    point_coords: new ort.Tensor('float32', co, [1, n, 2]),
    point_labels: new ort.Tensor('float32', lb, [1, n]),
    mask_input: prev ? new ort.Tensor('float32', prev.data.slice(), prev.dims) : new ort.Tensor('float32', new Float32Array(256 * 256), [1, 1, 256, 256]),
    has_mask_input: new ort.Tensor('float32', new Float32Array([prev ? 1 : 0]), [1]),
    orig_im_size: new ort.Tensor('float32', new Float32Array([E.h, E.w]), [2])
  };
  const out = await run('samDec', feeds);
  let m = out.masks.data; const N = E.w * E.h, prob = new Float32Array(N);
  // firm: qué tan clara es la pieza (1 = bordes seguros). En zonas lisas (un cielo, una pared) el modelo duda y
  // deja una trama de cuadritos del tamaño de su celda (1/64 del lado): se alisa con un promedio de ese ancho
  let sure = 0, all = 0; for (let i = 0; i < N; i++) { if (m[i] > 1) sure++; if (m[i] > -1) all++; }
  const firm = all ? sure / all : 0;
  if (firm < 0.8) { const r = Math.max(1, Math.round(Math.max(E.w, E.h) / 128)); m = boxBlur(boxBlur(m, E.w, E.h, r), E.w, E.h, r); }
  for (let i = 0; i < N; i++) prob[i] = 1 / (1 + Math.exp(-m[i]));
  return { prob, firm, low: { data: new Float32Array(out.low_res_masks.data), dims: out.low_res_masks.dims.slice() } };
}
// promedio en una ventana (2r+1)² con imagen integral
function boxBlur(a, w, h, r) {
  const S = new Float64Array((w + 1) * (h + 1)), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += a[y * w + x]; S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1] + row; } }
  for (let y = 0; y < h; y++) { const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1); for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1); o[y * w + x] = (S[y1 * (w + 1) + x1] - S[y0 * (w + 1) + x1] - S[y1 * (w + 1) + x0] + S[y0 * (w + 1) + x0]) / ((y1 - y0) * (x1 - x0)); } }
  return o;
}
// Bordes finos: "filtro guiado" (la máscara sigue los bordes reales de la imagen en vez de quedar redondeada)
export function refineMask(src, w, h, prob) {
  const [c, cx] = canvas(w, h); cx.drawImage(src, 0, 0, w, h);
  const px = cx.getImageData(0, 0, w, h).data, N = w * h, I = new Float32Array(N);
  for (let i = 0, p = 0; i < N; i++, p += 4) I[i] = (px[p] * 0.299 + px[p + 1] * 0.587 + px[p + 2] * 0.114) / 255;
  const r = Math.max(1, Math.round(Math.max(w, h) / 320)), eps = 1e-2;
  const box = a => boxBlur(a, w, h, r);
  const mI = box(I), mP = box(prob), II = new Float32Array(N), IP = new Float32Array(N);
  for (let i = 0; i < N; i++) { II[i] = I[i] * I[i]; IP[i] = I[i] * prob[i]; }
  const mII = box(II), mIP = box(IP), A = new Float32Array(N), B = new Float32Array(N);
  for (let i = 0; i < N; i++) { const v = mII[i] - mI[i] * mI[i], cv = mIP[i] - mI[i] * mP[i]; A[i] = cv / (v + eps); B[i] = mP[i] - A[i] * mI[i]; }
  const mA = box(A), mB = box(B), out = new Uint8ClampedArray(N);
  for (let i = 0; i < N; i++) { const q = mA[i] * I[i] + mB[i], t = Math.min(1, Math.max(0, (q - 0.38) / 0.24)); out[i] = Math.round(t * t * (3 - 2 * t) * 255); }
  return out;
}
