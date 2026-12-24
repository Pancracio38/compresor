// Elegir a mano qué se queda: por piezas (Segment Anything, ver ai.js), por color o pintando.
// Cada marca busca SU pieza y solo suma o quita esa; el resto de la selección no se vuelve a calcular, así que un toque
// nuevo nunca deshace lo que ya estaba bien. En un GIF o un video, lo elegido se lleva al cuadro siguiente por parecido
// visual (los rasgos que saca el modelo de cada zona), un pedido al modelo le afina los bordes y, donde queda en duda, se
// pregunta por la pieza entera.
//
// S = la selección de un cuadro (nunca se modifica: cada marca devuelve otra).
//   E: el cuadro {w, h, k, emb} · W×H: el mapa (≤ 256) · f: de píxeles a mapa · L: el mapa, > 0 en lo que se queda
//   ov: lo exacto, por color o pintado, a tamaño completo (0 nada, 1 se quita … 255 se queda)
//   pz: las piezas verdes, para corregirlas · pts: los toques hechos · hues: los colores elegidos, para los otros cuadros
const FAR = -8;
export function start(E, all = false) {
  const W = Math.max(1, Math.round(E.w * E.k / 4)), H = Math.max(1, Math.round(E.h * E.k / 4));
  return { E, W, H, f: E.k / 4, L: new Float32Array(W * H).fill(all ? -FAR : FAR), ov: null, pz: [], pts: [], hues: [], all };
}
const cell = (S, p) => [Math.min(S.W - 1, Math.max(0, p.x * S.f | 0)), Math.min(S.H - 1, Math.max(0, p.y * S.f | 0))];
const on = (S, p) => { const [x, y] = cell(S, p); return S.L[y * S.W + x] > 0; };
const some = L => { for (let i = 0; i < L.length; i++) if (L[i] > 0) return true; return false; };

// ---- geometría sobre mapas de W×H ----
// las partes conectadas de m que contienen esos puntos (o lo más cercano a ≤ 3): c, cuántos puntos tienen y hasta dónde llegan
function blob(m, W, H, seeds) {
  const c = new Uint8Array(W * H), st = [], q = seeds[0];
  for (const [x0, y0] of seeds) {
    let j = y0 * W + x0;
    if (!m[j]) {
      let b = 1e9; j = -1;
      for (let y = Math.max(0, y0 - 3); y <= Math.min(H - 1, y0 + 3); y++) for (let x = Math.max(0, x0 - 3); x <= Math.min(W - 1, x0 + 3); x++) { const d = (x - x0) ** 2 + (y - y0) ** 2; if (m[y * W + x] && d < b) { b = d; j = y * W + x; } }
    }
    if (j >= 0 && !c[j]) { c[j] = 1; st.push(j); }
  }
  let a = 0, R = 0;
  while (st.length) {
    const i = st.pop(), x = i % W, y = (i - x) / W, d = (x - q[0]) ** 2 + (y - q[1]) ** 2; a++; if (d > R) R = d;
    for (let v = Math.max(0, y - 1); v <= Math.min(H - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(W - 1, x + 1); u++) { const j = v * W + u; if (m[j] && !c[j]) { c[j] = 1; st.push(j); } }
  }
  return a ? { c, a, R: Math.sqrt(R) } : null;
}
// distancia de q al punto más cercano que cumple hit (se busca en anillos)
function nearest(q, W, H, hit, max = W + H) {
  let best = Infinity;
  for (let r = 0; r <= max && r < best; r++) for (let y = Math.max(0, q[1] - r); y <= Math.min(H - 1, q[1] + r); y++) {
    const step = Math.abs(y - q[1]) === r ? 1 : 2 * r || 1;
    for (let x = q[0] - r; x <= q[0] + r; x += step) if (x >= 0 && x < W && hit(y * W + x)) best = Math.min(best, Math.hypot(x - q[0], y - q[1]));
  }
  return best;
}
const BOX = [[-1, -1], [0, -1], [1, -1], [-1, 0], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
const DISC = [[0, -2], [-2, -1], [-1, -1], [0, -1], [1, -1], [2, -1], [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0], [-2, 1], [-1, 1], [0, 1], [1, 1], [2, 1], [0, 2]];
function grow(m, W, H, K) {
  const o = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[y * W + x]) for (const [u, v] of K) { const a = x + u, b = y + v; if (a >= 0 && b >= 0 && a < W && b < H) o[b * W + a] = 1; }
  return o;
}
const not = m => m.map(v => v ? 0 : 1);
const pos = L => Uint8Array.from(L, v => v > 0 ? 1 : 0);
// recorre las partes conectadas donde m vale k; f recibe la lista de puntos de cada una
function parts(m, k, W, H, f) {
  const seen = new Uint8Array(m.length);
  for (let s = 0; s < m.length; s++) {
    if (m[s] !== k || seen[s]) continue;
    const g = [s]; seen[s] = 1;
    for (let n = 0; n < g.length; n++) { const i = g[n], x = i % W; for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < m.length && m[j] === k && !seen[j]) { seen[j] = 1; g.push(j); } }
    f(g);
  }
}
// después de sumar se cierran las rendijas entre piezas vecinas y los huecos chicos sin marca roja; después de quitar,
// se van los restos sueltos sin marca verde
function tidy(S, L, l) {
  const { W, H } = S, m = pos(L), mk = new Set(S.pts.filter(p => p.l !== l).map(p => p.q[1] * W + p.q[0]));
  if (l) { const cl = not(grow(not(grow(m, W, H, DISC)), W, H, DISC)); for (let i = 0; i < m.length; i++) if (cl[i] && !m[i]) { L[i] = Math.max(L[i], 1); m[i] = 1; } }
  parts(m, l ? 0 : 1, W, H, g => { if (g.length < (l ? 0.004 : 0.0015) * W * H && !g.some(i => mk.has(i))) for (const i of g) L[i] = l ? Math.max(L[i], 1) : Math.min(L[i], -1); });
  return L;
}
// promedio en una ventana (2r+1)² con imagen integral
function blur(a, w, h, r) {
  const T = new Float64Array((w + 1) * (h + 1)), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += a[y * w + x]; T[(y + 1) * (w + 1) + x + 1] = T[y * (w + 1) + x + 1] + row; } }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r) * (w + 1), y1 = Math.min(h, y + r + 1) * (w + 1), n = (y1 - y0) / (w + 1);
    for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1); o[y * w + x] = (T[y1 + x1] - T[y0 + x1] - T[y1 + x0] + T[y0 + x0]) / (n * (x1 - x0)); }
  }
  return o;
}

