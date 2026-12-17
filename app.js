'use strict';
{
const M = window.Mediabunny, G = window.GifEnc, T = window.T;
const $ = id => document.getElementById(id);
const KiB = 1024, MiB = 1048576;
const CAN_VIDEO = !!M && typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined';
const CAN_GIF = !!G && typeof OffscreenCanvas !== 'undefined';
const CAN_GIFDEC = CAN_GIF && typeof ImageDecoder !== 'undefined';
const CAN_IMG = typeof createImageBitmap !== 'undefined' && typeof OffscreenCanvas !== 'undefined';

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
const ACT0 = { video: 'compress', gif: 'gif', img: 'bg' };
const opt = { act: { ...ACT0 }, vmode: 'q', qual: 'media', vt: { v: 300, u: 'MB' }, gt: { v: 10, u: '%' }, imt: { v: 500, u: 'KB' } };
const CHIPS = {
  video: [[10, 'MB', 'chipDiscord'], [25, 'MB', 'chipMail'], [50, 'MB', ''], [100, 'MB', ''], [300, 'MB', ''], [50, '%', 'chipOrig']],
  gif: [[256, 'KB', 'chipEmoji'], [512, 'KB', 'chipSticker'], [1, 'MB', ''], [2, 'MB', ''], [5, 'MB', ''], [8, 'MB', 'chipProfile'], [10, '%', 'chipOrig']],
  img: [[100, 'KB', 'chipWeb'], [200, 'KB', ''], [500, 'KB', ''], [1, 'MB', ''], [2, 'MB', ''], [50, '%', 'chipOrig']]
};
// Qué se puede hacer con cada tipo de archivo
const ACTIONS = {
  video: [['compress', 'aCompress', 'aCompressS'], ['gif', 'aGif', 'aGifS'], ['audio', 'aAudio', 'aAudioS'], ['frames', 'aFrames', 'aFramesS']],
  gif: [['gif', 'aGifC', 'aGifCS'], ['gifbg', 'aBg', 'aBgGifS']],
  img: [['bg', 'aBg', 'aBgS'], ['up', 'aUp', 'aUpS'], ['img', 'aImg', 'aImgS']]
};
const jobOf = it => (it && it.kind && opt.act[it.kind]) || 'compress';   // compress | gif | audio | frames | gifbg | bg | up | img
const gifJob = it => { const j = jobOf(it); return j === 'gif' || j === 'gifbg'; };
const tgtKey = it => gifJob(it) ? 'gt' : jobOf(it) === 'img' ? 'imt' : 'vt';
const tgtOf = it => opt[tgtKey(it)];
const targetBytes = it => { const g = tgtOf(it); return g.u === '%' ? it.file.size * g.v / 100 : g.v * (g.u === 'MB' ? MiB : KiB); };
const SPEED_JOBS = ['compress', 'gif', 'audio', 'gifbg'];
const spdOf = it => SPEED_JOBS.includes(jobOf(it)) ? (+$('speed').value || 1) : 1;
const ctxOf = it => { const i = it.info || {}, cr = it.crop || null; return { file: it.file, info: it.info, a: it.trim ? it.trim.a : 0, b: it.trim ? it.trim.b : (i.dur || 0), get dur() { return Math.max(0.1, this.b - this.a); }, trimmed: !!it.trim && (it.trim.a > 0.05 || it.trim.b < i.dur - 0.05), crop: cr, w: cr ? cr.w : i.w, h: cr ? cr.h : i.h, spd: spdOf(it) }; };
const cropOpt = c => ({ left: c.x, top: c.y, width: c.w, height: c.h });
const mergeOn = () => $('merge').checked && opt.act.video === 'compress' && items.filter(x => x.kind === 'video' && x.st !== 'error').length > 1;
let aiP = null;
const loadAI = () => aiP || (aiP = import('./ai.js').catch(e => { aiP = null; throw e; }));
const store = {
  get: k => { try { return JSON.parse(localStorage.getItem('compresor.' + k)); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem('compresor.' + k, JSON.stringify(v)); } catch (e) {} }
};

if (!CAN_VIDEO && !CAN_GIF) $('nosupport').classList.remove('hidden');

// ---------- instalar (como Sazón) ----------
// El botón se ve siempre (menos dentro de la app ya instalada): si el navegador deja instalar directo, lo hace;
// si no (iPhone, Samsung, dentro de WhatsApp…), muestra los pasos para ese celular.
let deferred = null;
const UA = navigator.userAgent;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
const inApp = /FBAN|FBAV|Instagram|WhatsApp|Line\/|; wv\)/i.test(UA);
const samsung = /SamsungBrowser/i.test(UA);
const phone = isIOS || /Android|Mobile/i.test(UA);
function paintInst() {
  const show = !standalone();
  $('install').classList.toggle('hidden', !show);
  $('instBox').classList.toggle('hidden', !show || !phone || Date.now() < (store.get('instLater') || 0));
}
function instSteps() {
  if (inApp) return ['instInApp1', 'instInApp2', 'instInApp3'];
  if (isIOS && /CriOS|FxiOS|EdgiOS/.test(UA)) return ['instIosOther1', 'instIosOther2', 'instIosOther3'];
  if (isIOS) return ['instIos1', 'instIos2', 'instIos3', 'instIos4'];
  if (samsung) return ['instSam1', 'instSam2', 'instSam3'];
  if (phone) return ['instAnd1', 'instAnd2', 'instAnd3', 'instAnd4'];
  return ['instPc1', 'instPc2', 'instPc3'];
}
async function instalar() {
  if (deferred) { deferred.prompt(); try { await deferred.userChoice; } catch (e) {} deferred = null; paintInst(); return; }
  setHTML($('instSteps'), instSteps().map(k => `<li>${esc(T(k))}</li>`).join(''));
  $('instDlg').showModal ? $('instDlg').showModal() : $('instDlg').setAttribute('open', '');
}
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; paintInst(); });
window.addEventListener('appinstalled', () => { deferred = null; store.set('instLater', Date.now() + 3650 * 864e5); paintInst(); });
$('install').addEventListener('click', instalar);
$('instGo').addEventListener('click', instalar);
$('instNo').addEventListener('click', () => { store.set('instLater', Date.now() + 7 * 864e5); paintInst(); });
$('instOk').addEventListener('click', () => $('instDlg').close ? $('instDlg').close() : $('instDlg').removeAttribute('open'));
$('instDlg').addEventListener('click', e => { if (e.target === $('instDlg')) $('instDlg').close(); });
paintInst();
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

const IMG_RE = /\.(png|jpe?g|jfif|webp|bmp|avif)$/i;
async function kindOf(f) {
  if (await isGif(f)) return 'gif';
  if ((f.type && f.type.startsWith('image/')) || IMG_RE.test(f.name)) return 'img';
  return 'video';
}
async function imgOpen(f) {
  const bmp = await createImageBitmap(f);
  const w = bmp.width, h = bmp.height, c = new OffscreenCanvas(Math.min(64, w), Math.min(64, h)), cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0, c.width, c.height);
  const px = cx.getImageData(0, 0, c.width, c.height).data; let alpha = false;
  for (let p = 3; p < px.length; p += 4) if (px[p] < 250) { alpha = true; break; }
  return { bmp, w, h, alpha };
}

function addFiles(list) {
  if (busy) return;
  const added = list.map(f => ({ id: ++uid, file: f, kind: null, info: null, trim: null, crop: null, st: 'read', est: null, out: null, err: '', thumb: '' }));
  items.push(...added);
  if (!sel || !items.includes(sel)) sel = added[0];
  else if (added.length === items.length) sel = added[0];
  render();
  (async () => { for (const it of added) await openItem(it); })();
}

