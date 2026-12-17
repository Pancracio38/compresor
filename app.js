'use strict';
{
const M = window.Mediabunny, G = window.GifEnc, T = window.T;
const $ = id => document.getElementById(id);
const KiB = 1024, MiB = 1048576;
const CAN_VIDEO = !!M && typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined';
const CAN_GIF = !!G && typeof OffscreenCanvas !== 'undefined';
const CAN_GIFDEC = CAN_GIF && typeof ImageDecoder !== 'undefined';

// ---------- utilidades ----------
const dec = s => window.LANG === 'es' ? s.replace('.', ',') : s;
const fmt = b => b >= 1024 * MiB ? dec((b / 1024 / MiB).toFixed(2)) + ' GB' : b >= MiB ? dec((b / MiB).toFixed(b < 10 * MiB ? 1 : 0)) + ' MB' : Math.max(1, Math.round(b / KiB)) + ' KB';
const t = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
const tPrec = s => { s = Math.max(0, s); const m = Math.floor(s / 60), x = s - m * 60; return m + ':' + (x < 10 ? '0' : '') + dec(x.toFixed(1)); };
const parseTime = str => { str = String(str).trim().replace(',', '.'); if (!str) return NaN; const p = str.split(':').map(Number); if (p.some(isNaN)) return NaN; return p.reduce((a, b) => a * 60 + b, 0); };
const even = n => Math.max(2, Math.round(n / 2) * 2);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const tick = () => new Promise(r => setTimeout(r, 0));
const baseName = n => n.replace(/\.[^.]+$/, '');
const mkInput = f => new M.Input({ source: new M.BlobSource(f), formats: M.ALL_FORMATS });

// Solo reemplaza el contenido si cambió (así un clic no se pierde cuando algo se vuelve a dibujar)
const setHTML = (el, html) => { if (el._html !== html) { el._html = html; el.innerHTML = html; } };

// ---------- estado ----------
let items = [], sel = null, uid = 0, busy = false, cancelled = false, conv = null, sampConv = null, wake = null, lock = Promise.resolve();
const opt = { action: 'compress', vmode: 'q', qual: 'media', vt: { v: 300, u: 'MB' }, gt: { v: 10, u: '%' } };
const CHIPS = {
  video: [[10, 'MB', 'chipDiscord'], [25, 'MB', 'chipMail'], [50, 'MB', ''], [100, 'MB', ''], [300, 'MB', ''], [50, '%', 'chipOrig']],
  gif: [[256, 'KB', 'chipEmoji'], [512, 'KB', 'chipSticker'], [1, 'MB', ''], [2, 'MB', ''], [5, 'MB', ''], [8, 'MB', 'chipProfile'], [10, '%', 'chipOrig']]
};
const jobOf = it => it.kind === 'gif' ? 'gif' : opt.action;          // compress | gif | audio
const gifJob = it => jobOf(it) === 'gif';
const tgtOf = it => gifJob(it) ? opt.gt : opt.vt;
const targetBytes = it => { const g = tgtOf(it); return g.u === '%' ? it.file.size * g.v / 100 : g.v * (g.u === 'MB' ? MiB : KiB); };
const ctxOf = it => ({ file: it.file, info: it.info, a: it.trim ? it.trim.a : 0, b: it.trim ? it.trim.b : (it.info ? it.info.dur : 0), get dur() { return Math.max(0.1, this.b - this.a); }, trimmed: !!it.trim && (it.trim.a > 0.05 || it.trim.b < it.info.dur - 0.05) });

if (!CAN_VIDEO && !CAN_GIF) $('nosupport').classList.remove('hidden');

// ---------- instalar (como Sazón) ----------
let deferred = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('install').classList.remove('hidden'); });
$('install').addEventListener('click', async () => { if (!deferred) return; deferred.prompt(); try { await deferred.userChoice; } catch (e) {} deferred = null; $('install').classList.add('hidden'); });
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1')) navigator.serviceWorker.register('sw.js').catch(() => {});

// ---------- elegir archivos ----------
const drop = $('drop');
$('file').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); if (!busy) drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); if (ev === 'drop' || e.target === drop) drop.classList.remove('over'); }));
document.addEventListener('drop', e => { if (!busy && e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]); });
$('addMore').addEventListener('click', () => { if (!busy) $('file').click(); });
$('clearAll').addEventListener('click', () => { if (busy) return; items.forEach(disposeItem); items = []; sel = null; render(); });
// pegar un archivo con Ctrl+V
document.addEventListener('paste', e => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length && !busy) addFiles(fs); });

async function isGif(f) {
  if (/\.gif$/i.test(f.name) || f.type === 'image/gif') return true;
  try { const h = new Uint8Array(await f.slice(0, 6).arrayBuffer()); return String.fromCharCode(...h).startsWith('GIF8'); } catch (e) { return false; }
}

function addFiles(list) {
  if (busy) return;
  const added = list.map(f => ({ id: ++uid, file: f, kind: null, info: null, trim: null, st: 'read', est: null, out: null, err: '', thumb: '' }));
  items.push(...added);
  if (!sel || !items.includes(sel)) sel = added[0];
  else if (added.length === items.length) sel = added[0];
  render();
  (async () => { for (const it of added) await openItem(it); })();
}

async function openItem(it) {
  try {
    it.kind = (await isGif(it.file)) ? 'gif' : 'video';
    if (it.kind === 'gif') {
      if (!CAN_GIFDEC) throw new Error(T('noGifBrowser'));
      it.info = await gifOpen(it.file);
      it.thumb = URL.createObjectURL(it.file);
    } else {
      if (!CAN_VIDEO) throw new Error(T('noVideoBrowser'));
      it.info = await videoOpen(it.file);
      it.trim = { a: 0, b: it.info.dur };
      try { it.thumb = await frameURL(it.file, it.info.dur * 0.1, 160); } catch (e) {}
    }
    it.st = 'ready';
  } catch (e) {
    console.error(e);
    it.st = 'error';
    it.err = e && /browser|navegador/i.test(e.message) ? e.message : T(it.kind === 'gif' ? 'cantReadGif' : 'cantReadVideo');
  }
  if (!items.includes(it)) return disposeItem(it);
  render();
  if (it === sel) { drawTrimFrames(); refreshEstimate(); }
}

function disposeItem(it) {
  try { it.info && it.info.dec && it.info.dec.close(); } catch (e) {}
  if (it.thumb && it.thumb.startsWith('blob:')) URL.revokeObjectURL(it.thumb);
  if (it.out && it.out.url) URL.revokeObjectURL(it.out.url);
}

// Un cuadro del video como imagen pequeña
async function frameURL(file, time, width) {
  const input = mkInput(file);
  try {
    const v = await input.getPrimaryVideoTrack();
    const sink = new M.CanvasSink(v, { width: Math.min(width, v.displayWidth), poolSize: 1 });
    const fr = await sink.getCanvas(time);
    if (!fr) return '';
    const c = document.createElement('canvas'); c.width = fr.canvas.width; c.height = fr.canvas.height;
    c.getContext('2d').drawImage(fr.canvas, 0, 0);
    return c.toDataURL('image/jpeg', 0.7);
  } finally { try { input.dispose(); } catch (e) {} }
}

// ---------- lista de archivos ----------
function statusText(it) {
  if (it.st === 'read') return T('reading');
  if (it.st === 'error') return it.err;
  const i = it.info;
  const meta = it.kind === 'gif' ? `${fmt(it.file.size)} · ${i.w}×${i.h} · ${T('frames', { n: i.n })}` : `${fmt(it.file.size)} · ${t(i.dur)} · ${i.w}×${i.h} · ${Math.round(i.fps)} fps`;
  if (it.st === 'work') return meta + ' · ' + T('working') + (it.pct != null ? ' ' + Math.floor(it.pct * 100) + ' %' : '');
  if (it.st === 'done') return `${fmt(it.file.size)} → <b>${fmt(it.out.size)}</b>` + (it.out.size < it.file.size ? ` (${T('less', { p: Math.round((1 - it.out.size / it.file.size) * 100) })})` : '');
  if (it.st === 'cancel') return meta + ' · ' + T('cancelledShort');
  return meta + (it.trim && ctxOf(it).trimmed ? ' · ' + T('trimmedTo', { d: t(ctxOf(it).dur) }) : '');
}