// ---- por piezas ----
const slice = (S, m, k) => { const o = new Float32Array(S.W * S.H); for (let y = 0; y < S.H; y++) o.set(m.subarray(k * 65536 + y * 256, k * 65536 + y * 256 + S.W), y * S.W); return o; };
const pad = (S, M) => { const o = new Float32Array(65536).fill(FAR); for (let y = 0; y < S.H; y++) o.set(M.subarray(y * S.W, (y + 1) * S.W), y * 256); return o; };
// qué tan segura está la máscara (1 = bordes claros). En zonas lisas (un cielo, una pared) duda y deja una trama: se alisa
const sure = M => { let a = 0, b = 0; for (let i = 0; i < M.length; i++) { if (M[i] > 1) a++; if (M[i] > -1) b++; } return a / Math.max(1, b); };
const calm = (S, M) => { const st = sure(M); return { M: st < 0.8 ? blur(blur(M, S.W, S.H, 2), S.W, S.H, 2) : M, st }; };
// lo que cambiaría M al sumar (o quitar) en la zona conectada a esos puntos
function change(S, M, l, seeds, has, neg = false) {
  const ch = new Uint8Array(M.length), L = S.L;
  for (let i = 0; i < ch.length; i++) ch[i] = (neg ? L[i] > 0 && M[i] <= 0 : M[i] > 0 && (!has || (l ? L[i] <= 0 : L[i] > 0))) ? 1 : 0;
  return blob(ch, S.W, S.H, seeds);
}
const toOpp = (S, p, l) => S.pts.filter(o => o.l !== l).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y)).slice(0, 4);
// Candidatas de un toque: los tamaños que propone el modelo, la misma pieza sin lo que tiene marcas contrarias, y la
// pieza verde vecina corregida con el punto nuevo
async function candidates(ai, S, p, q, l, has) {
  const out = [], at = { x: p.x, y: p.y, l: 1 };
  const add = (m, k, iou) => { const { M, st } = calm(S, slice(S, m, k)), b = change(S, M, l, [q], has); if (b && b.a >= 4) out.push({ M, st, iou, ...b }); };
  const r = await ai.samMasks(S.E, [at]); for (let k = 0; k < 4; k++) add(r.m, k, r.iou[k]);
  const op = toOpp(S, p, l);
  if (op.length) { const n = await ai.samMasks(S.E, [at, ...op.map(o => ({ x: o.x, y: o.y, l: 0 }))]); add(n.m, 0, n.iou[0]); }
  let pz = null, best = 12;
  for (const z of S.pz) { const d = nearest(q, S.W, S.H, i => z.m[i], 12); if (d < best) { best = d; pz = z; } }
  if (pz) {
    const pts = [...pz.pts, { x: p.x, y: p.y, l }], n = await ai.samMasks(S.E, pts, pz.low), M = slice(S, n.m, 0), b = change(S, M, l, [q], has, !l);
    if (b && b.a >= 4) out.push({ M: l ? M : M.map(v => -v), st: sure(M), iou: n.iou[0], pz, pts, low: n.m.slice(0, 65536), ...b });
  }
  return out;
}
// La distancia del toque al borde de lo ya elegido dice qué tamaño esperar: en medio de algo grande, una pieza grande;
// pegado al borde, un arreglo chico. Si ninguna convence, se cambia solo un pedacito alrededor del toque.
async function tap(ai, S, p, l) {
  const { W, H, L } = S, q = cell(S, p), has = some(L), me = L[q[1] * W + q[0]] > 0;
  let d = has ? nearest(q, W, H, i => L[i] > 0 !== me) : null; if (d === Infinity) d = null;
  const op = S.pts.filter(o => o.l !== l).map(o => o.q), bad = [];
  let win = null;
  for (const c of await candidates(ai, S, p, q, l, has)) {
    if (c.a > W * H * (l ? 0.75 : 0.95)) continue;
    if (op.some(o => c.c[o[1] * W + o[0]])) { bad.push(c); continue; }   // taparía una marca contraria
    c.s = c.iou + 0.35 * c.st + (d === null ? 0.09 : 0.05) * Math.log(c.a) - (d === null ? 0 : 0.5 * Math.max(0, Math.log(c.R / (4 * Math.max(1, d)))));
    if (!win || c.s > win.s) win = c;
  }
  if (!win || (d !== null && win.s < 1.15)) {
    const ref = win || bad.sort((a, b) => a.a - b.a)[0], r = Math.max(2, Math.min(9, 0.5 * Math.min(99, ...op.map(o => Math.hypot(o[0] - q[0], o[1] - q[1]))), (d || 4) * 1.5 + 1));
    const M = new Float32Array(W * H), c = new Uint8Array(W * H);
    for (let i = 0; i < M.length; i++) { M[i] = r - Math.hypot(i % W - q[0], (i / W | 0) - q[1]); c[i] = M[i] >= 0 ? 1 : 0; }
    win = { M, c };
    if (ref) { const b = blob(c.map((v, i) => v & ref.c[i]), W, H, [q]); if (b && b.a > 6) win = { M: M.map((v, i) => Math.min(v, ref.M[i])), c: b.c }; }
  }
  return put(S, win, [{ x: p.x, y: p.y, l, q }], l);
}
// suma o quita la pieza elegida, y nada más
function put(S, c, pts, l) {
  const { W, H } = S, dl = grow(c.c, W, H, BOX), L = S.L.slice(), N = { ...S, L, pts: [...S.pts, ...pts], pz: S.pz.slice(), ov: clearOv(S, dl) };
  for (let i = 0; i < L.length; i++) if (dl[i]) L[i] = l ? Math.max(L[i], c.M[i]) : Math.min(L[i], -c.M[i]);
  if (c.pz) N.pz[N.pz.indexOf(c.pz)] = { pts: c.pts, low: c.low, m: l ? c.pz.m.map((v, i) => v || c.low[(i / W | 0) * 256 + i % W] > 0 ? 1 : 0) : c.pz.m };
  else if (l) N.pz.push({ pts: pts.map(p => ({ x: p.x, y: p.y, l: 1 })), low: pad(S, c.M), m: pos(c.M) });
  tidy(N, L, l);
  return N;
}
// una pieza nueva manda sobre lo exacto que hubiera ahí
function clearOv(S, dl) {
  if (!S.ov) return null;
  const { w, h } = S.E, o = S.ov.slice();
  for (let y = 0, i = 0; y < h; y++) { const v = Math.min(S.H - 1, y * S.f | 0) * S.W; for (let x = 0; x < w; x++, i++) if (o[i] && dl[v + Math.min(S.W - 1, x * S.f | 0)]) o[i] = 0; }
  return o;
}
// Pasar el dedo por encima: primero un pedido con todos los puntos del trazo; los que falten, uno por uno
const spread = (P, n) => P.length <= n ? P : Array.from({ length: n }, (_, i) => P[Math.round(i * (P.length - 1) / (n - 1))]);
async function sweep(ai, S, P, l) {
  let Q = spread(P, 7).filter(p => on(S, p) !== !!l);
  if (Q.length > 1) {
    const { W, H } = S, qs = Q.map(p => cell(S, p)), op = toOpp(S, Q[Q.length >> 1], l), oq = op.map(o => o.q), has = some(S.L);
    const r = await ai.samMasks(S.E, [...Q.map(p => ({ x: p.x, y: p.y, l: 1 })), ...op.map(o => ({ x: o.x, y: o.y, l: 0 }))]);
    let win = null;
    for (let k = 0; k < 4; k++) {
      const { M, st } = calm(S, slice(S, r.m, k)), b = change(S, M, l, qs, has); if (!b || b.a > W * H * 0.75 || oq.some(o => b.c[o[1] * W + o[0]])) continue;
      const cov = qs.filter(o => b.c[o[1] * W + o[0]]).length / qs.length, s = r.iou[k] + 0.35 * st + 0.06 * Math.log(b.a) + 0.3 * cov;
      if (cov >= 0.6 && s > 1.45 && (!win || s > win.s)) win = { M, c: b.c, s };
    }
    if (win) S = put(S, win, Q.map((p, i) => ({ x: p.x, y: p.y, l, q: qs[i] })).filter(p => win.c[p.q[1] * W + p.q[0]]), l);
  }
  for (const p of spread(Q.filter(p => on(S, p) !== !!l), 4)) if (on(S, p) !== !!l) S = await tap(ai, S, p, l);
  return S;
}

