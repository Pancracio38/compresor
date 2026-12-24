// AVIF sin descargar nada: el navegador comprime en AV1 (WebCodecs) y acá se arma el archivo.
// Imagen fija: elementos «av01» (el color y, si hay transparencia, el alfa aparte). Animado: lo mismo más las pistas de una
// película (marca «avis»). El color va en 4:2:0, de rango completo y con la matriz BT.601, como lo hacen casi todos.
const cat = (...a) => { let n = 0; for (const x of a) n += x.length; const o = new Uint8Array(n); n = 0; for (const x of a) { o.set(x, n); n += x.length; } return o; };
const str = s => Uint8Array.from(s, c => c.charCodeAt(0)), u8 = (...v) => Uint8Array.from(v);
const u16 = (...v) => cat(...v.map(x => u8(x >> 8 & 255, x & 255))), u32 = (...v) => cat(...v.map(x => u8(x >>> 24 & 255, x >>> 16 & 255, x >>> 8 & 255, x & 255)));
const box = (t, ...p) => { const b = cat(...p); return cat(u32(b.length + 8), str(t), b); };
const full = (t, v, f, ...p) => box(t, u32(v * 16777216 + f), ...p);

// ---- el flujo AV1 ----
// los bloques (OBU) de un cuadro: se saca el separador temporal, que en AVIF no va
function obus(d) {
  const out = []; let i = 0, seq = null;
  while (i < d.length) {
    const h = d[i], type = h >> 3 & 15, ext = h >> 2 & 1; let j = i + 1 + ext, size = 0;
    if (h >> 1 & 1) for (let k = 0; k < 8; k++) { const b = d[j++]; size += (b & 127) * 2 ** (7 * k); if (!(b & 128)) break; } else size = d.length - j;
    if (type === 1) seq = d.subarray(j, j + size);
    if (type !== 2 && type !== 15) out.push(d.subarray(i, j + size));
    i = j + size;
  }
  return { data: cat(...out), seq };
}
// lo que el archivo tiene que declarar del flujo (av1C), leído de su encabezado
function av1C(s) {
  let p = 0; const f = n => { let v = 0; while (n--) { v = v * 2 + (s[p >> 3] >> (7 - (p & 7)) & 1); p++; } return v; };
  const prof = f(3); f(1); const red = f(1); let lvl = 0, tier = 0;
  if (red) lvl = f(5);
  else {
    let dm = 0, bl = 0;
    if (f(1)) { f(32); f(32); if (f(1)) { let z = 0; while (!f(1) && z < 32) z++; f(z); } dm = f(1); if (dm) { bl = f(5) + 1; f(32); f(5); f(5); } }
    const idd = f(1), n = f(5) + 1;
    for (let i = 0; i < n; i++) { f(12); const l = f(5), t = l > 7 ? f(1) : 0; if (!i) { lvl = l; tier = t; } if (dm && f(1)) { f(bl); f(bl); f(1); } if (idd && f(1)) f(4); }
  }
  const wb = f(4) + 1, hb = f(4) + 1; f(wb); f(hb);
  if (!red && f(1)) f(7);
  f(3);
  if (!red) { f(4); const oh = f(1); if (oh) f(2); const sct = f(1) ? 2 : f(1); if (sct > 0) { if (!f(1)) f(1); } if (oh) f(3); }
  f(3);
  const hbd = f(1), tw = prof === 2 && hbd ? f(1) : 0, mono = prof === 1 ? 0 : f(1);
  let cp = 2, tc = 2, mc = 2; if (f(1)) { cp = f(8); tc = f(8); mc = f(8); }
  let sx = 1, sy = 1, csp = 0;
  if (mono) f(1);
  else if (cp === 1 && tc === 13 && mc === 0) sx = sy = 0;
  else { f(1); if (prof === 1) sx = sy = 0; else if (prof === 2) { if (tw) { sx = f(1); sy = sx ? f(1) : 0; } else sy = 0; } if (sx && sy) csp = f(2); }
  return u8(0x81, prof << 5 | lvl, tier << 7 | hbd << 6 | tw << 5 | mono << 4 | sx << 3 | sy << 2 | csp, 0);
}