function renderQueue() {
  const q = $('queue');
  $('fileinfo').classList.toggle('hidden', !items.length);
  drop.classList.toggle('compact', items.length > 0);
  setHTML(q, items.map(it => {
    const kindLbl = it.kind === 'gif' ? 'GIF' : it.kind === 'video' ? T('kindVideo') : '…';
    const thumb = it.thumb ? `<img src="${esc(it.thumb)}" alt="">` : `<span class="ph">${kindLbl}</span>`;
    let btns = '';
    if (it.st === 'done') {
      if (it.out.url) btns += `<a class="mini dark" href="${esc(it.out.url)}" download="${esc(it.out.name)}">${T('download')}</a>`;
      if (it.out.share) btns += `<button class="mini" data-act="share" data-id="${it.id}">${T('share')}</button>`;
      if (it.out.cmp) btns += `<button class="mini" data-act="cmp" data-id="${it.id}">${T('seeResult')}</button>`;
    }
    if (!busy) btns += `<button class="mini ghostx" data-act="rm" data-id="${it.id}" aria-label="${esc(T('remove') + ' ' + it.file.name)}">${T('remove')}</button>`;
    const bar = it.st === 'work' ? `<div class="qbar"><i style="width:${((it.pct || 0) * 100).toFixed(1)}%"></i></div>` : '';
    return `<li class="qi ${it.st}" data-id="${it.id}" aria-current="${it === sel && items.length > 1}">
<button class="qsel" data-act="sel" data-id="${it.id}" aria-label="${esc(T('selectFile', { n: it.file.name }))}">${thumb}</button>
<div class="qmain"><div class="name"><span class="kind">${kindLbl}</span>${esc(it.file.name)}</div><div class="meta ${it.st === 'error' ? 'bad' : ''}">${statusText(it)}</div>${bar}${it.st === 'done' && it.out.note ? `<div class="meta">${esc(it.out.note)}</div>` : ''}</div>
<div class="qbtns">${btns}</div></li>`;
  }).join(''));
  $('qhint').classList.toggle('hidden', items.length < 2 || busy);
}

$('queue').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const it = items.find(x => x.id === +b.dataset.id); if (!it) return;
  const act = b.dataset.act;
  if (act === 'sel') { if (sel !== it) { sel = it; render(); drawTrimFrames(); refreshEstimate(); } }
  else if (act === 'rm' && !busy) { items = items.filter(x => x !== it); disposeItem(it); if (sel === it) sel = items[0] || null; if ($('compare').dataset.id == it.id) closeCompare(); render(); drawTrimFrames(); refreshEstimate(); }
  else if (act === 'share') { try { await navigator.share({ files: [it.out.file], title: it.out.name }); } catch (x) {} }
  else if (act === 'cmp') openCompare(it);
});

// ---------- opciones ----------
function renderChips() {
  const g = sel && gifJob(sel), list = CHIPS[g ? 'gif' : 'video'], cur = g ? opt.gt : opt.vt;
  setHTML($('sizes'), list.map(([v, u, s]) => `<button class="chip" data-v="${v}" data-u="${u}" aria-pressed="${v === cur.v && u === cur.u}">${v} ${u === '%' ? '%' : u}${s ? `<small>${T(s)}</small>` : ''}</button>`).join(''));
  if (document.activeElement !== $('amt')) $('amt').value = cur.v; $('unit').value = cur.u;
}
function setTarget(v, u) { const g = sel && gifJob(sel); if (g) opt.gt = { v, u }; else opt.vt = { v, u }; render(); }
$('sizes').addEventListener('click', e => { const b = e.target.closest('.chip'); if (b && !busy) setTarget(+b.dataset.v, b.dataset.u); });
const custom = () => { const v = parseFloat($('amt').value); if (v > 0 && !busy) { const g = sel && gifJob(sel); if (g) opt.gt = { v, u: $('unit').value }; else opt.vt = { v, u: $('unit').value }; renderChips(); plan(); } };
$('amt').addEventListener('input', custom); $('unit').addEventListener('change', custom);
const pressGroup = (id, attr, val) => $(id).querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x.dataset[attr] === val));
$('action').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b || busy) return; opt.action = b.dataset.a; if (opt.action === 'gif' && opt.gt.u === '%') opt.gt = { v: 5, u: 'MB' }; render(); refreshEstimate(); });
$('vmode').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b || busy) return; opt.vmode = b.dataset.m; render(); refreshEstimate(); });
$('quals').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b || busy) return; opt.qual = b.dataset.q; render(); refreshEstimate(); });
['res', 'vfmt', 'fps', 'rot'].forEach(id => $(id).addEventListener('change', () => { render(); refreshEstimate(); }));
$('mute').addEventListener('change', () => { render(); refreshEstimate(); });
$('gmax').addEventListener('change', () => render());

function render() {
  renderQueue();
  const it = sel, has = !!items.length;
  const isV = it ? it.kind === 'video' : true, job = it ? jobOf(it) : 'compress';
  $('step2').classList.toggle('dim', !has);
  pressGroup('action', 'a', opt.action); pressGroup('vmode', 'm', opt.vmode); pressGroup('quals', 'q', opt.qual);
  $('actionBox').classList.toggle('hidden', !isV);
  const comp = isV && job === 'compress', g = it && gifJob(it), audio = isV && job === 'audio';
  $('vmodeBox').classList.toggle('hidden', !comp);
  $('qbox').classList.toggle('hidden', !(comp && opt.vmode === 'q'));
  $('sbox').classList.toggle('hidden', !(g || (comp && opt.vmode === 's')));
  $('optRow').classList.toggle('hidden', audio);
  $('vidopts').classList.toggle('hidden', !comp);
  $('gifopts').classList.toggle('hidden', !g);
  $('audioNote').classList.toggle('hidden', !audio);
  $('gifFromVideo').classList.toggle('hidden', !(isV && job === 'gif'));
  $('resAuto').textContent = comp && opt.vmode === 'q' ? T('resKeep') : T('resAuto');
  $('resNote').textContent = comp && opt.vmode === 'q' ? T('resNoteQ') : T('resNoteS');
  $('applyAll').classList.toggle('hidden', items.filter(x => x.kind === 'video').length < 2 || !isV);
  renderChips();
  renderTrim();
  plan();
  const n = items.filter(x => x.st === 'ready' || x.st === 'done' || x.st === 'cancel').length;
  const todo = items.filter(x => x.st === 'ready' || x.st === 'cancel').length;
  $('go').disabled = busy || !todo;
  $('go').textContent = !has ? T('compress') : todo > 1 ? T('compressN', { n: todo }) : (it && it.kind === 'video' && opt.action === 'audio') ? T('extractAudio') : (it && it.kind === 'video' && opt.action === 'gif') ? T('makeGif') : T('compress');
  $('readyNote').textContent = !n ? '' : (it && it.kind === 'gif') ? T('noteGif') : T('noteVideo');
}