async function openItem(it) {
  try {
    it.kind = await kindOf(it.file);
    if (it.kind === 'gif') {
      if (!CAN_GIFDEC) throw new Error(T('noGifBrowser'));
      it.info = await gifOpen(it.file);
      it.thumb = URL.createObjectURL(it.file);
    } else if (it.kind === 'img') {
      if (!CAN_IMG) throw new Error(T('noImgBrowser'));
      it.info = await imgOpen(it.file);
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
    it.err = e && /browser|navegador/i.test(e.message) ? e.message : T(it.kind === 'gif' ? 'cantReadGif' : it.kind === 'img' ? 'cantReadImg' : 'cantReadVideo');
  }
  if (!items.includes(it)) return disposeItem(it);
  render();
  if (it === sel) { drawTrimFrames(); drawCropFrame(); refreshEstimate(); }
}

function disposeItem(it) {
  try { it.info && it.info.dec && it.info.dec.close(); } catch (e) {}
  try { it.info && it.info.bmp && it.info.bmp.close(); } catch (e) {}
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
  if (it.st === 'merged') return T('mergedInto', { n: esc(it.mergedName) });
  const i = it.info;
  const meta = it.kind === 'gif' ? `${fmt(it.file.size)} · ${i.w}×${i.h} · ${T('frames', { n: i.n })}` : it.kind === 'img' ? `${fmt(it.file.size)} · ${i.w}×${i.h}` : `${fmt(it.file.size)} · ${t(i.dur)} · ${i.w}×${i.h} · ${Math.round(i.fps)} fps`;
  if (it.st === 'work') return meta + ' · ' + T('working') + (it.pct != null ? ' ' + Math.floor(it.pct * 100) + ' %' : '');
  if (it.st === 'done') return `${fmt(it.file.size)} → <b>${fmt(it.out.size)}</b>` + (it.out.size < it.file.size ? ` (${T('less', { p: Math.round((1 - it.out.size / it.file.size) * 100) })})` : '');
  if (it.st === 'cancel') return meta + ' · ' + T('cancelledShort');
  return meta + (it.trim && ctxOf(it).trimmed ? ' · ' + T('trimmedTo', { d: t(ctxOf(it).dur) }) : '') + (it.crop ? ' · ' + T('croppedTo', { w: it.crop.w, h: it.crop.h }) : '');
}

function renderQueue() {
  const q = $('queue');
  $('fileinfo').classList.toggle('hidden', !items.length);
  drop.classList.toggle('compact', items.length > 0);
  setHTML(q, items.map(it => {
    const kindLbl = it.kind === 'gif' ? 'GIF' : it.kind === 'video' ? T('kindVideo') : it.kind === 'img' ? T('kindImg') : '…';
    const thumb = it.thumb ? `<img src="${esc(it.thumb)}" alt="">` : `<span class="ph">${kindLbl}</span>`;
    let btns = '';
    if (it.st === 'done' && it.out) {
      if (it.out.url) btns += `<a class="mini dark" href="${esc(it.out.url)}" download="${esc(it.out.name)}">${T('download')}</a>`;
      if (it.out.share) btns += `<button class="mini" data-act="share" data-id="${it.id}">${T('share')}</button>`;
      if (it.out.cmp) btns += `<button class="mini" data-act="cmp" data-id="${it.id}">${T('seeResult')}</button>`;
    }
    if (!busy) btns += `<button class="mini ghostx" data-act="rm" data-id="${it.id}" aria-label="${esc(T('remove') + ' ' + it.file.name)}">${T('remove')}</button>`;
    const bar = it.st === 'work' ? `<div class="qbar"><i style="width:${((it.pct || 0) * 100).toFixed(1)}%"></i></div>` : '';
    return `<li class="qi ${it.st === 'merged' ? 'done' : it.st}" data-id="${it.id}" aria-current="${it === sel && items.length > 1}">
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
  if (act === 'sel') { if (sel !== it) { sel = it; render(); drawTrimFrames(); drawCropFrame(); refreshEstimate(); } }
  else if (act === 'rm' && !busy) { items = items.filter(x => x !== it); disposeItem(it); if (sel === it) sel = items[0] || null; if ($('compare').dataset.id == it.id) closeCompare(); render(); drawTrimFrames(); drawCropFrame(); refreshEstimate(); }
  else if (act === 'share') { try { await navigator.share({ files: [it.out.file], title: it.out.name }); } catch (x) {} }
  else if (act === 'cmp') openCompare(it);
});

// ---------- opciones ----------
function renderChips() {
  const k = sel ? tgtKey(sel) : 'vt', list = CHIPS[{ vt: 'video', gt: 'gif', imt: 'img' }[k]], cur = opt[k];
  setHTML($('sizes'), list.map(([v, u, s]) => `<button class="chip" data-v="${v}" data-u="${u}" aria-pressed="${v === cur.v && u === cur.u}">${v} ${u === '%' ? '%' : u}${s ? `<small>${T(s)}</small>` : ''}</button>`).join(''));
  if (document.activeElement !== $('amt')) $('amt').value = cur.v; $('unit').value = cur.u;
}
function setTarget(v, u) { opt[sel ? tgtKey(sel) : 'vt'] = { v, u }; render(); }
$('sizes').addEventListener('click', e => { const b = e.target.closest('.chip'); if (b && !busy) setTarget(+b.dataset.v, b.dataset.u); });
const custom = () => { const v = parseFloat($('amt').value); if (v > 0 && !busy) { opt[sel ? tgtKey(sel) : 'vt'] = { v, u: $('unit').value }; renderChips(); plan(); saveSettings(); } };
$('amt').addEventListener('input', custom); $('unit').addEventListener('change', custom);
const pressGroup = (id, attr, val) => $(id).querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x.dataset[attr] === val));
$('action').addEventListener('click', e => {
  const b = e.target.closest('.chip'); if (!b || busy || !sel || !sel.kind) return;
  opt.act[sel.kind] = b.dataset.a;
  if (b.dataset.a === 'gif' && sel.kind === 'video' && opt.gt.u === '%') opt.gt = { v: 5, u: 'MB' };
  render(); refreshEstimate(); drawCropFrame();
});
function renderActions(kind) {
  setHTML($('action'), (ACTIONS[kind] || ACTIONS.video).map(([a, l, sm]) => `<button class="chip" data-a="${a}" aria-pressed="${opt.act[kind] === a}"><span>${esc(T(l))}</span><small>${esc(T(sm))}</small></button>`).join(''));
}
$('vmode').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b || busy) return; opt.vmode = b.dataset.m; render(); refreshEstimate(); });
$('quals').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b || busy) return; opt.qual = b.dataset.q; render(); refreshEstimate(); });
['res', 'vfmt', 'fps', 'rot', 'mute', 'speed', 'afx', 'merge'].forEach(id => $(id).addEventListener('change', () => { render(); refreshEstimate(); }));
['gmax', 'bgModel', 'bgFill', 'bgColor', 'upScale', 'imgFmt', 'imgMax', 'frMode', 'frEvery', 'frFmt'].forEach(id => $(id).addEventListener('change', () => render()));

function render() {
  renderQueue();
  const it = sel, has = !!items.length, kind = it && it.kind ? it.kind : 'video', job = jobOf(it), isV = kind === 'video';
  $('step2').classList.toggle('dim', !has);
  renderActions(kind);
  $('actionBox').classList.toggle('hidden', !it || !it.kind);
  pressGroup('vmode', 'm', opt.vmode); pressGroup('quals', 'q', opt.qual);
  const comp = isV && job === 'compress', g = !!it && gifJob(it), audio = isV && job === 'audio', frames = isV && job === 'frames';
  const bg = job === 'bg' || job === 'gifbg', up = job === 'up', imgc = job === 'img';
  const nV = items.filter(x => x.kind === 'video' && x.st !== 'error').length;
  $('mergeBox').classList.toggle('hidden', !(isV && opt.act.video === 'compress' && nV > 1));
  const merge = mergeOn();
  $('vmodeBox').classList.toggle('hidden', !comp);
  $('qbox').classList.toggle('hidden', !(comp && opt.vmode === 'q'));
  $('sbox').classList.toggle('hidden', !(g || (comp && opt.vmode === 's') || imgc));
  $('optRow').classList.toggle('hidden', !(comp || g || imgc));
  $('vidopts').classList.toggle('hidden', !comp);
  $('gifopts').classList.toggle('hidden', !g);
  $('imgcopts').classList.toggle('hidden', !imgc);
  $('fxBox').classList.toggle('hidden', !(comp || audio || (isV && job === 'gif') || kind === 'gif'));
  $('afxWrap').classList.toggle('hidden', !(comp || audio) || (comp && $('mute').checked));
  $('bgopts').classList.toggle('hidden', !bg);
  $('bgColor').classList.toggle('hidden', $('bgFill').value !== 'custom');
  $('upopts').classList.toggle('hidden', !up);
  $('frameopts').classList.toggle('hidden', !frames);
  $('frEveryWrap').classList.toggle('hidden', $('frMode').value !== 'many');
  $('audioNote').classList.toggle('hidden', !audio);
  $('gifFromVideo').classList.toggle('hidden', !(isV && job === 'gif'));
  $('resAuto').textContent = comp && opt.vmode === 'q' ? T('resKeep') : T('resAuto');
  $('resNote').textContent = comp && opt.vmode === 'q' ? T('resNoteQ') : T('resNoteS');
  $('applyAll').classList.toggle('hidden', items.filter(x => x.kind === kind).length < 2);
  aiNote(has ? job : '');
  renderChips();
  renderTrim();
  renderCrop();
  plan();
  renderFavs();
  const ready = x => x.st === 'ready' || x.st === 'cancel';
  const todo = items.filter(ready).length, n = items.filter(x => ready(x) || x.st === 'done').length;
  const mergeN = merge ? items.filter(x => x.kind === 'video' && ready(x)).length : 0;
  $('go').disabled = busy || !todo;
  const GO = { compress: 'compress', gif: kind === 'gif' ? 'compress' : 'makeGif', audio: 'extractAudio', frames: 'goFrames', bg: 'goBg', gifbg: 'goBg', up: 'goUp', img: 'goImg' };
  $('go').textContent = !has ? T('compress') : mergeN > 1 && todo === mergeN ? T('mergeGo', { n: mergeN }) : todo > 1 ? T('processN', { n: todo }) : T(GO[job] || 'compress');
  $('readyNote').textContent = !n ? '' : kind === 'gif' ? T('noteGif') : kind === 'img' ? T('noteImg') : T('noteVideo');
  saveSettings();
}

// ---------- recortar ----------
let trimGen = 0;
function renderTrim() {
  const it = sel, show = !!it && it.kind === 'video' && it.st !== 'read' && it.st !== 'error' && !!it.info;
  $('trimbox').classList.toggle('hidden', !show);
  if (!show) return;
  $('trimHelp').textContent = T(jobOf(it) === 'frames' ? 'trimHelpFrames' : 'trimHelp');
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
  const afx = $('afx').value, fx = X.spd !== 1 || afx !== 'none';
  for (const a of X.info.atracks) {
    let o, r = 0;
    if (!a.dec) {
      if (decodable.length || !MP4_AUDIO.includes(a.codec) || X.spd !== 1) { o = { discard: true }; if (!decodable.length && X.spd !== 1) notes.push(T('audioCantSpeed')); }
      else { o = {}; r = a.br || 384000; notes.push(T('audioCopied')); }
    } else {
      const lim = limit ?? (forAudioOnly || opt.qual === 'alta' ? 192000 : 160000);
      if (!fx && a.codec === 'aac' && a.br && a.br <= Math.max(lim * 1.25, limit ? 0 : 200000)) { o = {}; r = a.br; notes.push(T('audioAacKept')); }
      else { o = { codec: 'aac', bitrate: lim, forceTranscode: true }; if (fx) o.fx = true; if (a.ch > 2) o.numberOfChannels = 2; r = lim; notes.push('AAC ' + Math.round(lim / 1000) + ' kbps'); }
    }
    plan.set(a.id, o); rate += r / 8;
  }
  if (afx !== 'none' && decodable.length) notes.push(T(afx === 'clean' ? 'afxNoteClean' : 'afxNoteNorm'));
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
  const sh = Math.min(X.w, X.h), k = Math.min(1, short / sh);
  return k >= 1 ? { W: X.w, H: X.h, scaled: false } : { W: even(X.w * k), H: even(X.h * k), scaled: true };
}
function resCandidates(X) {
  const sh = Math.min(X.w, X.h), r = $('res').value;
  if (opt.vmode === 'q' || r === 'orig') return [r === 'auto' || r === 'orig' ? sh : Math.min(sh, +r)];
  if (r !== 'auto') return [Math.min(sh, +r)];
  return [...new Set([sh, 1080, 720, 540, 480, 360, 240].filter(x => x <= sh))];
}
const outFps = X => { const f = +$('fps').value; return f && f < X.info.fps - 0.5 ? f : 0; };
const rotDeg = () => +$('rot').value || 0;
// La zona se marca sobre la imagen sin girar; Mediabunny gira primero (en sentido horario) y recorta después
function rotCrop(c, W, H, deg) {
  switch (((deg % 360) + 360) % 360) {
    case 90: return { x: H - c.y - c.h, y: c.x, w: c.h, h: c.w };
    case 180: return { x: W - c.x - c.w, y: H - c.y - c.h, w: c.w, h: c.h };
    case 270: return { x: c.y, y: W - c.x - c.w, w: c.h, h: c.w };
    default: return c;
  }
}

function vOpts(c, X) {
  const o = { codec: c.codec, forceTranscode: true, hardwareAcceleration: c.hw, keyFrameInterval: 5 };
  if (c.scaled) {
    // con giro de 90/270 el ancho y alto de salida se intercambian
    if (rotDeg() % 180) { o.width = c.H; o.height = c.W; } else { o.width = c.W; o.height = c.H; }
    o.fit = 'contain';
  }
  if (X.crop) o.crop = cropOpt(rotCrop(X.crop, X.info.w, X.info.h, rotDeg()));
  const f = outFps(X);
  if (X.spd !== 1) o.process = speedProc(X.spd, f || Math.min(60, X.info.fps)); else if (f) o.frameRate = f;
  if (rotDeg()) o.rotate = rotDeg();
  o.bitrate = c.q != null ? new M.Quality({ quantizer: c.q }) : Math.round(c.bitrate);
  return o;
}
// Cambia la velocidad: reparte de nuevo los tiempos de los cuadros y, al acelerar, descarta los que sobran
function speedProc(spd, fpsCap) {
  let base = null, last = -1e9; const gap = 1 / fpsCap * 0.98;
  return smp => {
    if (base === null) base = smp.timestamp;
    const nt = base + (smp.timestamp - base) / spd;
    if (nt - last < gap) return null;
    last = nt; smp.setTimestamp(nt); smp.setDuration(spd > 1 ? 1 / fpsCap : smp.duration / spd);
    return smp;
  };
}
function fallbackBitrate(X, c, q) { const px = c.W * c.H * Math.min(outFps(X) || X.info.fps, 60) / 30; return Math.round(3.2e6 * Math.pow(px / 2073600, 0.95) * ({ alta: 1.6, media: 1.1, baja: 0.75 })[q]); }
const trimOpt = X => X.trimmed ? { trim: { start: X.a, end: X.b } } : {};

// Codifica unos tramos cortos repartidos por el video y devuelve bytes por segundo de video
const sampleCache = new Map();
function sampleRate(X, c, g) {
  const key = [X.file.name, X.file.size, X.file.lastModified, X.a, X.b, c.codec, c.W, c.H, c.q, c.bitrate, outFps(X), rotDeg(), X.spd, X.crop ? [X.crop.x, X.crop.y, X.crop.w, X.crop.h].join(',') : ''].join('|');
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
  return { c, ap, bytes: (vr + ap.rate / X.spd) * X.dur * 1.003 + 50000 };
}

async function sizeConfig(X, tb, onStep) {
  const k = await pickCodec(), T2 = QP[k.codec];
  const total = tb * 0.95 / X.dur;
  const nA = X.info.atracks.filter(a => a.dec).length || 1;
  const aBudget = Math.min(128000, Math.max(32000, Math.round(total * X.spd * 8 * 0.1 / 8000) * 8000));
  const ap = audioPlan(X, X.info.audio ? (Math.round(aBudget / nA / 8000) * 8000 || 32000) : null);
  const vt = Math.max(2500, total - ap.rate / X.spd);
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
    return { c: { ...c, q }, ap, bytes: (r + ap.rate / X.spd) * X.dur };
  }
  return { c: last || { ...k, ...dimsFor(X, cands[cands.length - 1]), q: T2.max }, ap, bytes: tb };
}

// Estimación que se muestra antes de comprimir
let estGen = 0;
async function refreshEstimate() {
  const it = sel;
  if (!it || it.kind !== 'video' || !it.info || it.st === 'error' || it.st === 'read' || jobOf(it) !== 'compress' || opt.vmode !== 'q' || busy || mergeOn()) return;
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
  const aOpts = await audioFxOpts(it, X, () => cfg.ap, p => prog(it, p * 0.03, el(), '—'));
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
      conv = await M.Conversion.init({ input, output, ...trimOpt(X), video: vOpts(c, X), audio: aOpts });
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
  if (X.spd !== 1) notes.push(T('speedNote', { s: dec(String(X.spd)) }));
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
  const t0 = performance.now();
  const aOpts = await audioFxOpts(it, X, () => ap, p => prog(it, p * 0.05, (performance.now() - t0) / 1000, '—'));
  phase(T('extracting'));
  const s = await openSink(sink, name, 'audio/mp4');
  const input = mkInput(it.file);
  const target = s ? new M.StreamTarget(s.w, { chunked: true }) : new M.BufferTarget();
  const output = new M.Output({ format: new M.Mp4OutputFormat(s ? {} : { fastStart: 'in-memory' }), target });
  try {
    conv = await M.Conversion.init({ input, output, ...trimOpt(X), video: { discard: true }, audio: aOpts });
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
const gifSrcFromDecoder = (info, crop, spd = 1) => ({
  ...info, w: crop ? crop.w : info.w, h: crop ? crop.h : info.h, dur: info.dur.map(d => d / spd), total: info.total / spd,
  draw: async (i, cx, W, H) => { const { image } = await info.dec.decode({ frameIndex: i }); cx.clearRect(0, 0, W, H); if (crop) cx.drawImage(image, crop.x, crop.y, crop.w, crop.h, 0, 0, W, H); else cx.drawImage(image, 0, 0, W, H); image.close(); }
});
const GIF_MAX_SECS = 30;
async function gifSrcFromVideo(it, onProg) {
  const X = ctxOf(it), cap = +$('gmax').value || 480;
  const secs = Math.min(X.dur / X.spd, GIF_MAX_SECS), fps = 12;
  const big = Math.max(X.w, X.h), k = Math.min(1, Math.min(480, cap) / big);
  const W = Math.max(2, Math.round(X.w * k)), H = Math.max(2, Math.round(X.h * k));
  const n = Math.max(1, Math.floor(secs * fps)), times = Array.from({ length: n }, (_, i) => Math.min(X.b - 0.01, X.a + i * X.spd / fps));
  const input = mkInput(it.file), frames = [];
  try {
    const v = await input.getPrimaryVideoTrack();
    const sink = new M.CanvasSink(v, { width: W, height: H, fit: 'fill', crop: X.crop ? cropOpt(X.crop) : undefined, poolSize: 2 });
    let i = 0;
    for await (const fr of sink.canvasesAtTimestamps(times)) {
      if (cancelled) throw new Error('cancelado');
      frames.push(fr ? await createImageBitmap(fr.canvas) : frames[frames.length - 1]);
      if (++i % 6 === 0) onProg && onProg(i / n);
    }
  } finally { try { input.dispose(); } catch (e) {} }
  const d = 1000 / fps;
  return {
    n: frames.length, dur: frames.map(() => d), w: W, h: H, alpha: false, total: d * frames.length, cut: X.dur / X.spd > GIF_MAX_SECS + 0.05,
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
  else src = gifSrcFromDecoder(it.info, it.crop, ctxOf(it).spd);
  let base0 = fromVideo ? 0.2 : 0;
  const noBg = jobOf(it) === 'gifbg';
  if (noBg) { src = await gifSrcMasked(src, p => prog(it, p * 0.5, el(), '—')); base0 = 0.5; }
  // al acelerar, si los cuadros quedarían de menos de 20 ms se juntan (los navegadores no muestran cuadros más cortos)
  const minStep = Math.max(1, Math.ceil(20 / (src.total / src.n) - 1e-9));
  try {
    const tb = targetBytes(it), target = tb * 0.97;
    phase(T('gifSearching'));
    const cap = gifCap(src), minScale = Math.min(cap, 32 / Math.max(src.w, src.h));
    let best = null, tries = 0;
    const totalTries = PROFILES.length * 6, P = x => base0 + (1 - base0) * x;
    for (const pr of PROFILES) {
      if (src.n < 3 && pr.step > 1) continue;
      const step = Math.min(Math.max(pr.step, minStep), Math.max(1, Math.floor(src.n / 2)));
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
    if (!best) best = { scale: minScale, step: Math.max(minStep, Math.min(3, src.n)), colors: 32, tol: 20 };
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
    const name = baseName(it.file.name) + (noBg ? T('sufNoBg') : fromVideo ? '' : T('sufCompressed')) + '.gif';
    const s = await openSink(sink, name, 'image/gif');
    if (s) { await s.w.write(new Blob([res.bytes], { type: 'image/gif' })); await s.w.close(); }
    const out = await finishOut(it, s, { buffer: res.bytes }, name, 'image/gif');
    const fps = Math.round(outFrames(src, best.step).length / (src.total / 1000));
    out.note = T('gifNote', { w: res.W, h: res.H, c: best.colors, n: outFrames(src, best.step).length, fps, d: t(el()) }) + (out.size > tb ? ' ' + T('gifTooBig') : '') + (src.cut ? ' ' + T('gifCut', { s: GIF_MAX_SECS }) : '') + (noBg ? ' ' + T('gifBgDone') : '');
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
  const batch = items.filter(x => x.kind === it.kind).length > 1 ? ' ' + T('batchNote') : '';
  if (job === 'audio') {
    const ap = audioPlan(X, null, true);
    $('pLbl').textContent = T('willBe');
    $('pSize').textContent = ap.kept ? '≈ ' + fmt(ap.rate * X.dur / X.spd + 20000) : '—';
    $('pDet').innerHTML = ap.kept ? esc(T('audioPlan', { n: ap.note })) : esc(T('noAudioTrack'));
    if (batch) w.textContent = batch.trim();
    return;
  }
  if (job === 'frames') {
    const m = $('frMode').value;
    $('pLbl').textContent = T('willSave');
    $('pSize').textContent = m === 'one' ? tPrec(X.a) : m === 'sheet' ? '4 × 4' : String(Math.min(600, Math.floor(X.dur / (+$('frEvery').value || 5)) + 1));
    $('pDet').textContent = T(m === 'one' ? 'planFrOne' : m === 'sheet' ? 'planFrSheet' : 'planFrMany', { w: X.w, h: X.h, t: tPrec(X.a), e: $('frEvery').value });
    return;
  }
  if (job === 'bg' || job === 'up') {
    const sc = +$('upScale').value, fill = $('bgFill').value;
    $('pLbl').textContent = T('resultLbl');
    if (job === 'bg') { $('pSize').textContent = `${X.w}×${X.h}`; $('pDet').textContent = T('planBg', { m: T($('bgModel').value === 'anime' ? 'bgAnime' : 'bgPhoto'), f: T(fill === 'none' ? 'planTransp' : 'planFilled') }); }
    else { const k = Math.min(sc, 8192 / Math.max(X.w, X.h)); $('pSize').textContent = `${Math.round(X.w * k)}×${Math.round(X.h * k)}`; $('pDet').textContent = T('planUp', { w: X.w, h: X.h, s: sc }); if (k < sc) { w.textContent = T('upTooBig'); } }
    if (batch) w.textContent = [w.textContent, batch.trim()].filter(Boolean).join(' ');
    return;
  }
  if (job === 'img') {
    $('pSize').textContent = fmt(tb);
    $('pDet').innerHTML = `${esc(T('original'))}: <b>${X.w}×${X.h}</b>, ${esc(fmt(it.file.size))}<br>` + T('reducedBy', { p: red });
    if (tb >= it.file.size * 0.95) { w.textContent = T('alreadySmall'); w.classList.add('bad'); }
    if (batch) w.textContent = [w.textContent, batch.trim()].filter(Boolean).join(' ');
    return;
  }
  if (job === 'compress' && mergeOn()) {
    const vids = items.filter(x => x.kind === 'video' && x.info && x.st !== 'error');
    const tot = vids.reduce((a, x) => { const Y = ctxOf(x); return a + Y.dur / Y.spd; }, 0), d = dimsFor(ctxOf(vids[0]), resCandidates(ctxOf(vids[0]))[0]);
    $('pLbl').textContent = T('mergeLbl'); $('pSize').textContent = t(tot);
    $('pDet').textContent = T('mergeDet', { n: vids.length, w: d.W, h: d.H });
    w.textContent = T('mergeWarn');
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
    const cap = gifCap({ w: X.w, h: X.h });
    $('pDet').innerHTML = `${esc(T('original'))}: <b>${X.w}×${X.h}</b>, ${esc(T('frames', { n: it.info.n }))}, ${esc(fmt(it.file.size))}<br>` + T('reducedBy', { p: red }) + (cap < 1 ? ' · ' + esc(T('atMost', { w: Math.round(X.w * cap), h: Math.round(X.h * cap) })) : '');
    if (tb >= it.file.size * 0.95) { w.textContent = T('alreadySmall'); w.classList.add('bad'); }
    if (job === 'gifbg') { w.textContent = [w.textContent, T('gifBgSlow', { n: it.info.n })].filter(Boolean).join(' '); }
  } else {
    $('pDet').innerHTML = esc(T('gifFromVideoPlan', { d: t(Math.min(X.dur / X.spd, GIF_MAX_SECS)) }));
    if (X.dur / X.spd > GIF_MAX_SECS + 0.05) { w.textContent = T('gifCut', { s: GIF_MAX_SECS }); w.classList.add('bad'); }
  }
  if (tb < 60 * KiB) { w.textContent = T('tooLowGif'); w.classList.add('bad'); }
  if (batch) w.textContent = [w.textContent, batch.trim()].filter(Boolean).join(' ');
}

// ---------- comprimir ----------
$('go').addEventListener('click', run);
$('cancel').addEventListener('click', async () => { cancelled = true; $('cancel').disabled = true; $('cancel').textContent = T('cancelling'); try { conv && await conv.cancel(); } catch (e) {} try { sampConv && await sampConv.cancel(); } catch (e) {} try { mergeOut && await mergeOut.cancel(); } catch (e) {} });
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
  const ready = x => x.st === 'ready' || x.st === 'cancel';
  let todo = items.filter(ready);
  if (!todo.length || busy) return;
  let mergeList = mergeOn() ? todo.filter(x => x.kind === 'video') : [];
  if (mergeList.length < 2) mergeList = [];
  todo = todo.filter(x => !mergeList.includes(x));
  const jobsN = todo.length + (mergeList.length ? 1 : 0);
  // dónde guardar: un video → "Guardar como"; varios resultados → una carpeta
  let sink = {};
  try {
    const one = jobsN === 1 && (mergeList.length || (todo[0].kind === 'video' && jobOf(todo[0]) === 'compress'));
    if (one && window.showSaveFilePicker) {
      const name = mergeList.length ? T('mergedName') + '.mp4' : baseName(todo[0].file.name) + T('sufCompressed') + '.mp4';
      sink.handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: T('mp4Video'), accept: { 'video/mp4': ['.mp4'] } }] });
    } else if (jobsN > 1 && window.showDirectoryPicker) {
      sink.dir = await window.showDirectoryPicker({ id: 'compresor', mode: 'readwrite' });
    }
  } catch (e) { if (e && e.name === 'AbortError') return; sink = {}; }
  busy = true; cancelled = false;
  closeCompare();
  $('ready').classList.add('hidden'); $('working').classList.remove('hidden'); $('runerr').classList.add('hidden'); $('summary').classList.add('hidden');
  $('cancel').disabled = false; $('cancel').textContent = T('cancel');
  try { wake = await navigator.wakeLock?.request('screen'); } catch (e) {}
  const t0 = performance.now();
  let okN = 0, inBytes = 0, outBytes = 0, errs = 0, lastOut = null;
  const autoSave = out => { if (out.url && !out.saved && !sink.dir && !sink.handle) { const a = document.createElement('a'); a.href = out.url; a.download = out.name; document.body.appendChild(a); a.click(); a.remove(); } };
  try {
    if (mergeList.length) {
      const it = mergeList[0], inSize = mergeList.reduce((a, x) => a + x.file.size, 0);
      mergeList.forEach(x => { x.st = 'work'; x.pct = 0; x.err = ''; });
      $('fileN').textContent = T('mergeFiles', { n: mergeList.length }); $('sSpdL').textContent = T('speed');
      render(); prog(it, 0, 0, '—');
      try {
        const out = await runMerge(mergeList, sink);
        it.out = out; it.st = 'done'; mergeList.slice(1).forEach(x => { x.st = 'merged'; x.mergedName = out.name; });
        okN++; inBytes += inSize; outBytes += out.size; lastOut = it; autoSave(out); addHist(out.name, 'merge', inSize, out.size);
      } catch (e) {
        if (cancelled) mergeList.forEach(x => { x.st = 'cancel'; });
        else { console.error(e); errs++; mergeList.forEach(x => { x.st = 'error'; x.err = T('failed', { m: (e && e.message) || e }); }); }
      }
      render();
    }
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
        const out = gifJob(it) ? await runGif(it, sink) : job === 'audio' ? await runAudio(it, sink) : job === 'frames' ? await runFrames(it, sink) : ['bg', 'up', 'img'].includes(job) ? await runImg(it, sink) : await runVideo(it, sink);
        it.out = out; it.st = 'done'; okN++; inBytes += it.file.size; outBytes += out.size; lastOut = it;
        autoSave(out); addHist(it.file.name, job, it.file.size, out.size);
      } catch (e) {
        if (cancelled) { it.st = 'cancel'; break; }
        console.error(e); errs++;
        it.st = 'error';
        it.err = e && /browser|navegador|audio|WebGPU|modelo|model/i.test(e.message) ? e.message : T('failed', { m: (e && e.message) || e });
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
    if (jobsN === 1 && lastOut && lastOut.out) {
      if (lastOut.out.cmp) openCompare(lastOut);
      else if (lastOut.out.gif || lastOut.out.img) showGifCompare(lastOut);
    }
    notifyDone(T('notifyTitle'), $('sumTitle').textContent, secs);
  } else if (!cancelled && errs) {
    $('runerr').textContent = jobsN === 1 ? (todo[0] || mergeList[0]).err : T('allFailed');
    $('runerr').classList.remove('hidden');
    notifyDone(T('notifyFail'), $('runerr').textContent, secs);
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
  $('gifcmp').classList.toggle('checker', !!it.out.img || jobOf(it) === 'gifbg');
  $('imgA').src = it.thumb; $('capA').textContent = `${T('original')} · ${fmt(it.file.size)}`;
  $('imgB').src = it.out.url; $('capB').textContent = `${T('result')} · ${fmt(it.out.size)}`;
}
async function openCompare(it) {
  if (it.out && (it.out.gif || it.out.img)) { closeCompare(); showGifCompare(it); $('gifcmp').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); return; }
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
    cmp = { it, inA, inB, a: new M.CanvasSink(va, { width: W, height: H, fit: 'fill', crop: X.crop ? cropOpt(X.crop) : undefined, poolSize: 1 }), b: new M.CanvasSink(vb, { width: W, height: H, fit: 'fill', poolSize: 1 }), offset: X.a, spd: X.spd, dur: await inB.computeDuration() };
    const r = $('cmpTime'); r.max = Math.max(0.1, cmp.dur - 0.1); r.step = Math.max(0.04, cmp.dur / 1000); r.value = Math.min(cmp.dur * 0.3, cmp.dur - 0.1);
    await drawCompare();
  } catch (e) { console.warn(e); }
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function drawCompare() {
  if (!cmp) return;
  const g = ++cmpGen, tm = +$('cmpTime').value;
  $('cmpT').textContent = tPrec(tm);
  const [fa, fb] = [await cmp.a.getCanvas(tm * cmp.spd + cmp.offset), await cmp.b.getCanvas(tm)];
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
document.addEventListener('langchange', () => { render(); renderHist(); if (cmp) $('cmpTitle').textContent = T('cmpTitle', { n: cmp.it.out.name }); });

// ---------- recortar zona ----------
const ASPECTS = [['free', 0], ['16:9', 16 / 9], ['9:16', 9 / 16], ['1:1', 1], ['4:3', 4 / 3], ['4:5', 0.8]];
let cropAsp = 0, cropGen = 0, cropDrag = null, cropTimer = null;
const cropOK = it => !!it && !!it.info && it.st !== 'error' && it.st !== 'read' && jobOf(it) !== 'audio';
const cropOpen = () => !$('cropBody').classList.contains('hidden');
function renderCrop() {
  const it = sel, show = cropOK(it) && !(it.kind === 'video' && mergeOn());
  $('cropbox').classList.toggle('hidden', !show);
  if (!show) return;
  const open = cropOpen();
  $('cropToggle').textContent = open ? T('cropDone') : it.crop ? T('cropEdit') : T('cropOpen');
  $('cropToggle').setAttribute('aria-expanded', open);
  $('cropToggle').disabled = busy;
  $('cropSum').textContent = it.crop ? T('cropIs', { w: it.crop.w, h: it.crop.h }) : T('cropNone');
  setHTML($('cropAsp'), ASPECTS.map(([k, v]) => `<button class="chip" data-r="${v}" aria-pressed="${cropAsp === v}">${k === 'free' ? esc(T('cropFree')) : k}</button>`).join(''));
  $('cropAuto').classList.toggle('hidden', it.kind === 'img');
  placeCropRect();
}
function placeCropRect() {
  const it = sel; if (!it || !it.info) return;
  const W = it.info.w, H = it.info.h, r = it.crop || { x: 0, y: 0, w: W, h: H }, st = $('cropRect').style;
  st.left = r.x / W * 100 + '%'; st.top = r.y / H * 100 + '%'; st.width = r.w / W * 100 + '%'; st.height = r.h / H * 100 + '%';
}
async function drawCropFrame() {
  const it = sel;
  if (!cropOK(it) || !cropOpen()) return;
  const g = ++cropGen, c = $('cropCv'), W = it.info.w, H = it.info.h, k = Math.min(1, 960 / W);
  let img = null, close = null;
  try {
    if (it.kind === 'img') img = it.info.bmp;
    else if (it.kind === 'gif') { const { image } = await it.info.dec.decode({ frameIndex: 0 }); img = image; close = () => image.close(); }
    else {
      const input = mkInput(it.file);
      try {
        const v = await input.getPrimaryVideoTrack();
        const fr = await new M.CanvasSink(v, { width: Math.round(W * k), poolSize: 1 }).getCanvas(Math.min(it.trim.a + 0.05, it.info.dur - 0.05));
        if (fr) { const cc = document.createElement('canvas'); cc.width = fr.canvas.width; cc.height = fr.canvas.height; cc.getContext('2d').drawImage(fr.canvas, 0, 0); img = cc; }
      } finally { try { input.dispose(); } catch (e) {} }
    }
    if (g !== cropGen || !img || sel !== it) return;
    c.width = Math.round(W * k); c.height = Math.round(H * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  } catch (e) { console.warn(e); } finally { close && close(); }
  placeCropRect();
}
$('cropToggle').addEventListener('click', () => { $('cropBody').classList.toggle('hidden'); renderCrop(); drawCropFrame(); });
$('cropReset').addEventListener('click', () => { if (!sel || busy) return; sel.crop = null; cropAsp = 0; commitCrop(); });
$('cropAsp').addEventListener('click', e => {
  const b = e.target.closest('.chip'), it = sel; if (!b || !it || !it.info || busy) return;
  cropAsp = +b.dataset.r;
  if (cropAsp) {
    const W = it.info.w, H = it.info.h, r = it.crop || { x: 0, y: 0, w: W, h: H };
    const w = Math.min(W, H * cropAsp), h = w / cropAsp;
    const cx = Math.max(w / 2, Math.min(W - w / 2, r.x + r.w / 2)), cy = Math.max(h / 2, Math.min(H - h / 2, r.y + r.h / 2));
    it.crop = { x: cx - w / 2, y: cy - h / 2, w, h };
  }
  commitCrop();
});
$('cropAuto').addEventListener('click', async () => {
  const it = sel; if (!it || !it.info || busy) return;
  $('cropAuto').disabled = true;
  try { const r = await detectBorders(it); if (r) { it.crop = r; cropAsp = 0; commitCrop(); } else $('cropSum').textContent = T('cropNoBorders'); }
  catch (e) { console.warn(e); } finally { $('cropAuto').disabled = false; }
});
const cropPt = e => { const b = $('cropCv').getBoundingClientRect(), it = sel; return { x: Math.max(0, Math.min(it.info.w, (e.clientX - b.left) / b.width * it.info.w)), y: Math.max(0, Math.min(it.info.h, (e.clientY - b.top) / b.height * it.info.h)) }; };
$('cropStage').addEventListener('pointerdown', e => {
  const it = sel; if (!it || !it.info || busy) return;
  const p = cropPt(e), r = it.crop || { x: 0, y: 0, w: it.info.w, h: it.info.h };
  const mode = e.target.dataset.h || (e.target === $('cropRect') && it.crop ? 'move' : 'new');
  cropDrag = { mode, p0: p, r0: mode === 'new' ? { x: p.x, y: p.y, w: 0, h: 0 } : { ...r }, old: it.crop };
  $('cropStage').setPointerCapture(e.pointerId); e.preventDefault();
});
$('cropStage').addEventListener('pointermove', e => { if (!cropDrag || !sel) return; sel.crop = dragRect(cropDrag, cropPt(e), sel.info.w, sel.info.h); placeCropRect(); });
const endDrag = () => {
  if (!cropDrag || !sel) return;
  const d = cropDrag; cropDrag = null;
  if (d.mode === 'new' && (!sel.crop || sel.crop.w < 8 || sel.crop.h < 8)) sel.crop = d.old;   // un toque sin arrastrar no cambia nada
  commitCrop();
};
$('cropStage').addEventListener('pointerup', endDrag);
$('cropStage').addEventListener('pointercancel', endDrag);
function dragRect(d, p, W, H) {
  const r = d.r0;
  if (d.mode === 'move') return { x: Math.max(0, Math.min(W - r.w, r.x + p.x - d.p0.x)), y: Math.max(0, Math.min(H - r.h, r.y + p.y - d.p0.y)), w: r.w, h: r.h };
  let fx, fy;   // esquina que queda fija
  if (d.mode === 'new') { fx = d.p0.x; fy = d.p0.y; } else { fx = d.mode.includes('w') ? r.x + r.w : r.x; fy = d.mode.includes('n') ? r.y + r.h : r.y; }
  const sx = p.x >= fx ? 1 : -1, sy = p.y >= fy ? 1 : -1, maxW = sx > 0 ? W - fx : fx, maxH = sy > 0 ? H - fy : fy;
  let w = Math.min(Math.abs(p.x - fx), maxW), h = Math.min(Math.abs(p.y - fy), maxH);
  if (cropAsp) { if (w / Math.max(h, 1e-6) > cropAsp) w = h * cropAsp; else h = w / cropAsp; if (w > maxW) { w = maxW; h = w / cropAsp; } if (h > maxH) { h = maxH; w = h * cropAsp; } }
  return { x: sx > 0 ? fx : fx - w, y: sy > 0 ? fy : fy - h, w, h };
}
function commitCrop() {
  const it = sel; if (!it || !it.info) return;
  if (it.crop) {
    const W = it.info.w, H = it.info.h, ev = it.kind === 'video';
    let { x, y, w, h } = it.crop;
    x = Math.max(0, Math.round(x)); y = Math.max(0, Math.round(y)); w = Math.min(W - x, Math.round(w)); h = Math.min(H - y, Math.round(h));
    if (ev) { x -= x % 2; y -= y % 2; w -= w % 2; h -= h % 2; }
    it.crop = w < 16 || h < 16 || (w >= W - 2 && h >= H - 2) ? null : { x, y, w, h };
  }
  it.est = null;
  render();
  clearTimeout(cropTimer); cropTimer = setTimeout(refreshEstimate, 300);
}
// Busca franjas negras (arriba/abajo o a los lados) en algunos cuadros
async function detectBorders(it) {
  const W = it.info.w, H = it.info.h, k = Math.min(1, 320 / W), w = Math.max(8, Math.round(W * k)), h = Math.max(8, Math.round(H * k));
  const shots = [];
  if (it.kind === 'gif') {
    for (const i of [0, Math.floor(it.info.n / 2)]) { const { image } = await it.info.dec.decode({ frameIndex: i }); const c = new OffscreenCanvas(w, h); c.getContext('2d').drawImage(image, 0, 0, w, h); image.close(); shots.push(c); }
  } else {
    const input = mkInput(it.file);
    try {
      const v = await input.getPrimaryVideoTrack(), sk = new M.CanvasSink(v, { width: w, height: h, fit: 'fill', poolSize: 1 }), X = ctxOf(it);
      for (const f of [0.2, 0.5, 0.8]) { const fr = await sk.getCanvas(X.a + X.dur * f); if (fr) { const c = new OffscreenCanvas(w, h); c.getContext('2d').drawImage(fr.canvas, 0, 0); shots.push(c); } }
    } finally { try { input.dispose(); } catch (e) {} }
  }
  let top = h, bot = 0, lef = w, rig = 0;
  for (const c of shots) {
    const px = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    const lit = (x, y) => { const q = (y * w + x) * 4; return px[q] * 0.3 + px[q + 1] * 0.59 + px[q + 2] * 0.11 > 28; };
    for (let y = 0; y < h; y++) { let any = false; for (let x = 0; x < w; x += 2) if (lit(x, y)) { any = true; break; } if (any) { top = Math.min(top, y); bot = Math.max(bot, y); } }
    for (let x = 0; x < w; x++) { let any = false; for (let y = 0; y < h; y += 2) if (lit(x, y)) { any = true; break; } if (any) { lef = Math.min(lef, x); rig = Math.max(rig, x); } }
  }
  if (bot <= top || rig <= lef) return null;
  const r = { x: (lef + 1) / k, y: (top + 1) / k, w: (rig - lef - 1) / k, h: (bot - top - 1) / k };
  if (r.w > W * 0.97 && r.h > H * 0.97) return null;
  return r;
}

// ---------- audio: volumen parejo, menos ruido y velocidad ----------
// Mide el volumen (parecido a LUFS) y el ruido de fondo de cada pista
async function analyzeAudio(X, ids, onProg) {
  const res = new Map(), input = mkInput(X.file), db = x => 10 * Math.log10(x + 1e-12), avg = a => a.reduce((p, q) => p + q, 0) / a.length;
  try {
    for (const tr of await input.getAudioTracks()) {
      if (!ids.includes(tr.id)) continue;
      const blocks = [], small = []; let acc = 0, n = 0, sacc = 0, sn = 0;
      for await (const smp of new M.AudioSampleSink(tr).samples(X.a, X.b)) {
        if (cancelled) { smp.close(); throw new Error('cancelado'); }
        const sr = smp.sampleRate, nc = smp.numberOfChannels, nf = smp.numberOfFrames, blk = Math.round(sr * 0.4), sblk = Math.round(sr * 0.05), ch = [];
        for (let c = 0; c < nc; c++) { const a = new Float32Array(nf); smp.copyTo(a, { planeIndex: c, format: 'f32-planar' }); ch.push(a); }
        const ts = smp.timestamp; smp.close();
        for (let i = 0; i < nf; i++) {
          let m = 0; for (let c = 0; c < nc; c++) m += ch[c][i] * ch[c][i]; m /= nc;
          acc += m; sacc += m;
          if (++n >= blk) { blocks.push(acc / n); acc = n = 0; }
          if (++sn >= sblk) { small.push(sacc / sn); sacc = sn = 0; }
        }
        onProg && onProg(Math.min(1, (ts - X.a) / X.dur));
      }
      let g = blocks.filter(b => db(b) > -70);
      if (g.length) { const m1 = db(avg(g)); g = g.filter(b => db(b) > m1 - 10); }
      small.sort((p, q) => p - q);
      res.set(tr.id, { L: g.length ? db(avg(g)) : -70, floor: small.length ? db(small[Math.floor(small.length * 0.1)]) : -90 });
    }
  } finally { try { input.dispose(); } catch (e) {} }
  return res;
}
// Cambio de velocidad sin voz de ardilla (WSOLA: une trozos de 40 ms buscando dónde encajan mejor)
class Wsola {
  constructor(nc, sr, spd) {
    this.nc = nc; this.N = 2 * Math.round(sr * 0.02); this.Hs = this.N / 2; this.Ha = this.Hs * spd; this.D = Math.round(sr * 0.008);
    this.win = new Float32Array(this.N); for (let i = 0; i < this.N; i++) this.win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / this.N);
    this.cap = 1 << 16; this.buf = Array.from({ length: nc }, () => new Float32Array(this.cap)); this.off = 0; this.len = 0;
    this.acc = Array.from({ length: nc }, () => new Float32Array(this.N)); this.k = 0; this.prev = -1;
  }
  push(ch) {
    const n0 = ch[0].length;
    if (this.len + n0 > this.cap) { let cap = this.cap; while (this.len + n0 > cap) cap *= 2; this.buf = this.buf.map(b => { const nb = new Float32Array(cap); nb.set(b.subarray(0, this.len)); return nb; }); this.cap = cap; }
    for (let c = 0; c < this.nc; c++) this.buf[c].set(ch[Math.min(c, ch.length - 1)], this.len);
    this.len += n0;
    const { N, Hs, D, nc, win } = this, outs = [], b0 = this.buf[0], b1 = this.buf[nc > 1 ? 1 : 0];
    for (;;) {
      const end = this.off + this.len, nom = Math.round(this.k * this.Ha);
      let pos = nom;
      if (this.prev >= 0) {
        const tgt = this.prev + Hs;
        if (Math.max(nom + D, tgt) + N > end) break;
        let best = -Infinity, bd = 0;
        const lo = Math.max(-D, this.off - nom), to = tgt - this.off;
        for (let d = lo; d <= D; d += 2) {
          const so = nom + d - this.off; let sc = 0, en = 0;
          for (let j = 0; j < N; j += 8) { const a = b0[so + j] + b1[so + j], b = b0[to + j] + b1[to + j]; sc += a * b; en += a * a; }
          const v = sc / Math.sqrt(en + 1e-9); if (v > best) { best = v; bd = d; }
        }
        pos = nom + bd;
      } else if (nom + N > end) break;
      const o = pos - this.off, chunk = [];
      for (let c = 0; c < nc; c++) { const b = this.buf[c], a = this.acc[c]; for (let j = 0; j < N; j++) a[j] += b[o + j] * win[j]; chunk.push(a.slice(0, Hs)); a.copyWithin(0, Hs); a.fill(0, N - Hs); }
      outs.push(chunk); this.prev = pos; this.k++;
      const drop = Math.min(Math.round(this.k * this.Ha) - D, this.prev + Hs) - 1 - this.off;
      if (drop > 0) { for (const b of this.buf) b.copyWithin(0, drop, this.len); this.len -= drop; this.off += drop; }
    }
    const tot = outs.length * Hs, res = Array.from({ length: nc }, () => new Float32Array(tot));
    outs.forEach((ck, i) => ck.forEach((a, c) => res[c].set(a, i * Hs)));
    return res;
  }
}
// Techo del limitador ≈ −1,6 dB: deja margen al codificador AAC.
// Cadena de audio: filtro de graves (80 Hz) y compuerta de ruido, volumen parejo con compresor y limitador, velocidad
function fxCore(o) {
  const norm = o.mode === 'norm' || o.mode === 'clean', clean = o.mode === 'clean';
  const G = norm && o.st ? Math.pow(10, Math.max(-12, Math.min(20, -19 - o.st.L)) / 20) : 1;
  const thr = clean && o.st ? Math.pow(10, (Math.max(o.st.floor, -85) + 12) / 20) : 0;
  let sr = 0, nc = 0, hp = null, co = null, env = 0, gg = 1, cenv = 0, ws = null;
  return (ch, rate) => {
    if (!sr) {
      sr = rate; nc = ch.length;
      const a = ms => Math.exp(-1 / (sr * ms / 1000));
      co = { eA: a(3), eR: a(100), gO: a(4), gC: a(120), cA: a(8), cR: a(200) };
      if (clean) { const w0 = 2 * Math.PI * 80 / sr, cs = Math.cos(w0), al = Math.sin(w0) / (2 * Math.SQRT1_2), a0 = 1 + al; hp = { b0: (1 + cs) / 2 / a0, b1: -(1 + cs) / a0, b2: (1 + cs) / 2 / a0, a1: -2 * cs / a0, a2: (1 - al) / a0, s: Array.from({ length: nc }, () => [0, 0, 0, 0]) }; }
      if (o.spd !== 1) ws = new Wsola(nc, sr, o.spd);
    }
    const n = ch[0].length;
    if (hp) for (let c = 0; c < nc; c++) {
      const x = ch[c], st = hp.s[c]; let [x1, x2, y1, y2] = st;
      for (let i = 0; i < n; i++) { const x0 = x[i], y0 = hp.b0 * x0 + hp.b1 * x1 + hp.b2 * x2 - hp.a1 * y1 - hp.a2 * y2; x2 = x1; x1 = x0; y2 = y1; y1 = y0; x[i] = y0; }
      st[0] = x1; st[1] = x2; st[2] = y1; st[3] = y2;
    }
    if (norm) for (let i = 0; i < n; i++) {
      let m = 0; for (let c = 0; c < nc; c++) { const v = Math.abs(ch[c][i]); if (v > m) m = v; }
      let g = 1;
      if (clean) {
        env = m > env ? co.eA * env + (1 - co.eA) * m : co.eR * env + (1 - co.eR) * m;
        const tg = env >= thr ? 1 : Math.max(0.12, Math.pow(env / thr, 1.5));
        gg = tg > gg ? co.gO * gg + (1 - co.gO) * tg : co.gC * gg + (1 - co.gC) * tg;
        g = gg;
      }
      g *= G;
      const lv = m * g;
      cenv = lv > cenv ? co.cA * cenv + (1 - co.cA) * lv : co.cR * cenv + (1 - co.cR) * lv;
      if (cenv > 0.35) g *= Math.pow(cenv / 0.35, -2 / 3);
      for (let c = 0; c < nc; c++) { let y = ch[c][i] * g; const ay = Math.abs(y); if (ay > 0.7) y = Math.sign(y) * (0.7 + 0.13 * Math.tanh((ay - 0.7) / 0.13)); ch[c][i] = y; }
    }
    return ws ? ws.push(ch) : ch;
  };
}
function makeAudioFx(o) {
  const core = fxCore(o); let base = null, emitted = 0;
  return smp => {
    const nc = smp.numberOfChannels, n = smp.numberOfFrames, ch = [];
    for (let c = 0; c < nc; c++) { const a = new Float32Array(n); smp.copyTo(a, { planeIndex: c, format: 'f32-planar' }); ch.push(a); }
    if (base === null) base = smp.timestamp;
    const out = core(ch, smp.sampleRate), m = out[0].length;
    if (!m) return null;
    const data = new Float32Array(m * nc); for (let c = 0; c < nc; c++) data.set(out[c], c * m);
    const ts = o.spd === 1 ? smp.timestamp : base + emitted / smp.sampleRate; emitted += m;
    return new M.AudioSample({ data, format: 'f32-planar', numberOfChannels: nc, sampleRate: smp.sampleRate, timestamp: ts });
  };
}
// Opciones de audio para una conversión: mide el volumen si hace falta y crea el procesador de cada pista
async function audioFxOpts(it, X, getAp, onProg) {
  const afx = $('afx').value, ids = [...getAp().plan.entries()].filter(([, o]) => o.fx).map(([id]) => id);
  let stats = new Map();
  if (ids.length && afx !== 'none') { phase(T('analyzingAudio')); stats = await analyzeAudio(X, ids, onProg); }
  return tr => { const o = getAp().plan.get(tr.id) || { discard: true }; if (!o.fx) return o; const { fx, ...r } = o; return { ...r, process: makeAudioFx({ spd: X.spd, mode: afx, st: stats.get(tr.id) }) }; };
}
// Para unir videos: todo el audio a estéreo y 48 kHz
function toStereo(smp) {
  const nc = smp.numberOfChannels, n = smp.numberOfFrames, get = c => { const a = new Float32Array(n); smp.copyTo(a, { planeIndex: c, format: 'f32-planar' }); return a; };
  if (nc === 1) { const a = get(0); return [a, a.slice()]; }
  const L = get(0), R = get(1);
  if (nc >= 3) { const C = get(2); for (let i = 0; i < n; i++) { L[i] = L[i] * 0.7 + C[i] * 0.5; R[i] = R[i] * 0.7 + C[i] * 0.5; } }
  return [L, R];
}
class Resampler {
  constructor(out) { this.out = out; this.pos = 0; this.last = [0, 0]; }
  push(ch, rate) {
    if (rate === this.out) return ch;
    const step = rate / this.out, n = ch[0].length, o0 = [], o1 = [];
    let p = this.pos;
    while (p < n - 1) {
      const i = Math.floor(p), f = p - i;
      const a0 = i < 0 ? this.last[0] : ch[0][i], a1 = i < 0 ? this.last[1] : ch[1][i];
      o0.push(a0 + (ch[0][i + 1] - a0) * f); o1.push(a1 + (ch[1][i + 1] - a1) * f);
      p += step;
    }
    this.pos = p - n; this.last = [ch[0][n - 1], ch[1][n - 1]];
    return [Float32Array.from(o0), Float32Array.from(o1)];
  }
}

// ---------- unir videos ----------
let mergeOut = null;
async function runMerge(list, sink) {
  const t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
  const Xs = list.map(ctxOf), first = Xs[0], k = await pickCodec();
  const totalOut = Xs.reduce((a, X) => a + X.dur / X.spd, 0);
  const fps = outFps(first) || Math.min(60, Math.round(Math.max(...list.map(it => it.info.fps))));
  const audioOn = !$('mute').checked && list.some(it => it.info.atracks.some(a => a.dec));
  const aRate = opt.vmode === 's' ? 96000 : 160000, afx = $('afx').value;
  let d, bitrate;
  if (opt.vmode === 's') {
    const tot = list.reduce((a, it) => a + it.file.size, 0), tb = opt.vt.u === '%' ? tot * opt.vt.v / 100 : opt.vt.v * (opt.vt.u === 'MB' ? MiB : KiB);
    const vbps = Math.max(80000, tb * 0.93 * 8 / totalOut - (audioOn ? aRate : 0)), cands = resCandidates(first);
    let sh = cands[cands.length - 1];
    for (const s0 of cands) { const dd = dimsFor(first, s0); if (vbps / (dd.W * dd.H * fps) >= 0.06) { sh = s0; break; } }
    d = dimsFor(first, sh); bitrate = Math.round(vbps);
  } else {
    d = dimsFor(first, resCandidates(first)[0]);
    bitrate = k.quant ? new M.Quality({ quantizer: QP[k.codec][opt.qual] }) : fallbackBitrate(first, d, opt.qual);
  }
  const W = d.W, H = d.H, name = T('mergedName') + '.mp4', SR = 48000;
  const stats = [];
  if (audioOn && afx !== 'none') {
    phase(T('analyzingAudio'));
    for (const X of Xs) { const a = X.info.atracks.find(x => x.dec); stats.push(a ? (await analyzeAudio(X, [a.id])).get(a.id) : null); }
  }
  const s = await openSink(sink, name, 'video/mp4');
  const target = s ? new M.StreamTarget(s.w, { chunked: true }) : new M.BufferTarget();
  const output = new M.Output({ format: new M.Mp4OutputFormat(s ? {} : { fastStart: 'in-memory' }), target });
  const vsrc = new M.VideoSampleSource({ codec: k.codec, bitrate, keyFrameInterval: 5, hardwareAcceleration: k.hw });
  output.addVideoTrack(vsrc, { frameRate: fps });
  let asrc = null;
  if (audioOn) { asrc = new M.AudioSampleSource({ codec: 'aac', bitrate: aRate }); output.addAudioTrack(asrc); }
  mergeOut = output;
  try {
    await output.start();
    let off = 0;
    for (let i = 0; i < list.length; i++) {
      const it = list[i], X = Xs[i], outDur = X.dur / X.spd;
      $('fileN').textContent = T('fileOf', { i: i + 1, n: list.length, name: it.file.name });
      phase(T('mergingN', { i: i + 1, n: list.length, c: CODEC_NAME[k.codec], w: W, h: H }));
      const input = mkInput(it.file);
      try {
        const vt = await input.getPrimaryVideoTrack();
        const cs = new M.CanvasSink(vt, { width: W, height: H, fit: 'contain', crop: X.crop ? cropOpt(X.crop) : undefined, poolSize: 2 });
        const vloop = (async () => {
          let last = -1e9; const gap = 1 / fps * 0.98;
          for await (const fr of cs.canvases(X.a, X.b)) {
            if (cancelled) throw new Error('cancelado');
            const rel = Math.max(0, (fr.timestamp - X.a) / X.spd);
            if (rel - last < gap || rel >= outDur) continue;
            last = rel;
            const vs = new M.VideoSample(new VideoFrame(fr.canvas, { timestamp: Math.round((off + rel) * 1e6), duration: Math.round(1e6 / fps) }));
            await vsrc.add(vs); vs.close();
            prog(list[0], Math.min(0.999, (off + rel) / totalOut), el(), '—');
          }
        })();
        const aloop = (async () => {
          if (!asrc) return;
          const need = Math.round(outDur * SR); let written = 0;
          const put = async (L, R) => {
            const n = Math.min(L.length, need - written); if (n <= 0) return;
            const data = new Float32Array(n * 2); data.set(L.subarray(0, n), 0); data.set(R.subarray(0, n), n);
            const as = new M.AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate: SR, timestamp: off + written / SR });
            written += n; await asrc.add(as); as.close();
          };
          const info = X.info.atracks.find(a => a.dec), at = info && (await input.getAudioTracks()).find(a => a.id === info.id);
          if (at) {
            const fx = fxCore({ spd: X.spd, mode: afx, st: stats[i] }), rs = new Resampler(SR), useFx = afx !== 'none' || X.spd !== 1;
            for await (const smp of new M.AudioSampleSink(at).samples(X.a, X.b)) {
              if (cancelled) { smp.close(); throw new Error('cancelado'); }
              const rate = smp.sampleRate, st = toStereo(smp); smp.close();
              let o = rs.push(st, rate); if (useFx) o = fx(o, SR);
              if (o[0].length) await put(o[0], o[1]);
              if (written >= need) break;
            }
          }
          const z = new Float32Array(4800);
          while (written < need) await put(z, z);
        })();
        await Promise.all([vloop, aloop]);
      } finally { try { input.dispose(); } catch (e) {} }
      off += outDur;
    }
    vsrc.close(); if (asrc) asrc.close();
    await output.finalize();
  } catch (e) {
    try { await output.cancel(); } catch (x) {}
    if (s) { try { await s.w.abort?.(); } catch (x) {} if (sink.handle) try { await s.fh.remove(); } catch (x) {} else if (sink.dir) try { await sink.dir.removeEntry(name); } catch (x) {} }
    throw e;
  } finally { mergeOut = null; }
  if (cancelled) throw new Error('cancelado');
  const out = await finishOut(list[0], s, target, name, 'video/mp4');
  out.note = T('mergeNote', { n: list.length, c: CODEC_NAME[k.codec], w: W, h: H, d: t(el()) }) + (afx !== 'none' && audioOn ? ' ' + T(afx === 'clean' ? 'afxNoteClean' : 'afxNoteNorm') + '.' : '');
  return out;
}

// ---------- sacar fotos del video ----------
const tName = s => t(s).replace(/:/g, '-');
const CRC = (() => { const tb = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; tb[n] = c >>> 0; } return tb; })();
const crc32 = d => { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
// ZIP sin compresión (las imágenes ya vienen comprimidas)
function makeZip(files) {
  const te = new TextEncoder(), parts = [], central = []; let off = 0;
  for (const f of files) {
    const nm = te.encode(f.name), crc = crc32(f.data), sz = f.data.length;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(12, 0x21, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, sz, true); lh.setUint32(22, sz, true); lh.setUint16(26, nm.length, true);
    parts.push(lh, nm, f.data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(14, 0x21, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, sz, true); ch.setUint32(24, sz, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
    central.push(ch, nm);
    off += 30 + nm.length + sz;
  }
  const csz = central.reduce((a, p) => a + p.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, csz, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}
async function writeOut(it, sink, blob, name, type) {
  const s = await openSink(sink, name, type);
  if (s) { await s.w.write(blob); await s.w.close(); }
  return finishOut(it, s, { buffer: blob }, name, type);
}
async function runFrames(it, sink) {
  const t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
  const X = ctxOf(it), mode = $('frMode').value, f = $('frFmt').value, type = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[f], base = baseName(it.file.name);
  const crop = X.crop ? cropOpt(X.crop) : undefined;
  const blobOf = c => c.convertToBlob ? c.convertToBlob({ type, quality: 0.92 }) : new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('blob')), type, 0.92));
  const input = mkInput(it.file);
  try {
    const v = await input.getPrimaryVideoTrack();
    phase(T('framesWorking'));
    if (mode === 'one') {
      const fr = await new M.CanvasSink(v, { crop, poolSize: 1 }).getCanvas(Math.min(X.a, it.info.dur - 0.04));
      if (!fr) throw new Error(T('cantConvert'));
      const out = await writeOut(it, sink, await blobOf(fr.canvas), `${base}-${tName(X.a)}.${f}`, type);
      out.note = T('framesNoteOne', { t: tPrec(X.a), w: fr.canvas.width, h: fr.canvas.height }); out.img = true;
      return out;
    }
    if (mode === 'sheet') {
      const cols = 4, rows = 4, n = cols * rows, tw = 480, th = Math.max(2, Math.round(tw * X.h / X.w)), pad = 8, head = 64;
      const sheet = new OffscreenCanvas(cols * tw + (cols + 1) * pad, head + rows * (th + pad) + pad), cx = sheet.getContext('2d');
      cx.fillStyle = '#111'; cx.fillRect(0, 0, sheet.width, sheet.height);
      cx.fillStyle = '#fff'; cx.font = '600 22px Inter, sans-serif'; cx.fillText(it.file.name.slice(0, 100), pad * 2, 30);
      cx.fillStyle = '#bbb'; cx.font = '16px Inter, sans-serif'; cx.fillText(`${t(X.dur)} · ${X.w}×${X.h} · ${fmt(it.file.size)}`, pad * 2, 54);
      const times = Array.from({ length: n }, (_, i) => X.a + (i + 0.5) * X.dur / n);
      const sk = new M.CanvasSink(v, { width: tw, height: th, fit: 'fill', crop, poolSize: 2 });
      let i = 0;
      for await (const fr of sk.canvasesAtTimestamps(times)) {
        if (cancelled) throw new Error('cancelado');
        const x = pad + (i % cols) * (tw + pad), y = head + Math.floor(i / cols) * (th + pad);
        if (fr) cx.drawImage(fr.canvas, x, y, tw, th);
        const lbl = t(times[i]); cx.font = '600 15px Inter, sans-serif'; const lw = cx.measureText(lbl).width + 12;
        cx.fillStyle = 'rgba(0,0,0,.7)'; cx.fillRect(x + tw - lw - 6, y + th - 28, lw, 22); cx.fillStyle = '#fff'; cx.fillText(lbl, x + tw - lw, y + th - 12);
        prog(it, ++i / n, el(), '—');
      }
      const out = await writeOut(it, sink, await sheet.convertToBlob({ type, quality: 0.9 }), `${base}${T('sufSheet')}.${f}`, type);
      out.note = T('framesNoteSheet', { n }); out.img = true;
      return out;
    }
    // varios cuadros: en la carpeta elegida o en un ZIP
    const every = +$('frEvery').value || 5, MAXF = 600, times = [];
    for (let x = X.a; x < X.b - 0.01 && times.length < MAXF; x += every) times.push(x);
    const cut = Math.floor(X.dur / every) + 1 > MAXF;
    const sk = new M.CanvasSink(v, { crop, poolSize: 2 }), files = [];
    let total = 0, i = 0;
    for await (const fr of sk.canvasesAtTimestamps(times)) {
      if (cancelled) throw new Error('cancelado');
      if (fr) {
        const b = await blobOf(fr.canvas), nm = `${base}-${tName(times[i])}.${f}`; total += b.size;
        if (sink.dir) { const fh = await sink.dir.getFileHandle(nm, { create: true }), w = await fh.createWritable(); await w.write(b); await w.close(); }
        else files.push({ name: nm, data: new Uint8Array(await b.arrayBuffer()) });
      }
      prog(it, ++i / times.length, el(), '—');
    }
    const out = sink.dir ? { size: total, name: sink.dir.name, saved: true, url: null, file: null, share: false } : await writeOut(it, sink, makeZip(files), `${base}${T('sufFrames')}.zip`, 'application/zip');
    out.note = T('framesNoteMany', { n: i, e: every }) + (cut ? ' ' + T('framesCut', { n: MAXF }) : '');
    return out;
  } finally { try { input.dispose(); } catch (e) {} }
}

// ---------- imágenes: quitar fondo, mejorar calidad, comprimir ----------
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const fillColor = () => { const v = $('bgFill').value; return v === 'none' ? null : v === 'custom' ? $('bgColor').value : v; };
function cropCanvas(src, X) {
  const c = new OffscreenCanvas(X.w, X.h), r = X.crop || { x: 0, y: 0, w: X.w, h: X.h };
  c.getContext('2d').drawImage(src, r.x, r.y, r.w, r.h, 0, 0, X.w, X.h);
  return c;
}
async function runImg(it, sink) {
  const t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
  const X = ctxOf(it), job = jobOf(it), base = baseName(it.file.name);
  let src = cropCanvas(it.info.bmp, X), w = X.w, h = X.h, blob, name, type, note;
  if (job === 'img') {
    phase(T('imgWorking'));
    const tb = targetBytes(it), r = await imgCompress(src, w, h, tb, $('imgFmt').value, p => prog(it, p, el(), '—'));
    blob = r.blob; type = r.type; name = base + T('sufCompressed') + '.' + EXT[type];
    note = T('imgNote', { w: r.W, h: r.H, f: EXT[type].toUpperCase(), d: t(el()) }) + (r.q ? ' ' + T('imgQ', { q: Math.round(r.q * 100) }) : '') + (blob.size > tb ? ' ' + T('imgTooBig') : '');
  } else {
    phase(T('aiLoading'));
    const ai = await loadAI();
    if (job === 'bg') {
      const m = $('bgModel').value, fill = fillColor();
      phase(T('aiWorking'));
      const mask = await ai.bgMask(src, w, h, p => { phase(p < 1 ? T('aiDownloading', { p: Math.round(p * 100) }) : T('aiWorking')); prog(it, p * 0.8, el(), '—'); }, m);
      if (cancelled) throw new Error('cancelado');
      const outC = ai.applyMask(src, w, h, mask, fill);
      type = fill ? 'image/jpeg' : 'image/png';
      blob = await outC.convertToBlob({ type, quality: 0.92 });
      name = base + T('sufNoBg') + '.' + EXT[type];
      note = T('bgNote', { m: T(m === 'anime' ? 'bgAnime' : 'bgPhoto'), w, h, d: t(el()) });
    } else {
      const sc = +$('upScale').value, maxIn = Math.floor(8192 / sc);
      let pre = '';
      if (Math.max(w, h) > maxIn) {
        const k = maxIn / Math.max(w, h), W2 = Math.round(w * k), H2 = Math.round(h * k), c2 = new OffscreenCanvas(W2, H2), cx2 = c2.getContext('2d');
        cx2.imageSmoothingQuality = 'high'; cx2.drawImage(src, 0, 0, W2, H2); src = c2; w = W2; h = H2; pre = ' ' + T('upReduced', { w, h });
      }
      phase(T('aiUpscaling'));
      const outC = await ai.upscale(src, w, h, p => prog(it, p, el(), '—'), () => cancelled, sc);
      type = EXT[it.file.type] ? it.file.type : 'image/png';
      if (type === 'image/png' && !it.info.alpha && outC.width * outC.height > 12e6) type = 'image/jpeg';
      blob = await outC.convertToBlob({ type, quality: 0.95 });
      name = base + T('sufUp') + '.' + EXT[type];
      note = T('upNote', { w: outC.width, h: outC.height, s: sc, d: t(el()) }) + pre;
    }
  }
  if (cancelled) throw new Error('cancelado');
  const out = await writeOut(it, sink, blob, name, type);
  out.note = note; out.img = true;
  return out;
}
// Busca la mejor calidad que entra en el peso; si no alcanza, achica la imagen
async function imgCompress(src, w, h, tb, fmtSel, onP) {
  const type = fmtSel === 'jpeg' ? 'image/jpeg' : fmtSel === 'png' ? 'image/png' : 'image/webp';
  const cap = +$('imgMax').value; let k = cap ? Math.min(1, cap / Math.max(w, h)) : 1, n = 0, best = null;
  const enc = async (k, q) => {
    const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k)), c = new OffscreenCanvas(W, H), cx = c.getContext('2d');
    if (type === 'image/jpeg') { cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H); }
    cx.imageSmoothingQuality = 'high'; cx.drawImage(src, 0, 0, W, H);
    const blob = await c.convertToBlob({ type, quality: q });
    onP && onP(Math.min(0.95, ++n / 14));
    return { blob, W, H, q: type === 'image/png' ? 0 : q, type };
  };
  for (let round = 0; round < 6; round++) {
    if (cancelled) throw new Error('cancelado');
    if (type === 'image/png') { const r = await enc(k); if (r.blob.size <= tb || k < 0.05) return r; best = r; k *= Math.sqrt(tb / r.blob.size) * 0.95; continue; }
    const hi = await enc(k, 0.9); if (hi.blob.size <= tb) return hi;
    const lo = await enc(k, 0.4);
    if (lo.blob.size > tb) { best = lo; if (k < 0.05) break; k *= Math.sqrt(tb / lo.blob.size) * 0.95; continue; }
    let a = 0.4, b = 0.9, fit = lo;
    for (let i = 0; i < 6; i++) { const m = (a + b) / 2, r = await enc(k, m); if (r.blob.size <= tb) { fit = r; a = m; } else b = m; }
    return fit;
  }
  return best;
}
// GIF sin fondo: se procesa cada cuadro con el modelo
async function gifSrcMasked(base, onProg) {
  const ai = await loadAI(), model = $('bgModel').value, fill = fillColor();
  const k = Math.min(1, 640 / Math.max(base.w, base.h)), W = Math.max(2, Math.round(base.w * k)), H = Math.max(2, Math.round(base.h * k));
  const c = new OffscreenCanvas(W, H), cx = c.getContext('2d', { willReadFrequently: true }), frames = [];
  phase(T('aiWorking'));
  try {
    for (let i = 0; i < base.n; i++) {
      if (cancelled) throw new Error('cancelado');
      await base.draw(i, cx, W, H);
      const mask = await ai.bgMask(c, W, H, p => { if (p < 1) phase(T('aiDownloading', { p: Math.round(p * 100) })); }, model);
      frames.push(await createImageBitmap(ai.applyMask(c, W, H, mask, fill)));
      phase(T('gifBgFrame', { i: i + 1, n: base.n }));
      onProg((i + 1) / base.n);
    }
  } catch (e) { frames.forEach(f => f.close()); throw e; }
  return { ...base, w: W, h: H, alpha: !fill, draw: async (i, cx2, w2, h2) => { cx2.clearRect(0, 0, w2, h2); cx2.drawImage(frames[i], 0, 0, w2, h2); }, close: () => { frames.forEach(f => f.close()); base.close && base.close(); } };
}
let aiGen = 0, gpuP = null;
async function aiNote(job) {
  const el = $('aiNote'), on = ['bg', 'gifbg', 'up'].includes(job);
  el.classList.toggle('hidden', !on);
  if (!on) return;
  const g = ++aiGen, model = job === 'up' ? 'up' : $('bgModel').value;
  gpuP = gpuP || (async () => { try { return !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch (e) { return false; } })();
  let cached = false; try { cached = await (await loadAI()).isModelCached(model); } catch (e) {}
  const gpu = await gpuP;
  if (g !== aiGen) return;
  el.textContent = [cached ? T('aiNoteReady') : T('aiNoteDl', { s: model === 'up' ? '5 MB' : '84 MB' }), gpu ? '' : T('aiNoteSlow')].filter(Boolean).join(' ');
}

// ---------- ajustes guardados, favoritos e historial ----------
const CTL = ['res', 'vfmt', 'fps', 'rot', 'mute', 'gmax', 'speed', 'afx', 'bgModel', 'bgFill', 'bgColor', 'upScale', 'imgFmt', 'imgMax', 'frMode', 'frEvery', 'frFmt', 'notify'];
const snap = () => ({ opt: JSON.parse(JSON.stringify(opt)), ctl: Object.fromEntries(CTL.map(id => [id, $(id).type === 'checkbox' ? $(id).checked : $(id).value])) });
function applySnap(sn) {
  if (!sn) return;
  if (sn.opt) { const { act, ...rest } = sn.opt; Object.assign(opt, rest); opt.act = { ...ACT0, ...(act || {}) }; }
  for (const [id, v] of Object.entries(sn.ctl || {})) {
    const e = $(id); if (!e) continue;
    if (e.type === 'checkbox') e.checked = !!v && (id !== 'notify' || (!!window.Notification && Notification.permission === 'granted'));
    else if (e.tagName !== 'SELECT' || [...e.options].some(o => o.value === String(v))) e.value = v;
  }
}
let saveT = null;
function saveSettings() { clearTimeout(saveT); saveT = setTimeout(() => store.set('ajustes', snap()), 200); }
function renderFavs() {
  const f = store.get('favoritos') || [];
  setHTML($('favs'), f.map((x, i) => `<span class="fav"><button class="chip" data-fav="${i}">${esc(x.name)}</button><button class="mini ghostx" data-fdel="${i}" aria-label="${esc(T('delFav', { n: x.name }))}">×</button></span>`).join(''));
  $('favEmpty').classList.toggle('hidden', f.length > 0);
  $('favName').placeholder = T('favPh');
}
$('favSave').addEventListener('click', () => { $('favForm').classList.remove('hidden'); $('favSave').classList.add('hidden'); $('favName').value = ''; $('favName').focus(); });
const favOk = () => {
  const n = $('favName').value.trim(); if (!n) return;
  const f = (store.get('favoritos') || []).filter(x => x.name !== n); f.push({ name: n, s: snap() }); store.set('favoritos', f.slice(-12));
  $('favForm').classList.add('hidden'); $('favSave').classList.remove('hidden'); renderFavs();
};
$('favOk').addEventListener('click', favOk);
$('favName').addEventListener('keydown', e => { if (e.key === 'Enter') favOk(); if (e.key === 'Escape') { $('favForm').classList.add('hidden'); $('favSave').classList.remove('hidden'); } });
$('favs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || busy) return;
  const f = store.get('favoritos') || [];
  if (b.dataset.fav != null) { const x = f[+b.dataset.fav]; if (x) { applySnap(x.s); render(); refreshEstimate(); } }
  else if (b.dataset.fdel != null) { f.splice(+b.dataset.fdel, 1); store.set('favoritos', f); renderFavs(); }
});
function addHist(n, j, a, b) { const h = store.get('historial') || []; h.unshift({ n, j, a, b, d: Date.now() }); store.set('historial', h.slice(0, 40)); renderHist(); }
function renderHist() {
  const h = store.get('historial') || [];
  $('histSec').classList.toggle('hidden', !h.length);
  const df = new Intl.DateTimeFormat(window.LANG === 'es' ? 'es' : 'en', { dateStyle: 'short', timeStyle: 'short' });
  setHTML($('hist'), h.map(x => `<li><span class="hd">${esc(df.format(new Date(x.d)))}</span><span class="hn">${esc(x.n)}</span><span class="hm">${esc(T('job_' + x.j))} · ${fmt(x.a)} → <b>${fmt(x.b)}</b></span></li>`).join(''));
}
$('histClear').addEventListener('click', () => { store.set('historial', []); renderHist(); });

// ---------- avisar al terminar ----------
$('notify').addEventListener('change', async e => {
  $('notifyNote').textContent = '';
  if (e.target.checked && window.Notification && Notification.permission !== 'granted') {
    let p = 'denied'; try { p = await Notification.requestPermission(); } catch (x) {}
    if (p !== 'granted') { e.target.checked = false; $('notifyNote').textContent = T('notifyDenied'); }
  }
  saveSettings();
});
if (!window.Notification) $('notifyBox').classList.add('hidden');
async function notifyDone(title, body, secs) {
  if (document.hidden) document.title = '✓ ' + T('title');
  if (!$('notify').checked || !window.Notification || Notification.permission !== 'granted' || (!document.hidden && secs < 20)) return;
  try { const r = await navigator.serviceWorker?.getRegistration(); if (r) { await r.showNotification(title, { body, icon: 'icon-192.png', tag: 'compresor' }); return; } } catch (e) {}
  try { new Notification(title, { body, icon: 'icon-192.png' }); } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = T('title'); });

// ---------- archivos compartidos desde otra app (Android: Compartir → Compresor) ----------
(async () => {
  if (!/[?&]compartido=1/.test(location.search) || !('caches' in window)) return;
  try {
    const c = await caches.open('compresor-compartido'), fs = [];
    for (const k of await c.keys()) { const r = await c.match(k); if (r) { const b = await r.blob(); fs.push(new File([b], decodeURIComponent(r.headers.get('x-name') || 'archivo'), { type: b.type, lastModified: Date.now() })); } await c.delete(k); }
    history.replaceState(null, '', location.pathname);
    if (fs.length) addFiles(fs);
  } catch (e) { console.warn(e); }
})();

applySnap(store.get('ajustes'));
renderHist();

render();
}