// ---- los píxeles ----
// RGBA → I420 (rango completo, BT.601). Lo transparente no aporta color: así no ensucia los bordes
function yuv(px, w, h) {
  const cw = w + 1 >> 1, ch = h + 1 >> 1, o = new Uint8Array(w * h + 2 * cw * ch), U = w * h, V = U + cw * ch;
  for (let i = 0, p = 0; i < U; i++, p += 4) o[i] = 0.299 * px[p] + 0.587 * px[p + 1] + 0.114 * px[p + 2] + 0.5;
  for (let y = 0, k = 0; y < ch; y++) for (let x = 0; x < cw; x++, k++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let v = 0; v < 2; v++) for (let u = 0; u < 2; u++) { const p = (Math.min(h - 1, y * 2 + v) * w + Math.min(w - 1, x * 2 + u)) * 4, a = px[p + 3] + 0.01; r += px[p] * a; g += px[p + 1] * a; b += px[p + 2] * a; n += a; }
    r /= n; g /= n; b /= n;
    o[U + k] = Math.max(0, Math.min(255, 128.5 - 0.168736 * r - 0.331264 * g + 0.5 * b)); o[V + k] = Math.max(0, Math.min(255, 128.5 + 0.5 * r - 0.418688 * g - 0.081312 * b));
  }
  return o;
}
function gray(px, w, h) { const n = w * h, o = new Uint8Array(n + 2 * (w + 1 >> 1) * (h + 1 >> 1)).fill(128); for (let i = 0, p = 3; i < n; i++, p += 4) o[i] = px[p]; return o; }
const CS = { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'smpte170m', fullRange: true };

// ---- el compresor ----
const LEVELS = [['05', 2228224, 4096], ['08', 2359296, 4096], ['12', 8912896, 8192], ['16', 35651584, 16384]];
const codecFor = (w, h) => 'av01.0.' + (LEVELS.find(l => w * h <= l[1] && Math.max(w, h) <= l[2]) || LEVELS[3])[0] + 'M.08';
// el compresor del navegador antes que el del chip: acepta cualquier medida y da siempre la misma calidad
let HW = null;
const conf = (w, h, still, hw = HW) => ({ codec: codecFor(w, h), width: w, height: h, bitrateMode: 'quantizer', latencyMode: 'quality', hardwareAcceleration: hw, ...(still ? {} : { framerate: 15 }) });
export async function canEncode() {
  if (HW == null) { HW = ''; for (const hw of ['prefer-software', 'no-preference']) try { if ((await VideoEncoder.isConfigSupported(conf(640, 360, true, hw))).supported) { HW = hw; break; } } catch (e) {} }
  return !!HW;
}
// una pista: se le dan cuadros ya en I420 y al final devuelve los datos de cada uno
function track(w, h, q, isStill) {
  const out = []; let err = null, ts = 0, size = 0;
  const enc = new VideoEncoder({ output: c => { const b = new Uint8Array(c.byteLength); c.copyTo(b); size += b.length; out.push({ d: b, key: c.type === 'key', ts: c.timestamp }); }, error: e => { err = e; } });
  const stop = () => { if (enc.state !== 'closed') enc.close(); };
  enc.configure(conf(w, h, isStill));
  return {
    stop, size: () => size,
    async put(data, ms, key) {
      if (err) throw err;
      const v = new VideoFrame(data, { format: 'I420', codedWidth: w, codedHeight: h, timestamp: ts, duration: ms * 1000, colorSpace: CS }); ts += ms * 1000;
      enc.encode(v, { keyFrame: key, av1: { quantizer: q } }); v.close();
      while (enc.encodeQueueSize > 3 && !err) await new Promise(r => setTimeout(r, 4));
    },
    async end() { try { if (!err) await enc.flush(); } catch (e) { err = err || e; } stop(); if (err) throw err; return out.sort((a, b) => a.ts - b.ts).map(o => ({ ...obus(o.d), key: o.key })); }
  };
}