// ---------- recortar ----------
let trimGen = 0;
function renderTrim() {
  const it = sel, show = !!it && it.kind === 'video' && it.st !== 'read' && it.st !== 'error' && !!it.info;
  $('trimbox').classList.toggle('hidden', !show);
  if (!show) return;
  const D = it.info.dur, tr = it.trim;
  for (const [id, v] of [['ra', tr.a], ['rb', tr.b]]) { const r = $(id); r.max = D; r.step = Math.max(0.05, D / 2000); r.value = v; r.disabled = busy; }
  if (document.activeElement !== $('ta')) $('ta').value = tPrec(tr.a);
  if (document.activeElement !== $('tb')) $('tb').value = tPrec(tr.b);
  $('ta').disabled = $('tb').disabled = $('trimAll').disabled = busy;
  $('trimLen').textContent = T('trimLen', { d: t(tr.b - tr.a), tot: t(D) });
  $('trimFill').style.left = (tr.a / D * 100) + '%'; $('trimFill').style.right = (100 - tr.b / D * 100) + '%';
}
let trimTimer = null;
function setTrim(a, b, which) {
  const it = sel; if (!it || !it.trim || busy) return;
  const D = it.info.dur, minLen = Math.min(0.5, D);
  a = Math.max(0, Math.min(a, D)); b = Math.max(0, Math.min(b, D));
  if (b - a < minLen) { if (which === 'a') a = Math.max(0, b - minLen); else b = Math.min(D, a + minLen); }
  it.trim = { a, b }; it.est = null;
  render();
  clearTimeout(trimTimer); trimTimer = setTimeout(() => { drawTrimFrames(which); refreshEstimate(); }, 250);
}
$('ra').addEventListener('input', e => setTrim(+e.target.value, sel.trim.b, 'a'));
$('rb').addEventListener('input', e => setTrim(sel.trim.a, +e.target.value, 'b'));
$('ta').addEventListener('change', e => { const v = parseTime(e.target.value); if (!isNaN(v)) setTrim(v, sel.trim.b, 'a'); else renderTrim(); });
$('tb').addEventListener('change', e => { const v = parseTime(e.target.value); if (!isNaN(v)) setTrim(sel.trim.a, v, 'b'); else renderTrim(); });
$('trimAll').addEventListener('click', () => sel && setTrim(0, sel.info.dur, 'both'));

let trimSink = null;   // {file, input, sink}
async function drawTrimFrames(which = 'both') {
  const it = sel;
  if (!it || it.kind !== 'video' || !it.info || it.st === 'error') return;
  const g = ++trimGen;
  try {
    if (!trimSink || trimSink.file !== it.file) {
      if (trimSink) try { trimSink.input.dispose(); } catch (e) {}
      const input = mkInput(it.file), v = await input.getPrimaryVideoTrack();
      trimSink = { file: it.file, input, sink: new M.CanvasSink(v, { width: Math.min(480, v.displayWidth), poolSize: 2 }) };
    }
    const draw = async (canvasId, time) => {
      const fr = await trimSink.sink.getCanvas(Math.min(time, it.info.dur - 0.04));
      if (g !== trimGen || !fr) return;
      const c = $(canvasId); c.width = fr.canvas.width; c.height = fr.canvas.height; c.getContext('2d').drawImage(fr.canvas, 0, 0);
    };
    if (which !== 'b') await draw('fa', it.trim.a);
    if (which !== 'a') await draw('fb', Math.max(0, it.trim.b - 0.05));
  } catch (e) { console.warn(e); }
}

// ---------- video ----------
const CAPS = (async () => {
  if (typeof VideoEncoder === 'undefined') return {};
  const test = async (codec, hw, quant) => {
    try { return (await VideoEncoder.isConfigSupported({ codec, width: 1920, height: 1080, framerate: 30, hardwareAcceleration: hw, ...(quant ? { bitrateMode: 'quantizer' } : { bitrate: 2e6 }) })).supported; } catch (e) { return false; }
  };
  const [hevc, av1, avcHwQ, avcHw, avc] = await Promise.all([test('hvc1.1.6.L123.B0', 'prefer-hardware', true), test('av01.0.08M.08', 'no-preference', true), test('avc1.640028', 'prefer-hardware', true), test('avc1.640028', 'prefer-hardware', false), test('avc1.640028', 'no-preference', false)]);
  return { hevc, av1, avcHwQ, avcHw, avc };
})();
const BAD = new Set();   // códecs que fallaron en este dispositivo
const QP = {
  hevc: { alta: 23, media: 26, baja: 29, top: 21, max: 38, step: 6 },
  avc: { alta: 21, media: 24, baja: 27, top: 19, max: 36, step: 6 },
  av1: { alta: 85, media: 100, baja: 120, top: 75, max: 190, step: 45 }
};
const CODEC_NAME = { hevc: 'HEVC (H.265)', av1: 'AV1', avc: 'H.264' };
const MP4_AUDIO = ['aac', 'opus', 'mp3', 'ac3', 'eac3', 'flac'];

async function videoOpen(f) {
  const input = mkInput(f);
  try {
    const v = await input.getPrimaryVideoTrack();
    if (!v) throw new Error('sin video');
    const dur = await input.computeDuration();
    let fps = 30;
    try { const st = await v.computePacketStats(150); if (st.averagePacketRate > 1) fps = st.averagePacketRate; } catch (e) {}
    const atracks = [];
    for (const a of await input.getAudioTracks()) {
      let dc = false, br = 0;
      try { dc = await a.canDecode(); } catch (e) {}
      try { br = (await a.computePacketStats(400)).averageBitrate || 0; } catch (e) {}
      atracks.push({ id: a.id, codec: a.codec, dec: dc, ch: a.numberOfChannels, br });
    }
    let subs = 0;
    try { subs = (await input.getTracks()).filter(x => x.isSubtitleTrack()).length; } catch (e) {}
    return { dur, w: v.displayWidth, h: v.displayHeight, fps, atracks, audio: atracks.length > 0, subs };
  } finally { try { input.dispose(); } catch (e) {} }
}

// Qué hacer con cada pista de audio. limit = bps por pista (null = según la calidad)
function audioPlan(X, limit, forAudioOnly) {
  const plan = new Map(); let rate = 0; const notes = [];
  if ($('mute').checked && !forAudioOnly) { X.info.atracks.forEach(a => plan.set(a.id, { discard: true })); return { plan, rate: 0, kept: 0, note: '' }; }
  const decodable = X.info.atracks.filter(a => a.dec);
  for (const a of X.info.atracks) {
    let o, r = 0;
    if (!a.dec) {
      if (decodable.length || !MP4_AUDIO.includes(a.codec)) o = { discard: true };
      else { o = {}; r = a.br || 384000; notes.push(T('audioCopied')); }
    } else {
      const lim = limit ?? (forAudioOnly || opt.qual === 'alta' ? 192000 : 160000);
      if (a.codec === 'aac' && a.br && a.br <= Math.max(lim * 1.25, limit ? 0 : 200000)) { o = {}; r = a.br; notes.push(T('audioAacKept')); }
      else { o = { codec: 'aac', bitrate: lim, forceTranscode: true }; if (a.ch > 2) o.numberOfChannels = 2; r = lim; notes.push('AAC ' + Math.round(lim / 1000) + ' kbps'); }
    }
    plan.set(a.id, o); rate += r / 8;
  }
  return { plan, rate, kept: [...plan.values()].filter(o => !o.discard).length, note: [...new Set(notes)].join(', ') };
}

async function pickCodec() {
  const caps = await CAPS;
  let codec = 'avc';
  if ($('vfmt').value !== 'avc') codec = caps.hevc && !BAD.has('hevc') ? 'hevc' : caps.av1 && !BAD.has('av1') ? 'av1' : 'avc';
  const quant = codec !== 'avc' || (caps.avcHwQ && !BAD.has('avc-hw'));
  const hw = codec === 'hevc' || (codec === 'avc' && caps.avcHw && !BAD.has('avc-hw')) ? 'prefer-hardware' : 'no-preference';
  return { codec, quant, hw };
}

function dimsFor(X, short) {
  const sh = Math.min(X.info.w, X.info.h), k = Math.min(1, short / sh);
  return k >= 1 ? { W: X.info.w, H: X.info.h, scaled: false } : { W: even(X.info.w * k), H: even(X.info.h * k), scaled: true };
}
function resCandidates(X) {
  const sh = Math.min(X.info.w, X.info.h), r = $('res').value;
  if (opt.vmode === 'q' || r === 'orig') return [r === 'auto' || r === 'orig' ? sh : Math.min(sh, +r)];
  if (r !== 'auto') return [Math.min(sh, +r)];
  return [...new Set([sh, 1080, 720, 540, 480, 360, 240].filter(x => x <= sh))];
}
const outFps = X => { const f = +$('fps').value; return f && f < X.info.fps - 0.5 ? f : 0; };
const rotDeg = () => +$('rot').value || 0;