// ---- exacto: por color o pintando ----
// anota en ov y en el mapa una zona exacta (z: 1 en lo que entra; soft: cuánto queda de los píxeles del borde, 1–255)
function paint(S, z, l, soft) {
  const { w, h } = S.E, { W, H } = S, ov = S.ov ? S.ov.slice() : new Uint8Array(w * h), n = new Uint16Array(W * H), a = new Uint16Array(W * H), L = S.L.slice();
  for (let y = 0, i = 0; y < h; y++) {
    const v = Math.min(H - 1, y * S.f | 0) * W;
    for (let x = 0; x < w; x++, i++) { const j = v + Math.min(W - 1, x * S.f | 0); n[j]++; if (z[i]) { a[j]++; ov[i] = l ? 255 : 1; } else if (soft && soft[i] && ov[i] !== 1) ov[i] = soft[i]; }
  }
  for (let i = 0; i < L.length; i++) if (a[i] * 2 >= n[i] && n[i]) L[i] = l ? Math.max(L[i], 3) : Math.min(L[i], -3);
  return { ...S, L, ov };
}
// Diferencia de color (0–255) parecida a como la nota el ojo
const far = (d, p, R, G, B) => { const m = (d[p] + R) / 2, r = d[p] - R, g = d[p + 1] - G, b = d[p + 2] - B; return Math.sqrt((2 + m / 256) * r * r + 4 * g * g + (2 + (255 - m) / 256) * b * b) / 3; };
const TOL = 90;
// el color de un toque: el del medio de los 25 píxeles de alrededor (así un punto de ruido no engaña)
function hueAt(px, w, h, x, y) {
  const c = [[], [], []]; x = Math.max(0, Math.min(w - 1, x | 0)); y = Math.max(0, Math.min(h - 1, y | 0));
  for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u++) for (let k = 0; k < 3; k++) c[k].push(px[(v * w + u) * 4 + k]);
  return c.map(a => a.sort((p, q) => p - q)[a.length >> 1]);
}
// Para cada píxel, cuánta diferencia de color hay que aceptar para llegar hasta él desde el toque sin saltar.
// soft: el color de referencia se va adaptando por el camino, así un degradado entra entero
function reach(px, w, h, x, y, C, soft) {
  const N = w * h, D = new Uint8Array(N).fill(255), nx = new Int32Array(N), head = new Int32Array(TOL + 1).fill(-1), s = Math.max(0, Math.min(h - 1, y | 0)) * w + Math.max(0, Math.min(w - 1, x | 0)), Q = soft && new Float32Array(N * 3);
  D[s] = 0; nx[s] = -1; head[0] = s; if (soft) Q.set(C, s * 3);
  const go = (i, j, t) => {
    if (D[j] !== 255) return;
    let d = far(px, j * 4, C[0], C[1], C[2]); if (soft) d = Math.max(d * 0.35, far(px, j * 4, Q[i * 3], Q[i * 3 + 1], Q[i * 3 + 2]));
    d = Math.max(t, Math.ceil(d)); if (d > TOL) return;
    D[j] = d; nx[j] = head[d]; head[d] = j;
    if (soft) for (let k = 0; k < 3; k++) Q[j * 3 + k] = Q[i * 3 + k] + (px[j * 4 + k] - Q[i * 3 + k]) * 0.05;
  };
  for (let t = 0; t <= TOL; t++) while (head[t] >= 0) { const i = head[t], u = i % w; head[t] = nx[i]; if (u > 0) go(i, i - 1, t); if (u < w - 1) go(i, i + 1, t); if (i >= w) go(i, i - w, t); if (i < N - w) go(i, i + w, t); }
  return D;
}
// Hasta dónde llegar solo: lo más lejos posible antes de que la zona se desborde de golpe a otra cosa
function autoTol(D) {
  const n = new Uint32Array(TOL + 3), A = []; for (let i = 0; i < D.length; i++) if (D[i] <= TOL) n[D[i]]++;
  for (let t = 0, a = 0; t <= TOL; t++) A.push(a += n[t]);
  const N = D.length; let leak = 46;
  for (let t = 8; t < 46; t++) if (A[t + 1] - A[t - 1] > Math.max(0.22 * A[t - 1], 0.004 * N)) { leak = t; break; }
  let best = 8, br = Infinity;
  for (let t = 8; t < leak; t++) { const g = (A[Math.min(TOL, t + 2)] - A[t - 2]) / A[t]; if (g <= br * 1.02) { br = Math.min(br, g); best = t; } }
  return Math.max(6, Math.min(best, leak - 2));
}
// Lo mismo, comprobando que el borde de la zona caiga sobre bordes de la imagen (f: qué parte cae, para cada tolerancia).
// Si no cae, la zona se cortó en medio de un degradado: se sigue hasta donde sí
function bestTol(px, w, h, D) {
  const cn = new Float64Array(TOL + 2), su = new Float64Array(TOL + 2), ar = new Float64Array(TOL + 2), f = [], A = []; let t = autoTol(D), m = 0, a = 0, b = 0, c = 0;
  const pair = (i, j, d) => { const p = D[i], q = D[j]; if (p === q) return; const lo = Math.min(p, q), hi = Math.min(TOL + 1, Math.max(p, q)); if (lo >= hi) return; const o = (j + 2 * d) * 4, v = Math.min(1, far(px, (i - 2 * d) * 4, px[o], px[o + 1], px[o + 2]) / 20); cn[lo]++; cn[hi]--; su[lo] += v; su[hi] -= v; };
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { if (D[i] <= TOL) ar[D[i]]++; if (x > 2 && x < w - 4 && y > 2 && y < h - 4) { pair(i, i + 1, 1); pair(i, i + w, w); } }
  for (let k = 0; k <= TOL; k++) { a += cn[k]; b += su[k]; c += ar[k]; f.push(a ? b / a : 0); A.push(c / (w * h)); }
  if (f[t] < 0.5) {
    for (let k = t + 1; k <= 60; k++) if (A[k] < 0.97) m = Math.max(m, f[k]);
    if (m > f[t] + 0.15) for (let k = t + 1; k <= 60; k++) if (A[k] < 0.97 && f[k] >= m * 0.9) { t = k; break; }
  }
  return { t, f: f[t] };
}
// la zona de un color desde un toque. tol: null = automática
function hueZone(S, px, p, tol) {
  const { w, h } = S.E, id = (p.x | 0) + ',' + (p.y | 0);
  if (!S.E.hue || S.E.hue.id !== id) {   // al mover «Parecido» no se recorre otra vez
    // se prueba con el color tal cual y adaptándose: vale el que mejor calce con los bordes de la imagen
    const C = hueAt(px, w, h, p.x, p.y), A = reach(px, w, h, p.x, p.y, C), B = reach(px, w, h, p.x, p.y, C, true), a = bestTol(px, w, h, A), b = bestTol(px, w, h, B), soft = b.f > a.f * 1.05;
    S.E.hue = { id, C, D: soft ? B : A, auto: soft ? b.t : a.t };
  }
  const { C, D, auto } = S.E.hue, q = tol == null ? auto : tol;
  return { C, tol: q, z: specks(D.map(v => v <= q ? 1 : 0), w, h) };
}
// los puntitos sueltos dentro de la zona (ruido de la compresión) entran también
function specks(z, w, h) { const lim = Math.max(12, w * h * 0.00012); parts(z, 0, w, h, g => { if (g.length < lim) for (const i of g) z[i] = 1; }); return z; }
// Los tonos de una zona (un degradado tiene varios): los que alcanzan para cubrirla con esa tolerancia
function shades(z, px, C, tol) {
  const n = new Map(), out = [C]; let all = 0;
  for (let i = 0; i < z.length; i += 2) if (z[i]) { const p = i * 4, k = (px[p] >> 3) << 10 | (px[p + 1] >> 3) << 5 | px[p + 2] >> 3; n.set(k, (n.get(k) || 0) + 1); all++; }
  for (const [k, c] of [...n].sort((a, b) => b[1] - a[1])) {
    if (out.length > 23 || c < all * 0.001) break;
    const q = [(k >> 10) * 8 + 4, (k >> 5 & 31) * 8 + 4, (k & 31) * 8 + 4]; if (out.every(o => far(q, 0, o[0], o[1], o[2]) > tol * 0.8)) out.push(q);
  }
  return out;
}
const hit = (px, p, pal, tol) => { for (const c of pal) if (far(px, p, c[0], c[1], c[2]) <= tol) return true; return false; };
// Los píxeles pegados a un fondo que se quita son mezcla de los dos colores: se quedan en proporción, sin dejar un filo del fondo
function edge(z, px, w, h) {
  const o = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (z[i] || !((x && z[i - 1]) || (x < w - 1 && z[i + 1]) || (y && z[i - w]) || (y < h - 1 && z[i + w]))) continue;
    const y0 = Math.max(0, y - 2), y1 = Math.min(h - 1, y + 2), x0 = Math.max(0, x - 2), x1 = Math.min(w - 1, x + 2); let R = 0, G = 0, B = 0, n = 0, m = 1;
    for (let v = y0; v <= y1; v++) for (let u = x0; u <= x1; u++) if (z[v * w + u]) { const p = (v * w + u) * 4; R += px[p]; G += px[p + 1]; B += px[p + 2]; n++; }
    R /= n; G /= n; B /= n;   // el color del fondo justo ahí
    for (let v = y0; v <= y1; v++) for (let u = x0; u <= x1; u++) { const d = far(px, (v * w + u) * 4, R, G, B); if (d > m) m = d; }
    o[i] = Math.max(2, Math.min(255, Math.round(255 * far(px, i * 4, R, G, B) / m)));
  }
  return o;
}
// lo pintado con el pincel. P: el trazo en píxeles; r: radio
function brush(S, P, r) {
  const { w, h } = S.E, c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
  x.lineCap = x.lineJoin = 'round'; x.lineWidth = Math.max(2, r * 2); x.beginPath(); x.moveTo(P[0].x, P[0].y); for (const p of P) x.lineTo(p.x, p.y); if (P.length === 1) x.lineTo(P[0].x + 0.01, P[0].y); x.stroke();
  const d = x.getImageData(0, 0, w, h).data, z = new Uint8Array(w * h); for (let i = 0; i < z.length; i++) z[i] = d[i * 4 + 3] > 127 ? 1 : 0;
  return z;
}