// ---- el archivo ----
const AUX = 'urn:mpeg:mpegB:cicp:systems:auxiliary:alpha\0';
const COLR = box('colr', str('nclx'), u16(1, 13, 6), u8(128));
function metaBox(w, h, c, a, at) {   // at: dónde empieza cada elemento dentro del archivo
  const infe = (id, n) => full('infe', 2, 0, u16(id, 0), str('av01' + n + '\0')), it = [c, a].filter(Boolean);
  const props = [full('ispe', 0, 0, u32(w, h)), full('pixi', 0, 0, u8(3, 8, 8, 8)), box('av1C', av1C(c.seq)), COLR];
  if (a) props.push(full('pixi', 0, 0, u8(1, 8)), box('av1C', av1C(a.seq)), full('auxC', 0, 0, str(AUX)));
  return full('meta', 0, 0,
    full('hdlr', 0, 0, u32(0), str('pict'), u32(0, 0, 0), u8(0)),
    full('pitm', 0, 0, u16(1)),
    full('iloc', 0, 0, u8(0x44, 0), u16(it.length), ...it.map((x, i) => cat(u16(i + 1, 0, 1), u32(at[i], x.data.length)))),
    full('iinf', 0, 0, u16(it.length), infe(1, 'Color'), ...(a ? [infe(2, 'Alpha')] : [])),
    ...(a ? [full('iref', 0, 0, box('auxl', u16(2, 1, 1)))] : []),
    box('iprp', box('ipco', ...props), full('ipma', 0, 0, u32(it.length), u16(1), u8(4, 1, 2, 0x83, 4), ...(a ? [u16(2), u8(4, 1, 5, 0x86, 7)] : []))));
}
const FT = (...b) => box('ftyp', str(b[0]), u32(0), ...b.map(str));
// Imagen fija. q: 0 (mejor) a 63
export async function still(c, q, alpha) {
  if (!await canEncode()) throw new Error('avif');
  const w = c.width, h = c.height, px = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const one = async (d, q) => { const t = track(w, h, q, true); try { await t.put(d, 40, true); return (await t.end())[0]; } finally { t.stop(); } };
  const C = await one(yuv(px, w, h), q), A = alpha ? await one(gray(px, w, h), Math.max(0, q - 8)) : null;
  const ft = FT('avif', 'mif1', 'miaf', 'MA1B'), n = metaBox(w, h, C, A, [0, 0]).length, o = ft.length + n + 8;
  return new Blob([ft, metaBox(w, h, C, A, [o, o + C.data.length]), box('mdat', C.data, ...(A ? [A.data] : []))], { type: 'image/avif' });
}
// Animado: frame(i) → { px, ms } con los píxeles RGBA de cada cuadro. Se repite siempre.
// on(cuadros, bytes) → false para dejarlo (ya se ve que va a pesar demasiado): devuelve null
const EVER = u32(0xffffffff, 0xffffffff), MATRIX = u32(65536, 0, 0, 0, 65536, 0, 0, 0, 0x40000000);
function trak(id, w, h, S, ms, at, alpha) {
  const total = ms.reduce((a, x) => a + x, 0), stts = [], keys = S.map((s, i) => s.key ? i + 1 : 0).filter(Boolean);
  for (const m of ms) { const l = stts[stts.length - 1]; if (l && l[1] === m) l[0]++; else stts.push([1, m]); }
  return box('trak',
    full('tkhd', 1, alpha ? 2 : 3, u32(0, 0, 0, 0, id, 0), EVER, u32(0, 0), u16(0, 0, 0, 0), MATRIX, u32(w * 65536, h * 65536)),
    ...(alpha ? [box('tref', box('auxl', u32(1)))] : []),
    box('edts', full('elst', 1, 1, u32(1, 0, total, 0, 0), u16(1, 0))),   // una vuelta dura «total», y se repite
    box('mdia', full('mdhd', 1, 0, u32(0, 0, 0, 0, 1000, 0, total), u16(21956, 0)), full('hdlr', 0, 0, u32(0), str(alpha ? 'auxv' : 'pict'), u32(0, 0, 0), u8(0)),
      box('minf', full('vmhd', 0, 1, u16(0, 0, 0, 0)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
        box('stbl',
          full('stsd', 0, 0, u32(1), box('av01', u16(0, 0, 0, 1), new Uint8Array(16), u16(w, h), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24, 65535), box('av1C', av1C(S[0].seq)), ...(alpha ? [full('auxi', 0, 0, str(AUX))] : [COLR]), full('ccst', 0, 0, u32(0x7c000000)))),
          full('stts', 0, 0, u32(stts.length), ...stts.map(x => u32(...x))), full('stsc', 0, 0, u32(1, 1, S.length, 1)),
          full('stsz', 0, 0, u32(0, S.length), ...S.map(x => u32(x.data.length))), full('stco', 0, 0, u32(1, at)), full('stss', 0, 0, u32(keys.length, ...keys))))));
}
export async function anim({ w, h, n, alpha, frame, on }, q) {
  if (!await canEncode()) throw new Error('avif');
  const C = track(w, h, q), A = alpha ? track(w, h, Math.max(0, q - 8)) : null, ms = [];
  try {
    for (let i = 0; i < n; i++) {
      const f = await frame(i), d = Math.max(10, Math.round(f.ms)); ms.push(d);
      await C.put(yuv(f.px, w, h), d, i % 60 === 0); if (A) await A.put(gray(f.px, w, h), d, i % 60 === 0);
      if (on && on(i + 1, C.size() + (A ? A.size() : 0)) === false) return null;
    }
    const c = await C.end(), a = A ? await A.end() : null, size = L => L.reduce((s, x) => s + x.data.length, 0);
    const ft = FT('avis', 'avif', 'msf1', 'iso8', 'mif1', 'miaf', 'MA1B');
    const head = (at, at2) => cat(metaBox(w, h, c[0], a && a[0], [at, at2]), box('moov', full('mvhd', 1, 0, u32(0, 0, 0, 0, 1000), EVER, u32(65536), u16(256, 0), u32(0, 0), MATRIX, new Uint8Array(24), u32(3)), trak(1, w, h, c, ms, at), ...(a ? [trak(2, w, h, a, ms, at2, true)] : [])));
    const o = ft.length + head(0, 0).length + 8, body = size(c) + (a ? size(a) : 0);
    return new Blob([ft, head(o, o + size(c)), u32(body + 8), str('mdat'), ...c.map(x => x.data), ...(a || []).map(x => x.data)], { type: 'image/avif' });
  } finally { C.stop(); if (A) A.stop(); }
}