function vOpts(c, X) {
  const o = { codec: c.codec, forceTranscode: true, hardwareAcceleration: c.hw, keyFrameInterval: 5 };
  if (c.scaled) {
    // con giro de 90/270 el ancho y alto de salida se intercambian
    if (rotDeg() % 180) { o.width = c.H; o.height = c.W; } else { o.width = c.W; o.height = c.H; }
    o.fit = 'contain';
  }
  const f = outFps(X); if (f) o.frameRate = f;
  if (rotDeg()) o.rotate = rotDeg();
  o.bitrate = c.q != null ? new M.Quality({ quantizer: c.q }) : Math.round(c.bitrate);
  return o;
}
function fallbackBitrate(X, c, q) { const px = c.W * c.H * Math.min(outFps(X) || X.info.fps, 60) / 30; return Math.round(3.2e6 * Math.pow(px / 2073600, 0.95) * ({ alta: 1.6, media: 1.1, baja: 0.75 })[q]); }
const trimOpt = X => X.trimmed ? { trim: { start: X.a, end: X.b } } : {};

// Codifica unos tramos cortos repartidos por el video y devuelve bytes por segundo de video
const sampleCache = new Map();
function sampleRate(X, c, g) {
  const key = [X.file.name, X.file.size, X.file.lastModified, X.a, X.b, c.codec, c.W, c.H, c.q, c.bitrate, outFps(X), rotDeg()].join('|');
  const old = sampleCache.get(key);
  if (old && !(old.g != null && old.g !== estGen)) return old;
  const p = lock = lock.catch(() => {}).then(async () => {
    // tramos de prueba: 5 de 4 s en videos largos; en los cortos, menos para no comprimirlos dos veces
    const D = X.dur, n = D <= 24 ? 1 : Math.max(3, Math.min(5, Math.floor(D / 8))), L = D <= 24 ? D : Math.min(4, D * 0.35 / n);
    const segs = n === 1 ? [[X.a, X.b]] : Array.from({ length: n }, (_, i) => { const s = X.a + D * (0.08 + 0.84 * i / (n - 1)) - L / 2; return [Math.max(X.a, s), Math.min(X.b, s + L)]; });
    let bytes = 0, secs = 0;
    for (const [a, b] of segs) {
      if (cancelled && busy) throw new Error('cancelado');
      if (g != null && g !== estGen) throw new Error('obsoleto');   // la estimación ya no hace falta
      const input = mkInput(X.file), target = new M.BufferTarget();
      const output = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
      try {
        const cv = await M.Conversion.init({ input, output, trim: { start: a, end: b }, video: vOpts(c, X), audio: { discard: true } });
        if (!cv.isValid) throw new Error(T('cantConvert'));
        sampConv = cv; sampConv.g = g; await cv.execute();
        if (g != null && g !== estGen) throw new Error('obsoleto');
      } finally { sampConv = null; try { input.dispose(); } catch (e) {} }
      bytes += Math.max(0, target.buffer.byteLength - 2000); secs += b - a;
    }
    return bytes / secs * (segs.length > 1 ? 0.97 : 1);
  });
  p.g = g; sampleCache.set(key, p); p.catch(() => { if (sampleCache.get(key) === p) sampleCache.delete(key); });
  return p;
}

async function qualityConfig(X, g) {
  const k = await pickCodec(), d = dimsFor(X, resCandidates(X)[0]);
  const c = { ...k, ...d };
  if (k.quant) c.q = QP[k.codec][opt.qual]; else c.bitrate = fallbackBitrate(X, d, opt.qual);
  const ap = audioPlan(X, null);
  const vr = await sampleRate(X, c, g);
  return { c, ap, bytes: (vr + ap.rate) * X.dur * 1.003 + 50000 };
}

async function sizeConfig(X, tb, onStep) {
  const k = await pickCodec(), T2 = QP[k.codec];
  const total = tb * 0.95 / X.dur;
  const nA = X.info.atracks.filter(a => a.dec).length || 1;
  const aBudget = Math.min(128000, Math.max(32000, Math.round(total * 8 * 0.1 / 8000) * 8000));
  const ap = audioPlan(X, X.info.audio ? (Math.round(aBudget / nA / 8000) * 8000 || 32000) : null);
  const vt = Math.max(2500, total - ap.rate);
  const cands = resCandidates(X);
  if (!k.quant) {
    let short = cands[cands.length - 1];
    for (const sh of cands) { const d = dimsFor(X, sh); if (vt * 8 / (d.W * d.H * Math.min(outFps(X) || X.info.fps, 60)) >= 0.06) { short = sh; break; } }
    return { c: { ...k, ...dimsFor(X, short), bitrate: vt * 8 * 0.97 }, ap, bytes: tb };
  }
  let n = 0, last = null;
  const S = c => { onStep && onStep(++n); return sampleRate(X, c); };
  for (const sh of cands) {
    const d = dimsFor(X, sh), c = { ...k, ...d };
    const q1 = T2.media, r1 = await S({ ...c, q: q1 });
    let q;
    if (r1 <= vt) {
      const q2 = T2.alta, r2 = await S({ ...c, q: q2 });
      if (r2 <= vt) { const q3 = T2.top, r3 = await S({ ...c, q: q3 }); q = r3 <= vt ? q3 : q2; }
      else { const b = Math.log(r2 / r1) / (q2 - q1); q = Math.min(q1, Math.max(q2, Math.ceil(q1 + Math.log(vt / r1) / b))); }
    } else {
      const q2 = Math.min(T2.max, q1 + T2.step), r2 = await S({ ...c, q: q2 });
      const b = Math.log(r2 / r1) / (q2 - q1);
      q = Math.ceil(q1 + Math.log(vt / r1) / (b < 0 ? b : -0.1));
      if (q > T2.max && sh !== cands[cands.length - 1]) { last = { ...c, q: T2.max }; continue; }
      q = Math.min(T2.max, Math.max(q1, q));
    }
    let r = await S({ ...c, q });
    if (r > vt * 1.02) { q = Math.min(T2.max, q + Math.max(1, Math.round(T2.step / 3))); r = await S({ ...c, q }); }
    return { c: { ...c, q }, ap, bytes: (r + ap.rate) * X.dur };
  }
  return { c: last || { ...k, ...dimsFor(X, cands[cands.length - 1]), q: T2.max }, ap, bytes: tb };
}

// Estimación que se muestra antes de comprimir
let estGen = 0;
async function refreshEstimate() {
  const it = sel;
  if (!it || it.kind !== 'video' || !it.info || it.st === 'error' || it.st === 'read' || jobOf(it) !== 'compress' || opt.vmode !== 'q' || busy) return;
  const g = ++estGen; it.est = null; plan();
  if (sampConv && sampConv.g != null && sampConv.g !== g) try { sampConv.cancel(); } catch (e) {}
  try { const r = await withFallback(() => qualityConfig(ctxOf(it), g)); if (g === estGen) { it.est = r; plan(); } }
  catch (e) { if (g === estGen) { console.error(e); it.est = { error: true }; plan(); } }
}

// Si un códec falla en este dispositivo (pasa en algunos celulares), se marca y se prueba con el siguiente
async function withFallback(fn) {
  for (let i = 0; i < 3; i++) {
    const k = await pickCodec();
    try { return await fn(); }
    catch (e) {
      if (!isEncoderError(e) || (k.codec === 'avc' && k.hw !== 'prefer-hardware')) throw e;
      console.warn('códec falló', k.codec, e);
      BAD.add(k.codec === 'avc' ? 'avc-hw' : k.codec); sampleCache.clear();
    }
  }
  return fn();
}
const isEncoderError = e => e && !cancelled && /encod|configure|codec|not supported|NotSupported|OperationError/i.test(String(e.name) + ' ' + String(e.message));