// La selección que ya se ve en una máscara hecha antes (alfa de w×h): lo que después no se toque queda exactamente así
export function from(E, al, w, h) {
  const S = start(E), { W, H, L, f } = S, n = new Uint16Array(W * H), a = new Float32Array(W * H), ov = new Uint8Array(E.w * E.h);
  for (let y = 0, i = 0; y < E.h; y++) {
    const v = Math.max(0, Math.min(h - 1, (y + 0.5) * h / E.h - 0.5)), y0 = v | 0, y1 = Math.min(h - 1, y0 + 1), b = v - y0, r = Math.min(H - 1, y * f | 0) * W;
    for (let x = 0; x < E.w; x++, i++) {
      const u = Math.max(0, Math.min(w - 1, (x + 0.5) * w / E.w - 0.5)), x0 = u | 0, x1 = Math.min(w - 1, x0 + 1), c = u - x0, j = r + Math.min(W - 1, x * f | 0);
      const q = (al[y0 * w + x0] * (1 - c) + al[y0 * w + x1] * c) * (1 - b) + (al[y1 * w + x0] * (1 - c) + al[y1 * w + x1] * c) * b;
      ov[i] = 1 + Math.round(q * 254 / 255); n[j]++; a[j] += q;
    }
  }
  for (let j = 0; j < L.length; j++) L[j] = n[j] ? (a[j] / n[j] / 255 - 0.5) * 12 : FAR;
  return { ...S, ov, pz: whole(S, L, pad(S, L), guide(L.map(v => v / 12 + 0.5), W, H, f)) };
}
// todo lo elegido como una sola pieza, para que un toque pueda corregirla
const whole = (S, L, low, pts) => pts.some(p => p.l) ? [{ pts, low, m: pos(L) }] : [];