// Escritura del resultado: en disco (carpeta o "guardar como") o en memoria
async function openSink(sink, name, type) {
  if (sink.dir) { const fh = await sink.dir.getFileHandle(name, { create: true }); return { fh, w: await fh.createWritable() }; }
  if (sink.handle) return { fh: sink.handle, w: await sink.handle.createWritable() };
  return null;
}
async function finishOut(it, s, target, name, type) {
  let file;
  if (s) file = await s.fh.getFile();
  else file = new File([target.buffer], name, { type });
  const out = { size: file.size, file, name, type, url: URL.createObjectURL(file), saved: !!s };
  out.share = !!(navigator.canShare && (() => { try { return navigator.canShare({ files: [file] }); } catch (e) { return false; } })());
  return out;
}

async function runVideo(it, sink) {
  const X = ctxOf(it), name = baseName(it.file.name) + T('sufCompressed') + '.mp4';
  const t0 = performance.now();
  const el = () => (performance.now() - t0) / 1000;
  phase(opt.vmode === 'q' ? T('preparing') : T('analyzing'));
  const tb = targetBytes(it);
  let cfg = await withFallback(() => opt.vmode === 'q' ? qualityConfig(X) : sizeConfig(X, tb, n => { phase(T('analyzingN', { n })); prog(it, Math.min(0.04, n * 0.006), el(), '—'); }));
  if (cancelled) throw new Error('cancelado');
  let tries = 0, out = null;
  for (;;) {
    const c = cfg.c;
    const qn = c.q == null ? '' : ' (' + T(QP[c.codec].alta >= c.q ? 'qAlta' : QP[c.codec].media >= c.q ? 'qMedia' : QP[c.codec].baja >= c.q ? 'qBaja' : 'qReduced') + ')';
    phase((tries ? T('adjusting') : T('compressing')) + `: ${CODEC_NAME[c.codec]}, ${rotDeg() % 180 ? c.H + '×' + c.W : c.W + '×' + c.H}${qn}…`);
    const s = await openSink(sink, name, 'video/mp4');
    const input = mkInput(it.file);
    const target = s ? new M.StreamTarget(s.w, { chunked: true }) : new M.BufferTarget();
    const output = new M.Output({ format: new M.Mp4OutputFormat(s ? {} : { fastStart: 'in-memory' }), target });
    const ts = performance.now();
    try {
      conv = await M.Conversion.init({ input, output, ...trimOpt(X), video: vOpts(c, X), audio: tr => cfg.ap.plan.get(tr.id) || { discard: true } });
      if (!conv.isValid) throw new Error(T('cantConvert') + ' (' + conv.discardedTracks.map(d => d.reason).join(', ') + ')');
      conv.onProgress = (p, done) => { const e = (performance.now() - ts) / 1000; prog(it, p, e, done && e > 1 ? dec((done / e).toFixed(1)) + '×' : '—'); };
      await conv.execute();
    } catch (e) {
      if (s) { try { await s.w.abort?.(); } catch (x) {} if (sink.handle) try { await s.fh.remove(); } catch (x) {} else try { await sink.dir.removeEntry(name); } catch (x) {} }
      // si el códec falla en este dispositivo, se prueba con el siguiente
      if (isEncoderError(e) && tries < 3) {
        console.warn('códec falló', c.codec, e);
        BAD.add(c.codec === 'avc' && c.hw === 'prefer-hardware' ? 'avc-hw' : c.codec); sampleCache.clear(); tries++;
        cfg = await withFallback(() => opt.vmode === 'q' ? qualityConfig(X) : sizeConfig(X, tb));
        continue;
      }
      throw e;
    } finally { conv = null; try { input.dispose(); } catch (e) {} }
    if (cancelled) throw new Error('cancelado');
    out = await finishOut(it, s, target, name, 'video/mp4');
    if (opt.vmode === 's' && out.size > tb && tries < 4) {
      tries++; URL.revokeObjectURL(out.url);
      const over = out.size / (tb * 0.95);
      if (c.q != null && c.q < QP[c.codec].max) cfg = { ...cfg, c: { ...c, q: Math.min(QP[c.codec].max, c.q + Math.max(2, Math.ceil(QP[c.codec].step * Math.log2(over) + 1))) } };
      else if (c.q == null) cfg = { ...cfg, c: { ...c, bitrate: c.bitrate / over * 0.97 } };
      else if (Math.min(c.W, c.H) > 240) cfg = { ...cfg, c: { ...c, ...dimsFor(X, Math.min(c.W, c.H) * 0.75) } };
      else break;
      continue;
    }
    break;
  }
  const c = cfg.c;
  const notes = [`${CODEC_NAME[c.codec]}, ${rotDeg() % 180 ? c.H + '×' + c.W : c.W + '×' + c.H}` + (cfg.ap.kept ? ', ' + T('audioWord') + ' ' + cfg.ap.note : ', ' + T('noAudioWord')), T('tookTime', { d: t(el()) })];
  if (out.size >= it.file.size * 0.97) notes.push(T('notSmaller'));
  else if (opt.vmode === 's' && out.size > tb) notes.push(T('couldNotFit'));
  if (it.info.subs) notes.push(T('subsLost'));
  out.note = notes.join('. ') + '.';
  out.cmp = !rotDeg();
  return out;
}

// Solo el audio (M4A)
async function runAudio(it, sink) {
  const X = ctxOf(it), name = baseName(it.file.name) + T('sufAudio') + '.m4a';
  const ap = audioPlan(X, null, true);
  if (!ap.kept) throw new Error(T('noAudioTrack'));
  phase(T('extracting'));
  const t0 = performance.now();
  const s = await openSink(sink, name, 'audio/mp4');
  const input = mkInput(it.file);
  const target = s ? new M.StreamTarget(s.w, { chunked: true }) : new M.BufferTarget();
  const output = new M.Output({ format: new M.Mp4OutputFormat(s ? {} : { fastStart: 'in-memory' }), target });
  try {
    conv = await M.Conversion.init({ input, output, ...trimOpt(X), video: { discard: true }, audio: tr => ap.plan.get(tr.id) || { discard: true } });
    if (!conv.isValid) throw new Error(T('cantConvert'));
    conv.onProgress = p => { const e = (performance.now() - t0) / 1000; prog(it, p, e, '—'); };
    await conv.execute();
  } finally { conv = null; try { input.dispose(); } catch (e) {} }
  if (cancelled) throw new Error('cancelado');
  const out = await finishOut(it, s, target, name, 'audio/mp4');
  out.note = T('audioOut', { n: ap.note }) + '.';
  return out;
}

// ---------- GIF ----------
async function gifOpen(f) {
  const data = await f.arrayBuffer();
  const dc = new ImageDecoder({ data, type: 'image/gif' });
  await dc.tracks.ready; await dc.completed;
  const n = dc.tracks.selectedTrack.frameCount;
  const dur = [];
  let w = 0, h = 0, alpha = false;
  const probe = new OffscreenCanvas(64, 64), pc = probe.getContext('2d', { willReadFrequently: true });
  for (let i = 0; i < n; i++) {
    const { image } = await dc.decode({ frameIndex: i });
    if (!i) { w = image.displayWidth; h = image.displayHeight; }
    let d = (image.duration || 0) / 1000; if (d < 20) d = 100;
    dur.push(d);
    if (i < 3 && !alpha) { pc.clearRect(0, 0, 64, 64); pc.drawImage(image, 0, 0, 64, 64); const px = pc.getImageData(0, 0, 64, 64).data; for (let p = 3; p < px.length; p += 4) if (px[p] < 128) { alpha = true; break; } }
    image.close();
  }
  return { dec: dc, n, dur, w, h, alpha, total: dur.reduce((a, b) => a + b, 0) };
}
// Fuente de cuadros para el motor de GIF
const gifSrcFromDecoder = info => ({ ...info, draw: async (i, cx, W, H) => { const { image } = await info.dec.decode({ frameIndex: i }); cx.clearRect(0, 0, W, H); cx.drawImage(image, 0, 0, W, H); image.close(); } });
const GIF_MAX_SECS = 30;
async function gifSrcFromVideo(it, onProg) {
  const X = ctxOf(it), cap = +$('gmax').value || 480;
  const secs = Math.min(X.dur, GIF_MAX_SECS), fps = Math.min(12, it.info.fps);
  const big = Math.max(it.info.w, it.info.h), k = Math.min(1, Math.min(480, cap) / big);
  const W = Math.max(2, Math.round(it.info.w * k)), H = Math.max(2, Math.round(it.info.h * k));
  const n = Math.max(1, Math.floor(secs * fps)), times = Array.from({ length: n }, (_, i) => X.a + i / fps);
  const input = mkInput(it.file), frames = [];
  try {
    const v = await input.getPrimaryVideoTrack();
    const sink = new M.CanvasSink(v, { width: W, height: H, fit: 'fill', poolSize: 2 });
    let i = 0;
    for await (const fr of sink.canvasesAtTimestamps(times)) {
      if (cancelled) throw new Error('cancelado');
      frames.push(fr ? await createImageBitmap(fr.canvas) : frames[frames.length - 1]);
      if (++i % 6 === 0) onProg && onProg(i / n);
    }
  } finally { try { input.dispose(); } catch (e) {} }
  const d = 1000 / fps;
  return {
    n: frames.length, dur: frames.map(() => d), w: W, h: H, alpha: false, total: d * frames.length, cut: X.dur > GIF_MAX_SECS + 0.05,
    draw: async (i, cx, w2, h2) => { cx.clearRect(0, 0, w2, h2); cx.drawImage(frames[i], 0, 0, w2, h2); },
    close: () => frames.forEach(f => { try { f.close(); } catch (e) {} })
  };
}

async function gifEncode(src, cfg, frames, onFrame) {
  const W = Math.max(1, Math.round(src.w * cfg.scale)), H = Math.max(1, Math.round(src.h * cfg.scale));
  const cv = new OffscreenCanvas(W, H), cx = cv.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'high';
  const draw = async i => { await src.draw(i, cx, W, H); return cx.getImageData(0, 0, W, H).data; };
  const pick = [...new Set(Array.from({ length: Math.min(8, frames.length) }, (_, k) => frames[Math.floor(k * frames.length / Math.min(8, frames.length))]))];
  const stride = Math.max(1, Math.floor(W * H * pick.length / 400000));
  const sample = []; for (const i of pick) { const px = await draw(i); for (let p = 0; p < px.length; p += 4 * stride) sample.push(px[p], px[p + 1], px[p + 2], px[p + 3]); }
  const sArr = new Uint8ClampedArray(sample);
  let pal, TI, palMatch, format;
  if (src.alpha) {
    format = 'rgba4444';
    pal = G.quantize(sArr, cfg.colors, { format, oneBitAlpha: true, clearAlpha: true, clearAlphaThreshold: 127 });
    TI = pal.findIndex(c => c[3] === 0); palMatch = pal;
  } else {
    format = 'rgb565';
    palMatch = G.quantize(sArr, cfg.colors - 1, { format });
    pal = palMatch.concat([[0, 0, 0]]); TI = pal.length - 1;
  }
  const depth = Math.max(2, Math.ceil(Math.log2(pal.length)));
  const enc = G.GIFEncoder();
  const tol2 = cfg.tol * cfg.tol * 3;
  let prev = null; const sizes = [];
  for (let j = 0; j < frames.length; j++) {
    if (cancelled) throw new Error('cancelado');
    const i0 = frames[j];
    let delay = 0; for (let k = i0; k < Math.min(src.n, i0 + cfg.step); k++) delay += src.dur[k];
    const px = await draw(i0);
    const idx = G.applyPalette(px, palMatch, format);
    const before = enc.bytesView().length;
    if (src.alpha) {
      enc.writeFrame(idx, W, H, { palette: j ? undefined : pal, delay: Math.max(20, delay), transparent: TI >= 0, transparentIndex: Math.max(0, TI), dispose: 2, colorDepth: depth, repeat: 0 });
    } else {
      if (prev) {
        for (let p = 0, q = 0; p < idx.length; p++, q += 4) {
          const pi = prev[p];
          if (idx[p] === pi) { idx[p] = TI; continue; }
          if (tol2) { const c = palMatch[pi], dr = px[q] - c[0], dg = px[q + 1] - c[1], db = px[q + 2] - c[2]; if (dr * dr + dg * dg + db * db <= tol2) { idx[p] = TI; continue; } }
          prev[p] = idx[p];
        }
      } else prev = idx.slice();
      enc.writeFrame(idx, W, H, { palette: j ? undefined : pal, delay: Math.max(20, delay), transparent: j > 0, transparentIndex: TI, dispose: 1, colorDepth: depth, repeat: 0 });
    }
    sizes.push(enc.bytesView().length - before);
    if (onFrame) { onFrame(j + 1, frames.length); if (j % 4 === 3) await tick(); }
  }
  enc.finish();
  return { bytes: enc.bytes(), sizes, W, H };
}
const outFrames = (src, step) => { const a = []; for (let i = 0; i < src.n; i += step) a.push(i); return a; };
async function gifEstimate(src, cfg) {
  const all = outFrames(src, cfg.step);
  if (all.length <= 24) return (await gifEncode(src, cfg, all)).bytes.length;
  const segs = 3, L = 5, firsts = [], rest = [];
  for (let s = 0; s < segs; s++) {
    const st = Math.floor(s * (all.length - L) / (segs - 1));
    const r = await gifEncode(src, cfg, all.slice(st, st + L));
    firsts.push(r.sizes[0]); rest.push(...r.sizes.slice(1));
  }
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  return 800 + avg(firsts) + avg(rest) * (all.length - 1) * 1.05;
}
const PROFILES = [
  { colors: 256, tol: 2, step: 1, keep: 0.8 },
  { colors: 128, tol: 6, step: 1, keep: 0.7 },
  { colors: 96, tol: 10, step: 2, keep: 0.6 },
  { colors: 64, tol: 14, step: 2, keep: 0.45 },
  { colors: 48, tol: 18, step: 3, keep: 0 }
];
const gifCap = src => { const m = +$('gmax').value, big = Math.max(src.w, src.h); return Math.min(1, m ? m / big : 1); };