// ---- agregar una marca ----
// m: {t: 'ia' | 'color' | 'pinta', l: 1 se queda, 0 se quita; pts: [{x, y}] en píxeles; r, stroke, tol}. px: los píxeles del cuadro.
// Si lo primero que se marca es algo que se quita, lo demás se queda.
export async function add(ai, S, m, px) {
  const { w, h } = S.E, l = m.l ? 1 : 0, P = m.pts.filter(p => p.x >= 0 && p.y >= 0 && p.x < w && p.y < h);
  if (!P.length) return S;
  if (!S.n && !l) S = start(S.E, true);
  let N;
  if (m.t === 'color') {
    const { C, tol, z } = hueZone(S, px, P[0], m.tol);
    const pal = shades(z, px, C, tol);
    N = paint(S, z, l, l ? null : edge(z, px, w, h));
    N.hues = [...S.hues, { pal, tol, l, z, own: alone(z, px, pal, tol) }]; N.tol = tol;
  } else if (m.t === 'pinta') N = paint(S, brush(S, P, m.r), l);
  else N = m.stroke ? await sweep(ai, S, P, l) : await tap(ai, S, P[0], l);
  return { ...N, n: (S.n || 0) + 1 };
}
// ¿ese color solo está en la zona elegida? (un fondo liso): entonces en los otros cuadros vale para toda la imagen
function alone(z, px, pal, tol) { let a = 0, b = 0; for (let i = 0; i < z.length; i += 3) if (hit(px, i * 4, pal, tol)) { b++; if (z[i]) a++; } return a > b * 0.97; }

// ---- la máscara final ----
// alfa (0–255) de w×h para la imagen img (RGBA de w×h). Los bordes siguen los de la imagen ("filtro guiado"): las cuentas
// se hacen al tamaño de trabajo y se aplican a los píxeles de verdad, así una foto grande sale con el borde nítido
export function alpha(S, small, img, w, h) {
  const { w: sw, h: sh } = S.E, N = sw * sh, I = new Float32Array(N), P = new Float32Array(N), { W, H, L, f } = S;
  for (let y = 0, i = 0; y < sh; y++) {
    const v = Math.max(0, Math.min(H - 1, (y + 0.5) * f - 0.5)), y0 = v | 0, y1 = Math.min(H - 1, y0 + 1), b = v - y0;
    for (let x = 0; x < sw; x++, i++) {
      const u = Math.max(0, Math.min(W - 1, (x + 0.5) * f - 0.5)), x0 = u | 0, x1 = Math.min(W - 1, x0 + 1), a = u - x0;
      P[i] = 1 / (1 + Math.exp(-((L[y0 * W + x0] * (1 - a) + L[y0 * W + x1] * a) * (1 - b) + (L[y1 * W + x0] * (1 - a) + L[y1 * W + x1] * a) * b)));
      I[i] = (small[i * 4] * 0.299 + small[i * 4 + 1] * 0.587 + small[i * 4 + 2] * 0.114) / 255;
    }
  }
  const r = Math.max(1, Math.round(Math.max(sw, sh) / 320)), box = a => blur(a, sw, sh, r), II = I.map(v => v * v), IP = I.map((v, i) => v * P[i]);
  const mI = box(I), mP = box(P), mII = box(II), mIP = box(IP), A = new Float32Array(N), B = new Float32Array(N);
  for (let i = 0; i < N; i++) { A[i] = (mIP[i] - mI[i] * mP[i]) / (mII[i] - mI[i] * mI[i] + 1e-2); B[i] = mP[i] - A[i] * mI[i]; }
  const mA = box(A), mB = box(B), out = new Uint8ClampedArray(w * h), sx = sw / w, sy = sh / h, same = w === sw && h === sh, ov = S.ov;
  for (let y = 0, i = 0; y < h; y++) {
    const v = Math.max(0, Math.min(sh - 1, (y + 0.5) * sy - 0.5)), y0 = (v | 0) * sw, y1 = Math.min(sh - 1, (v | 0) + 1) * sw, b = v - (v | 0);
    for (let x = 0; x < w; x++, i++) {
      const u = Math.max(0, Math.min(sw - 1, (x + 0.5) * sx - 0.5)), x0 = u | 0, x1 = Math.min(sw - 1, x0 + 1), a = u - x0, g = (img[i * 4] * 0.299 + img[i * 4 + 1] * 0.587 + img[i * 4 + 2] * 0.114) / 255;
      const p = (1 - a) * (1 - b), q = a * (1 - b), s = (1 - a) * b, e = a * b, i0 = y0 + x0, i1 = y0 + x1, i2 = y1 + x0, i3 = y1 + x1;
      const v0 = same ? mA[i] * g + mB[i] : (mA[i0] * p + mA[i1] * q + mA[i2] * s + mA[i3] * e) * g + mB[i0] * p + mB[i1] * q + mB[i2] * s + mB[i3] * e;
      const t = Math.min(1, Math.max(0, (v0 - 0.38) / 0.24)), n = t * t * (3 - 2 * t) * 255, o = j => ov[j] ? (ov[j] - 1) * 255 / 254 : n;
      out[i] = !ov ? n : same ? o(i) : o(i0) * p + o(i1) * q + o(i2) * s + o(i3) * e;   // lo exacto manda
    }
  }
  return out;
}