async function runGif(it, sink) {
  const t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
  let src, fromVideo = it.kind === 'video';
  if (fromVideo) { phase(T('readingFrames')); src = await gifSrcFromVideo(it, p => prog(it, p * 0.2, el(), '—')); }
  else src = gifSrcFromDecoder(it.info);
  const base0 = fromVideo ? 0.2 : 0;
  try {
    const tb = targetBytes(it), target = tb * 0.97;
    phase(T('gifSearching'));
    const cap = gifCap(src), minScale = Math.min(cap, 32 / Math.max(src.w, src.h));
    let best = null, tries = 0;
    const totalTries = PROFILES.length * 6, P = x => base0 + (1 - base0) * x;
    for (const pr of PROFILES) {
      if (src.n < 3 && pr.step > 1) continue;
      const step = Math.min(pr.step, Math.max(1, Math.floor(src.n / 2)));
      const cfg = s => ({ scale: s, step, colors: pr.colors, tol: pr.tol });
      let lo = minScale, hi = cap, fit = null;
      tries++; prog(it, P(tries / totalTries * 0.35), el(), String(tries));
      if (await gifEstimate(src, cfg(hi)) <= target) fit = hi;
      else {
        for (let k = 0; k < 5; k++) {
          const mid = Math.sqrt(lo * hi);
          tries++; prog(it, P(Math.min(0.35, tries / totalTries * 0.35)), el(), String(tries));
          if (await gifEstimate(src, cfg(mid)) <= target) { fit = mid; lo = mid; } else hi = mid;
        }
      }
      if (fit) { best = cfg(fit); if (fit >= pr.keep * cap) break; }
    }
    if (!best) best = { scale: minScale, step: Math.min(3, src.n), colors: 32, tol: 20 };
    let res = null, cfgUsed = best, grew = false;
    for (let attempt = 0; attempt < 4; attempt++) {
      phase(attempt ? T('gifAdjust') : T('gifMaking'));
      const base = 0.35 + attempt * 0.1;
      const r = await gifEncode(src, best, outFrames(src, best.step), (j, N) => prog(it, P(Math.min(0.99, base + (1 - base) * j / N)), el(), (attempt + 1) + ''));
      const size = r.bytes.length, fits = size <= tb;
      if (fits || !res || res.bytes.length > tb) { res = r; cfgUsed = best; }
      if (fits) {
        if (grew || size >= target * 0.85 || best.scale >= cap) break;
        grew = true;
        best = { ...best, scale: Math.min(cap, best.scale * Math.sqrt(target / size) * 0.98) };
      } else {
        if (grew || best.scale <= minScale) break;
        best = { ...best, scale: Math.max(minScale, best.scale * Math.sqrt(target / size) * 0.97) };
      }
    }
    best = cfgUsed;
    const name = baseName(it.file.name) + (fromVideo ? '' : T('sufCompressed')) + '.gif';
    const s = await openSink(sink, name, 'image/gif');
    if (s) { await s.w.write(new Blob([res.bytes], { type: 'image/gif' })); await s.w.close(); }
    const out = await finishOut(it, s, { buffer: res.bytes }, name, 'image/gif');
    const fps = Math.round(outFrames(src, best.step).length / (src.total / 1000));
    out.note = T('gifNote', { w: res.W, h: res.H, c: best.colors, n: outFrames(src, best.step).length, fps, d: t(el()) }) + (out.size > tb ? ' ' + T('gifTooBig') : '') + (src.cut ? ' ' + T('gifCut', { s: GIF_MAX_SECS }) : '');
    out.gif = true;
    return out;
  } finally { src.close && src.close(); }
}

// ---------- resumen antes de comprimir ----------
function plan() {
  const w = $('pWarn'); w.className = 'note'; w.textContent = '';
  const it = sel;
  $('pLbl').textContent = T('willNotExceed');
  if (!it || !it.info) { $('pSize').textContent = it ? '…' : '—'; $('pDet').textContent = it && it.st === 'error' ? it.err : T('pickFirst'); return; }
  const X = ctxOf(it), job = jobOf(it), tb = targetBytes(it), red = Math.max(0, Math.round((1 - tb / it.file.size) * 100));
  const batch = items.length > 1 ? ' ' + T('batchNote') : '';
  if (job === 'audio') {
    const ap = audioPlan(X, null, true);
    $('pLbl').textContent = T('willBe');
    $('pSize').textContent = ap.kept ? '≈ ' + fmt(ap.rate * X.dur + 20000) : '—';
    $('pDet').innerHTML = ap.kept ? esc(T('audioPlan', { n: ap.note })) : esc(T('noAudioTrack'));
    if (batch) w.textContent = batch.trim();
    return;
  }
  if (job === 'compress') {
    const subs = it.info.subs ? T('subsLost') : '';
    if (opt.vmode === 'q') {
      $('pLbl').textContent = T('willWeigh');
      const e = it.est;
      if (!e) { $('pSize').textContent = T('calculating'); $('pDet').textContent = T('calcDetail'); }
      else if (e.error) { $('pSize').textContent = '—'; $('pDet').textContent = T('calcFailed'); }
      else {
        const c = e.c, r = Math.round((1 - e.bytes / it.file.size) * 100);
        $('pSize').textContent = fmt(e.bytes);
        $('pDet').innerHTML = `${esc(CODEC_NAME[c.codec])}, <b>${rotDeg() % 180 ? c.H + '×' + c.W : c.W + '×' + c.H}</b>` + (e.ap.kept ? ` · ${esc(T('audioWord'))} ${esc(e.ap.note)}` : ' · ' + esc(T('noAudioWord'))) + `<br>${esc(T('original'))}: ${esc(fmt(it.file.size))} → ` + (r > 0 ? T('reducedBy', { p: r }) : `<b>${esc(T('notReduced'))}</b>`);
        if (e.bytes >= it.file.size * 0.85) { w.textContent = T('alreadyCompressed'); w.classList.add('bad'); }
      }
      w.textContent = [w.textContent, subs, batch.trim()].filter(Boolean).join(' ');
      return;
    }
    $('pSize').textContent = fmt(tb);
    $('pDet').innerHTML = esc(T('sizeModeDetail')) + `<br>${esc(T('original'))}: ${esc(fmt(it.file.size))} → ` + T('reducedBy', { p: red });
    const bps = tb * 8 * 0.9 / X.dur, px360 = 360 * 640 * Math.min(it.info.fps, 60);
    if (bps / px360 < 0.035) { w.textContent = T('tooLowVideo'); w.classList.add('bad'); }
    if (tb >= it.file.size * 0.95) { w.textContent = T('alreadySmall'); w.classList.add('bad'); }
    w.textContent = [w.textContent, subs, batch.trim()].filter(Boolean).join(' ');
    return;
  }
  // GIF (de un GIF o de un video)
  $('pSize').textContent = fmt(tb);
  if (it.kind === 'gif') {
    const cap = gifCap(it.info);
    $('pDet').innerHTML = `${esc(T('original'))}: <b>${it.info.w}×${it.info.h}</b>, ${esc(T('frames', { n: it.info.n }))}, ${esc(fmt(it.file.size))}<br>` + T('reducedBy', { p: red }) + (cap < 1 ? ' · ' + esc(T('atMost', { w: Math.round(it.info.w * cap), h: Math.round(it.info.h * cap) })) : '');
    if (tb >= it.file.size * 0.95) { w.textContent = T('alreadySmall'); w.classList.add('bad'); }
  } else {
    $('pDet').innerHTML = esc(T('gifFromVideoPlan', { d: t(Math.min(X.dur, GIF_MAX_SECS)) }));
    if (X.dur > GIF_MAX_SECS + 0.05) { w.textContent = T('gifCut', { s: GIF_MAX_SECS }); w.classList.add('bad'); }
  }
  if (tb < 60 * KiB) { w.textContent = T('tooLowGif'); w.classList.add('bad'); }
  if (batch) w.textContent = [w.textContent, batch.trim()].filter(Boolean).join(' ');
}

// ---------- comprimir ----------
$('go').addEventListener('click', run);
$('cancel').addEventListener('click', async () => { cancelled = true; $('cancel').disabled = true; $('cancel').textContent = T('cancelling'); try { conv && await conv.cancel(); } catch (e) {} try { sampConv && await sampConv.cancel(); } catch (e) {} });
window.addEventListener('beforeunload', e => { if (busy) { e.preventDefault(); e.returnValue = ''; } });

function phase(s) { $('phase').textContent = s; }
let curItem = null, curStart = 0;
function prog(it, p, el, spd) {
  it.pct = p;
  const pct = Math.min(100, p * 100);
  $('fill').style.width = pct.toFixed(1) + '%';
  $('bar').setAttribute('aria-valuenow', Math.round(pct));
  $('sPct').textContent = Math.floor(pct) + ' %';
  $('sEl').textContent = t(el);
  $('sLeft').textContent = p > 0.02 && el > 3 ? t(el * (1 - p) / p) : T('calculatingShort');
  $('sSpd').textContent = spd;
  const li = document.querySelector(`.qi[data-id="${it.id}"]`);
  if (li) { const bar = li.querySelector('.qbar i'); if (bar) bar.style.width = pct.toFixed(1) + '%'; const m = li.querySelector('.meta'); if (m) m.innerHTML = statusText(it); }
}