// ---- seguir lo elegido en otro cuadro ----
// El modelo describe cada celda (1/64 del lado) con 256 números; las 64 direcciones principales alcanzan para comparar.
const DIM = 64, dims = E => [Math.max(1, Math.round(E.w * E.k / 16)), Math.max(1, Math.round(E.h * E.k / 16))];
export function basis(E) {
  const [w, h] = dims(E), e = E.emb.data, C = new Float64Array(65536), v = new Float64Array(256);
  for (let y = 0; y < h; y++) for (let x = y & 1; x < w; x += 2) { for (let k = 0; k < 256; k++) v[k] = e[k * 4096 + y * 64 + x]; for (let a = 0; a < 256; a++) { const q = v[a], o = a * 256; for (let b = 0; b <= a; b++) C[o + b] += q * v[b]; } }
  for (let a = 0; a < 256; a++) for (let b = 0; b < a; b++) C[b * 256 + a] = C[a * 256 + b];
  let Q = new Float64Array(DIM * 256), s = 7; for (let i = 0; i < Q.length; i++) { s = (s * 16807) % 2147483647; Q[i] = s / 2147483647 - 0.5; }
  for (let it = 0; it < 8; it++) {
    const Z = new Float64Array(DIM * 256);
    for (let r = 0; r < DIM; r++) for (let a = 0; a < 256; a++) { let t = 0; const o = a * 256, q = r * 256; for (let b = 0; b < 256; b++) t += C[o + b] * Q[q + b]; Z[r * 256 + a] = t; }
    for (let r = 0; r < DIM; r++) {   // ortogonales entre sí
      const o = r * 256;
      for (let p = 0; p < r; p++) { let t = 0; const u = p * 256; for (let a = 0; a < 256; a++) t += Z[o + a] * Z[u + a]; for (let a = 0; a < 256; a++) Z[o + a] -= t * Z[u + a]; }
      let n = 0; for (let a = 0; a < 256; a++) n += Z[o + a] ** 2; n = 1 / (Math.sqrt(n) || 1); for (let a = 0; a < 256; a++) Z[o + a] *= n;
    }
    Q = Z;
  }
  return Float32Array.from(Q);
}
export function feats(E, B) {
  const [w, h] = dims(E), e = E.emb.data, f = new Float32Array(w * h * DIM), v = new Float32Array(256);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += DIM) {
    for (let k = 0; k < 256; k++) v[k] = e[k * 4096 + y * 64 + x];
    let n = 0; for (let r = 0; r < DIM; r++) { let t = 0; const o = r * 256; for (let k = 0; k < 256; k++) t += B[o + k] * v[k]; f[i + r] = t; n += t * t; }
    n = 1 / (Math.sqrt(n) || 1); for (let r = 0; r < DIM; r++) f[i + r] *= n;
  }
  return { f, w, h };
}
// cuánto de cada celda se queda (0–1)
export function labels(S) {
  const [w, h] = dims(S.E), P = new Float32Array(w * h), n = new Float32Array(w * h);
  for (let y = 0; y < S.H; y++) for (let x = 0; x < S.W; x++) { const j = Math.min(h - 1, y * h / S.H | 0) * w + Math.min(w - 1, x * w / S.W | 0); n[j]++; if (S.L[y * S.W + x] > 0) P[j]++; }
  return P.map((v, i) => v / Math.max(1, n[i]));
}
// qué celdas cambió una corrección: P con ella, Q antes de ella
export const changed = (P, Q) => P.map((v, i) => Math.abs(v - Q[i]) > 0.5 ? 1 : 0);
// cada celda del cuadro nuevo toma lo que decían las 8 más parecidas de los cuadros de referencia, cerca de su lugar.
// w: las celdas que se corrigieron a mano en ese cuadro. Si justo a esas se parece más, ese cuadro lleva ventaja: cuando
// otro dice lo contrario manda la corrección, pero solo en ese pedazo
const FIX = 0.15;
function carry(refs, F, R = 11) {
  const { f, w, h } = F, P = new Float32Array(w * h), K = 8, top = refs.map(() => ({ s: new Float32Array(K), l: new Float32Array(K), c: new Float32Array(K) }));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * DIM; let best = -2, a = 0, b = 0;
    refs.forEach(({ F: { f: g }, P: lab, w: fix }, r) => {
      const { s: bs, l: bl, c: bc } = top[r]; bs.fill(-2);
      for (let v = Math.max(0, y - R); v <= Math.min(h - 1, y + R); v++) for (let u = Math.max(0, x - R); u <= Math.min(w - 1, x + R); u++) {
        const c = v * w + u, q = c * DIM; let s = 0;
        for (let k = 0; k < DIM; k += 4) s += f[o + k] * g[q + k] + f[o + k + 1] * g[q + k + 1] + f[o + k + 2] * g[q + k + 2] + f[o + k + 3] * g[q + k + 3];
        if (s > bs[K - 1]) { let i = K - 1; while (i > 0 && bs[i - 1] < s) { bs[i] = bs[i - 1]; bl[i] = bl[i - 1]; bc[i] = bc[i - 1]; i--; } bs[i] = s; bl[i] = lab[c]; bc[i] = fix ? fix[c] : 0; }
      }
      if (fix) { let p = 0, q = 0; for (let i = 0; i < K && bs[i] > -2; i++) { const e = Math.exp((bs[i] - bs[0]) * 40); p += e * bc[i]; q += e; } p = FIX * p / q; for (let i = 0; i < K && bs[i] > -2; i++) bs[i] += p; }
      if (bs[0] > best) best = bs[0];
    });
    // las 8 mejores entre todos
    const all = top.flatMap(t => Array.from(t.s, (s, i) => [s, t.l[i]])).filter(t => t[0] > -2).sort((p, q) => q[0] - p[0]).slice(0, K);
    for (const [s, l] of all) { const q = Math.exp((s - best) * 10); a += q * l; b += q; }
    P[y * w + x] = a / b;
  }
  return P;
}
// distancia de cada punto al más cercano donde m vale 0
function dist(m, W, H) {
  const D = new Float32Array(W * H), S5 = [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.4], [1, -1, 1.4], [-2, -1, 2.1969], [2, -1, 2.1969], [-1, -2, 2.1969], [1, -2, 2.1969]];
  for (let i = 0; i < D.length; i++) D[i] = m[i] ? 1e4 : 0;
  for (const sg of [1, -1]) for (let k = 0; k < D.length; k++) { const i = sg > 0 ? k : D.length - 1 - k; if (!D[i]) continue; const x = i % W, y = (i - x) / W; for (const [u, v, c] of S5) { const a = x + u * sg, b = y + v * sg; if (a >= 0 && a < W && b >= 0 && b < H) { const d = D[b * W + a] + c; if (d < D[i]) D[i] = d; } } }
  return D;
}
// puntos seguros para el modelo: adentro, bien repartidos, y afuera cerca del borde
function guide(P, W, H, f) {
  const out = [], pick = (D, n, min, gap, l) => {
    for (let k = 0; k < n; k++) {
      let b = min, j = -1; for (let i = 0; i < D.length; i++) if (D[i] >= b && D[i] < 1e4 && (j < 0 || D[i] > b)) { b = D[i]; j = i; }
      if (j < 0) return; const x = j % W, y = (j - x) / W, g = gap(b); out.push({ x: (x + 0.5) / f, y: (y + 0.5) / f, l });
      for (let i = 0; i < D.length; i++) if (Math.hypot(i % W - x, (i / W | 0) - y) <= g) D[i] = 0;
    }
  };
  pick(dist(P.map(v => v > 0.8 ? 1 : 0), W, H), 8, 2, d => Math.max(12, d * 1.6), 1);
  const near = dist(P.map(v => v > 0.5 ? 0 : 1), W, H);
  pick(dist(P.map((v, i) => v < 0.1 && near[i] <= 12 ? 1 : 0), W, H), 6, 3, () => 22, 0);
  return out;
}
// Una parte que venía del cuadro anterior y el modelo dejó afuera (una pierna, una mano) se busca aparte; si no la
// encuentra, queda la forma aproximada
async function regain(ai, S, L, P, lo) {
  const { W, H, f } = S, miss = L.map((v, i) => v <= 0 && P[i] > 0.5 ? 1 : 0), D = dist(miss, W, H), lost = [];
  parts(miss, 1, W, H, g => { let c = g[0]; for (const i of g) if (D[i] > D[c]) c = i; if (g.length > 0.0012 * W * H && D[c] >= 2.5) lost.push([g, c]); });
  for (const [g, c] of lost.sort((a, b) => b[0].length - a[0].length).slice(0, 3)) {
    const x = c % W, y = (c - x) / W, r = await ai.samMasks(S.E, [{ x: (x + 0.5) / f, y: (y + 0.5) / f, l: 1 }]), G = new Uint8Array(W * H); for (const i of g) G[i] = 1;
    let win = null;
    for (let k = 0; k < 4; k++) {
      const M = slice(S, r.m, k), b = blob(M.map((v, i) => v > 0 && L[i] <= 0 ? 1 : 0), W, H, [[x, y]]); if (!b) continue;
      let n = 0; for (const i of g) n += b.c[i]; const s = n / (b.a + g.length - n);
      if (s > 0.45 && (!win || s > win.s)) win = { M, c: b.c, s };
    }
    if (win) for (let i = 0; i < L.length; i++) if (win.c[i]) L[i] = Math.max(L[i], win.M[i]);
    for (const i of g) if (!win || P[i] > 0.7) L[i] = Math.max(L[i], 2 * lo[i]);
  }
}
// Lo que se trajo (C, por celdas) tiene que poder explicarse con piezas enteras. Donde la máscara duda (una mancha, no la
// línea del borde) o donde le falta algo que venía elegido, se le pregunta al modelo qué pieza hay justo ahí y entra la que
// mejor lo explica: una pierna fina y en movimiento no se ve clara celda por celda, pero entera sí. Si casi nada de la
// pieza venía elegido, sale. Son a lo más 3 preguntas por cuadro
const DOUBT = 1.5;
async function settle(ai, S, L, C, P) {
  const { W, H, f } = S, [w, h] = dims(S.E), m = pos(L), N = new Float32Array(w * h), V = new Float32Array(w * h), at = new Int32Array(W * H), seen = new Uint8Array(W * H), asked = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) N[at[i] = Math.min(h - 1, y * h / H | 0) * w + Math.min(w - 1, x * w / W | 0)]++;
  for (let i = 0; i < m.length; i++) if (m[i]) V[at[i]] += 1 / N[at[i]];   // cuánto de cada celda tiene la máscara
  const near = (i, r, W, H, go) => { const x = i % W, y = (i - x) / W; for (let v = Math.max(0, y - r); v <= Math.min(H - 1, y + r); v++) for (let u = Math.max(0, x - r); u <= Math.min(W - 1, x + r); u++) go(v * W + u, Math.hypot(u - x, v - y)); };
  // el centro de la mancha dudosa más grande
  const doubt = () => {
    const D = dist(L.map((v, i) => Math.abs(v) < DOUBT && !seen[i] ? 1 : 0), W, H); let g0 = null, p = -1;
    parts(Uint8Array.from(D, v => v >= 2 ? 1 : 0), 1, W, H, g => { if (g.length >= 20 && (!g0 || g.length > g0.length)) g0 = g; });
    for (const i of g0 || []) { if (p < 0 || D[i] > D[p]) p = i; near(i, 2, W, H, j => { seen[j] = 1; }); }
    return p;
  };
  // el punto más seguro de las celdas donde más falta de lo que venía
  const lack = () => {
    for (;;) {
      let b = 0.14, j = -1, p = -1, q = 0, all = 0;
      for (let c = 0; c < C.length; c++) if (!asked[c]) { let e = 0, n = 0; near(c, 1, w, h, d => { e += C[d] - V[d]; n++; }); if (e / n > b) { b = e / n; j = c; } }
      if (j < 0) return -1;
      near(j, 2, w, h, c => { asked[c] = 1; });
      // cuánto se podría arreglar ahí como mucho: si es poco, ni se pregunta
      const g = [j], got = new Set(g); for (const c of g) { all += (C[c] - V[c]) ** 2; near(c, 1, w, h, (d, r) => { if (r <= 1 && !got.has(d) && C[d] - V[d] > 0.08) { got.add(d); g.push(d); } }); }
      if (all < 1) continue;
      const by = new Map(); near(j, 1, w, h, (c, r) => by.set(c, r)); for (let i = 0; i < m.length; i++) if (!m[i] && by.has(at[i])) { const s = P[i] - 0.01 * by.get(at[i]); if (s > q) { q = s; p = i; } }
      if (p >= 0) return p;
    }
  };
  for (let t = 0; t < 3; t++) {
    let p = doubt(), win = null; const un = p >= 0; if (!un) p = lack(); if (p < 0) return;
    const x = p % W, y = (p - x) / W, r = await ai.samMasks(S.E, [{ x: (x + 0.5) / f, y: (y + 0.5) / f, l: 1 }]);
    for (let k = 0; k < 4; k++) {
      const { M } = calm(S, slice(S, r.m, k)), b = blob(pos(M), W, H, [[x, y]]); if (!b) continue;
      for (const to of un ? [1, 0] : [1]) {   // ¿y si la pieza entra entera? ¿y si sale entera?
        const Q = new Float32Array(w * h); let g = 0, a = 0, n = 0, c1 = 0; for (let i = 0; i < m.length; i++) if (b.c[i]) { n++; c1 += C[at[i]]; if (m[i] !== to) Q[at[i]] += (to ? 1 : -1) / N[at[i]]; }
        for (let c = 0; c < Q.length; c++) if (Q[c]) { const e = C[c] - V[c]; g += e * e - (e - Q[c]) ** 2; a += Math.abs(Q[c]); }   // g: cuánto mejor se explica · a: cuánto cambia
        if ((!to ? g > 0.5 && c1 < 0.2 * n : un ? g > -0.05 * a : g > 0.5 + 0.02 * a) && (!win || g > win.g)) win = { M, c: b.c, g, to };
      }
    }
    if (!win) continue;
    const { M, c, to } = win, ring = to ? grow(c, W, H, DISC) : c;
    for (let i = 0; i < m.length; i++) if (ring[i]) {
      seen[i] = 1; if (c[i]) L[i] = to ? Math.max(L[i], M[i]) : Math.min(L[i], -M[i]); else if (Math.abs(L[i]) < DOUBT) L[i] = M[i];
      const o = L[i] > 0 ? 1 : 0; V[at[i]] += (o - m[i]) / N[at[i]]; m[i] = o;
    }
  }
}
// refs: [{F, P}] (el cuadro marcado de antes, el de después y el anterior ya hecho). Devuelve la selección del cuadro E
const SURE = 0.85;
export async function follow(ai, E, F, refs) {
  const S = start(E), { W, H } = S, C = carry(refs, F), P = new Float32Array(W * H), { w, h } = F;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = Math.max(0, Math.min(h - 1, (y + 0.5) * h / H - 0.5)), u = Math.max(0, Math.min(w - 1, (x + 0.5) * w / W - 0.5)), y0 = v | 0, x0 = u | 0, y1 = Math.min(h - 1, y0 + 1), x1 = Math.min(w - 1, x0 + 1), a = u - x0, b = v - y0;
    P[y * W + x] = (C[y0 * w + x0] * (1 - a) + C[y0 * w + x1] * a) * (1 - b) + (C[y1 * w + x0] * (1 - a) + C[y1 * w + x1] * a) * b;
  }
  const lo = P.map(v => { const p = Math.min(0.99, Math.max(0.01, v)); return Math.log(p / (1 - p)); }), pts = guide(P, W, H, S.f);
  let L = lo.map(v => v * 2), low = null;
  if (pts.some(p => p.l)) {
    const r = await ai.samMasks(E, pts, pad(S, L)), M = slice(S, r.m, 0); let a = 0, b = 0;
    for (let i = 0; i < M.length; i++) { const p = P[i] > 0.5, q = M[i] > 0; if (p && q) a++; if (p || q) b++; }
    // lo normal es quedarse con lo que dice el modelo; si se fue a otra cosa, lo grueso manda
    L = a > 0.6 * b ? M : M.map((v, i) => 0.7 * Math.max(-6, Math.min(6, v)) + 1.2 * lo[i]);
    if (a > 0.6 * b) { await regain(ai, S, L, P, lo); low = r.m.slice(0, 65536); }
    await settle(ai, S, L, C, P);
  }
  // lo que venía muy claro no se pierde (una pierna entera) ni aparece de la nada
  for (let i = 0; i < L.length; i++) if (P[i] > SURE) L[i] = Math.max(L[i], 1.5); else if (P[i] < 1 - SURE) L[i] = Math.min(L[i], -1.5);
  // huecos y restos chicos, según lo que venía del cuadro anterior
  for (const k of [0, 1]) { const m = pos(L); parts(m, k, W, H, g => { if (g.length > 0.004 * W * H) return; let s = 0; for (const i of g) s += P[i]; if (k ? s < 0.5 * g.length : s > 0.5 * g.length) for (const i of g) L[i] = k ? -1 : 1; }); }
  return { ...S, L, P: C, pz: low ? whole(S, L, low, pts) : [] };
}
// Los colores elegidos valen también en el cuadro nuevo. was: lo que tapaba cada uno en el cuadro anterior (de w×h).
// Donde lo que se sigue está muy claro, el color no manda: un pelo negro no se va con el fondo negro
export function hues(S, px, list, was) {
  const { w, h } = S.E, C = S.P, [cw, ch] = dims(S.E), zs = [];
  for (const [k, q] of list.entries()) {
    const c = new Uint8Array(w * h), z = new Uint8Array(w * h), v = was && was[k];
    for (let i = 0; i < c.length; i++) c[i] = hit(px, i * 4, q.pal, q.tol) ? 1 : 0;
    specks(c, w, h);
    parts(c, 1, w, h, g => {
      if (g.length < 6) return;
      let a = 0; if (!q.own) for (const i of g) if (v && v[i]) a++;
      if (q.own || a > 0.4 * g.length) for (const i of g) z[i] = 1;
    });
    if (C) for (let y = 0, i = 0; y < h; y++) { const o = Math.min(ch - 1, y * ch / h | 0) * cw; for (let x = 0; x < w; x++, i++) if (z[i]) { const t = C[o + Math.min(cw - 1, x * cw / w | 0)]; if (q.l ? t < 0.15 : t > 0.85) z[i] = 0; } }
    S = paint(S, z, q.l, q.l ? null : edge(z, px, w, h)); zs.push(z);
  }
  return { ...S, zs };
}
// una zona a otro tamaño
export function fit(z, w, h, W, H) { if (w === W && h === H) return z; const o = new Uint8Array(W * H); for (let y = 0, i = 0; y < H; y++) { const v = Math.min(h - 1, y * h / H | 0) * w; for (let x = 0; x < W; x++, i++) o[i] = z[v + Math.min(w - 1, x * w / W | 0)]; } return o; }