async function run() {
  const todo = items.filter(x => x.st === 'ready' || x.st === 'cancel');
  if (!todo.length || busy) return;
  // dónde guardar: un archivo de video → "Guardar como"; varios → una carpeta
  let sink = {};
  const bigOne = todo.length === 1 && todo[0].kind === 'video' && jobOf(todo[0]) === 'compress';
  try {
    if (bigOne && window.showSaveFilePicker) {
      const name = baseName(todo[0].file.name) + T('sufCompressed') + '.mp4';
      sink.handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: T('mp4Video'), accept: { 'video/mp4': ['.mp4'] } }] });
    } else if (todo.length > 1 && window.showDirectoryPicker) {
      sink.dir = await window.showDirectoryPicker({ id: 'compresor', mode: 'readwrite' });
    }
  } catch (e) { if (e && e.name === 'AbortError') return; sink = {}; }
  busy = true; cancelled = false;
  closeCompare();
  $('ready').classList.add('hidden'); $('working').classList.remove('hidden'); $('runerr').classList.add('hidden'); $('summary').classList.add('hidden');
  $('cancel').disabled = false; $('cancel').textContent = T('cancel');
  try { wake = await navigator.wakeLock?.request('screen'); } catch (e) {}
  const t0 = performance.now();
  let okN = 0, inBytes = 0, outBytes = 0, errs = 0;
  try {
    for (let k = 0; k < todo.length; k++) {
      const it = todo[k];
      if (cancelled) break;
      if (!items.includes(it)) continue;
      it.st = 'work'; it.pct = 0; it.err = '';
      $('fileN').textContent = todo.length > 1 ? T('fileOf', { i: k + 1, n: todo.length, name: it.file.name }) : it.file.name;
      render(); prog(it, 0, 0, '—');
      $('sSpdL').textContent = gifJob(it) ? T('attempt') : T('speed');
      try {
        const job = jobOf(it);
        const out = job === 'gif' ? await runGif(it, sink) : job === 'audio' ? await runAudio(it, sink) : await runVideo(it, sink);
        it.out = out; it.st = 'done'; okN++; inBytes += it.file.size; outBytes += out.size;
        if (!out.saved && !sink.dir && !sink.handle) { const a = document.createElement('a'); a.href = out.url; a.download = out.name; document.body.appendChild(a); a.click(); a.remove(); }
      } catch (e) {
        if (cancelled) { it.st = 'cancel'; break; }
        console.error(e); errs++;
        it.st = 'error';
        it.err = e && /browser|navegador|audio/i.test(e.message) ? e.message : T('failed', { m: (e && e.message) || e });
      }
      render();
    }
  } finally {
    busy = false;
    items.forEach(x => { if (x.st === 'work') x.st = 'cancel'; });
    try { wake && await wake.release(); } catch (e) {} wake = null;
    $('working').classList.add('hidden'); $('ready').classList.remove('hidden');
    render();
  }
  const secs = (performance.now() - t0) / 1000;
  if (okN) {
    const where = sink.dir ? T('savedFolder', { f: sink.dir.name }) : sink.handle ? T('savedAs', { f: sink.handle.name }) : T('savedDownloads');
    $('sumTitle').textContent = okN > 1 ? T('doneN', { n: okN, a: fmt(inBytes), b: fmt(outBytes) }) : T('done1', { b: fmt(outBytes) });
    $('sumText').textContent = `${where} ${T('tookTime', { d: t(secs) })}.` + (errs ? ' ' + T('someFailed', { n: errs }) : '') + (cancelled ? ' ' + T('stoppedRest') : '');
    $('summary').classList.remove('hidden');
    const single = items.find(x => x.st === 'done' && x.out && x.out.cmp && todo.includes(x));
    if (single && todo.length === 1) openCompare(single);
    if (todo.length === 1 && todo[0].out && todo[0].out.gif) showGifCompare(todo[0]);
  } else if (!cancelled && errs) {
    $('runerr').textContent = todo.length === 1 ? todo[0].err : T('allFailed');
    $('runerr').classList.remove('hidden');
  }
}

// ---------- comparar resultado ----------
let cmp = null, cmpGen = 0;
function closeCompare() {
  $('compare').classList.add('hidden'); $('compare').dataset.id = '';
  const v = $('cmpVideo'); v.pause(); v.removeAttribute('src'); v.load();
  if (cmp) { try { cmp.inA.dispose(); cmp.inB.dispose(); } catch (e) {} cmp = null; }
  $('gifcmp').classList.add('hidden');
}
$('cmpClose').addEventListener('click', closeCompare);
function showGifCompare(it) {
  $('gifcmp').classList.remove('hidden');
  $('imgA').src = it.thumb; $('capA').textContent = `${T('original')} · ${fmt(it.file.size)}`;
  $('imgB').src = it.out.url; $('capB').textContent = `${T('result')} · ${fmt(it.out.size)}`;
}
async function openCompare(it) {
  if (it.out && it.out.gif) { closeCompare(); showGifCompare(it); $('gifcmp').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); return; }
  closeCompare();
  const box = $('compare'); box.classList.remove('hidden'); box.dataset.id = it.id;
  $('cmpTitle').textContent = T('cmpTitle', { n: it.out.name });
  const v = $('cmpVideo'); v.classList.remove('hidden'); $('cmpNoPlay').classList.add('hidden');
  v.onerror = () => { v.classList.add('hidden'); $('cmpNoPlay').classList.remove('hidden'); };
  v.src = it.out.url;
  const X = ctxOf(it);
  try {
    const inA = mkInput(it.file), inB = mkInput(it.out.file);
    const vb = await inB.getPrimaryVideoTrack(), va = await inA.getPrimaryVideoTrack();
    const W = Math.min(1280, vb.displayWidth), H = Math.round(W * vb.displayHeight / vb.displayWidth);
    cmp = { it, inA, inB, a: new M.CanvasSink(va, { width: W, height: H, fit: 'fill', poolSize: 1 }), b: new M.CanvasSink(vb, { width: W, height: H, fit: 'fill', poolSize: 1 }), offset: X.a, dur: await inB.computeDuration() };
    const r = $('cmpTime'); r.max = Math.max(0.1, cmp.dur - 0.1); r.step = Math.max(0.04, cmp.dur / 1000); r.value = Math.min(cmp.dur * 0.3, cmp.dur - 0.1);
    await drawCompare();
  } catch (e) { console.warn(e); }
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function drawCompare() {
  if (!cmp) return;
  const g = ++cmpGen, tm = +$('cmpTime').value;
  $('cmpT').textContent = tPrec(tm);
  const [fa, fb] = [await cmp.a.getCanvas(tm + cmp.offset), await cmp.b.getCanvas(tm)];
  if (g !== cmpGen || !fa || !fb) return;
  for (const [id, fr] of [['cA', fa], ['cB', fb]]) { const c = $(id); c.width = fr.canvas.width; c.height = fr.canvas.height; c.getContext('2d').drawImage(fr.canvas, 0, 0); }
}
let cmpTimer = null;
$('cmpTime').addEventListener('input', () => { clearTimeout(cmpTimer); cmpTimer = setTimeout(drawCompare, 60); });
const setSplit = p => { p = Math.max(0, Math.min(100, p)); $('cmpWrap').style.setProperty('--split', p + '%'); $('cmpSplit').value = p; };
$('cmpSplit').addEventListener('input', e => setSplit(+e.target.value));
let dragging = false;
const splitFromEvent = e => { const r = $('cmpWrap').getBoundingClientRect(); setSplit((e.clientX - r.left) / r.width * 100); };
$('cmpWrap').addEventListener('pointerdown', e => { dragging = true; $('cmpWrap').setPointerCapture(e.pointerId); splitFromEvent(e); });
$('cmpWrap').addEventListener('pointermove', e => { if (dragging) splitFromEvent(e); });
$('cmpWrap').addEventListener('pointerup', () => { dragging = false; });
$('cmpZoom').addEventListener('click', () => { const z = $('cmpWrap').classList.toggle('zoom'); $('cmpZoom').setAttribute('aria-pressed', z); });

// ---------- idioma ----------
document.addEventListener('langchange', () => { render(); if (cmp) $('cmpTitle').textContent = T('cmpTitle', { n: cmp.it.out.name }); });

render();
}
