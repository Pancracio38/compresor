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
const tPrec = (s, n = 1) => { const k = 10 ** n; s = Math.max(0, Math.round(s * k) / k); const m = Math.floor(s / 60), x = s - m * 60; return m + ':' + (x < 9.9999 ? '0' : '') + dec(x.toFixed(n)); };
const secsT = s => s < 60 ? dec(s.toFixed(1)) + ' s' : t(s);   // cuánto dura un trozo
const parseTime = str => { str = String(str).trim().replace(',', '.'); if (!str) return NaN; const p = str.split(':').map(Number); if (p.some(isNaN)) return NaN; return p.reduce((a, b) => a * 60 + b, 0); };
const even = n => Math.max(2, Math.round(n / 2) * 2);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const tick = () => new Promise(r => setTimeout(r, 0));
const baseName = n => n.replace(/\.[^.]+$/, '');
// Con qué nombre sale. Al seguir editando un resultado se parte del nombre del primer archivo (it.file.base), para no juntar
// «editado - comprimido - …», y no se repite el nombre de ningún paso anterior (it.file.past)
const nameOf = it => it.file.base || baseName(it.file.name);
const usedName = (it, n) => [it.file.name, ...(it.file.past || [])].some(x => x.toLowerCase() === n.toLowerCase());
const outName = (it, suf, ext) => { for (let i = 1; ; i++) { const n = nameOf(it) + suf + (i > 1 ? ' ' + i : '') + '.' + ext; if (!usedName(it, n)) return n; } };
const mkInput = f => new M.Input({ source: new M.BlobSource(f), formats: M.ALL_FORMATS });

// Solo reemplaza el contenido si cambió (así un clic no se pierde cuando algo se vuelve a dibujar)
const setHTML = (el, html) => { if (el._html !== html) { el._html = html; el.innerHTML = html; } };

// ---------- estado ----------
let items = [], sel = null, uid = 0, busy = false, cancelled = false, conv = null, sampConv = null, wake = null, lock = Promise.resolve();
const CV0 = { video: 'mp4', audio: 'mp3', img: 'jpg', gif: 'mp4' };
const opt = { vmode: 'q', qual: 'media', vt: { v: 300, u: 'MB' }, gt: { v: 10, u: '%' }, imt: { v: 500, u: 'KB' }, cv: { ...CV0 }, af: 'mp3', vf: { c: 'auto', e: 'same' } };
// El modo elegido en el panel (null = inicio); cada tipo de archivo tiene su trabajo para ese modo
let goal = null;
const GOALS = {
  compress: { video: 'compress', gif: 'gif', img: 'img', audio: 'acomp' },
  convert: { video: 'vconv', gif: 'gconv', img: 'iconv', audio: 'audio' },
  edit: { video: 'compress', img: 'iedit', gif: 'gedit' },
  up: { img: 'up', gif: 'gifup', video: 'vup' },
  bg: { img: 'bg', gif: 'gifbg' },
  gif: { video: 'gif' },
  merge: { video: 'compress' },
  audio: { video: 'audio', audio: 'audio' },
  frames: { video: 'frames' },
  sticker: { img: 'stk', gif: 'stk', video: 'stk' }
};
const GOAL_LIST = ['compress', 'convert', 'edit', 'bg', 'up', 'sticker', 'gif', 'merge', 'audio', 'frames'];
// el panel izquierdo: los modos por grupos, y la dirección de cada uno (…/#comprimir)
const NAV = [['grpAny', ['compress', 'convert', 'edit']], ['grpAi', ['bg', 'up', 'sticker']], ['grpVid', ['gif', 'merge', 'audio', 'frames']]];
const HASH = { compress: 'comprimir', convert: 'convertir', edit: 'recortar', bg: 'quitar-fondo', up: 'mejorar', sticker: 'stickers', gif: 'hacer-gif', merge: 'unir-videos', audio: 'sacar-audio', frames: 'sacar-fotos' };
const ICON = {
  compress: '<path d="M4 12h16M12 2.8v5.6M8.8 5.6 12 8.8l3.2-3.2M12 21.2v-5.6M8.8 18.4l3.2-3.2 3.2 3.2"/>',
  convert: '<path d="M4 8.5h14l-4-4M20 15.5H6l4 4"/>',
  edit: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.6 7.6 20 18M8.6 16.4 20 6"/>',
  up: '<path d="M10.5 3.5c1 4.6 2.4 6 7 7-4.6 1-6 2.4-7 7-1-4.6-2.4-6-7-7 4.6-1 6-2.4 7-7z"/><path d="M18.5 15v6M15.5 18h6"/>',
  bg: '<circle cx="12" cy="8.6" r="3.8"/><path d="M5 20.5c.7-4 3.4-6 7-6s6.3 2 7 6"/><path d="M3 7.5V3h4.5M16.5 3H21v4.5"/>',
  gif: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M9.5 10H8a1.5 1.5 0 0 0-1.5 1.5v1A1.5 1.5 0 0 0 8 14h1.5v-2M12.5 10v4M15.5 14v-4h2.5M15.5 12h2"/>',
  merge: '<path d="M4 5c5.5 0 5.5 7 11 7h5M4 19c5.5 0 5.5-7 11-7"/><path d="m16.8 8.6 3.4 3.4-3.4 3.4"/>',
  audio: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  frames: '<path d="M4.3 7.5h3L9 4.8h6l1.7 2.7h3A1.8 1.8 0 0 1 21.5 9.3v8.2a1.8 1.8 0 0 1-1.8 1.8H4.3a1.8 1.8 0 0 1-1.8-1.8V9.3A1.8 1.8 0 0 1 4.3 7.5z"/><circle cx="12" cy="13" r="3.5"/>',
  sticker: '<path d="M21 12.5V6a3 3 0 0 0-3-3H6a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3h6.5z"/><path d="M12.5 21v-5.5a3 3 0 0 1 3-3H21"/><path d="M8 13.2c.9 1.3 2 1.9 3.5 1.9M8.5 8.5v.4M14.5 8.5v.4"/>'
};
const icon = g => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[g]}</svg>`;
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const XICON = svg('m6 6 12 12M18 6 6 18'), UPICON = svg('m5 15 7-7 7 7'), DOWNICON = svg('m5 9 7 7 7-7'), TOICON = svg('M4 12h15M13 6l6 6-6 6');
// a qué modo pertenece cada trabajo del historial
const JOB_GOAL = { compress: 'compress', img: 'compress', acomp: 'compress', gif: 'gif', audio: 'audio', frames: 'frames', bg: 'bg', gifbg: 'bg', up: 'up', vup: 'up', gifup: 'up', merge: 'merge', vconv: 'convert', gconv: 'convert', ganim: 'convert', iconv: 'convert', pdf: 'convert', iedit: 'edit', gedit: 'edit', edit: 'edit', stk: 'sticker' };
const AUDIO_OUT = ['mp3', 'm4a', 'wav', 'ogg', 'flac'];
const STILL_OUT = ['png', 'jpg'], ANIM_OUT = ['gif', 'webp', 'avif'];
const CHIPS = {
  video: [[10, 'MB', 'chipDiscord'], [25, 'MB', 'chipMail'], [50, 'MB', ''], [100, 'MB', ''], [300, 'MB', ''], [50, '%', 'chipOrig']],
  gif: [[256, 'KB', 'chipEmoji'], [512, 'KB', 'chipSticker'], [1, 'MB', ''], [2, 'MB', ''], [5, 'MB', ''], [8, 'MB', 'chipProfile'], [10, '%', 'chipOrig']],
  img: [[100, 'KB', 'chipWeb'], [200, 'KB', ''], [500, 'KB', ''], [1, 'MB', ''], [2, 'MB', ''], [50, '%', 'chipOrig']]
};
// compress | edit(=compress) | gif | gifbg | gedit | ganim | audio | acomp | frames | vconv | gconv | bg | up | img | iconv | iedit | null (no aplica)
function jobOf(it) {
  if (!it || !it.kind || !goal) return null;
  let j = GOALS[goal][it.kind] || null;
  if (j === 'vconv') { const f = opt.cv.video; j = ANIM_OUT.includes(f) ? 'gif' : AUDIO_OUT.includes(f) ? 'audio' : 'vconv'; }
  if (j === 'gconv') { const f = opt.cv.gif; j = STILL_OUT.includes(f) ? 'iconv' : ANIM_OUT.includes(f) ? 'ganim' : 'gconv'; }
  return j;
}
// el resultado se llama "comprimido" solo cuando la tarea fue comprimir
const COMP_JOBS = ['compress', 'img', 'acomp'];
const isComp = it => !!it && (COMP_JOBS.includes(jobOf(it)) || (jobOf(it) === 'gif' && it.kind === 'gif')) && goal !== 'edit' && goal !== 'merge';
const resLbl = it => T(isComp(it) ? 'result' : 'resultGen');
const gifJob = it => ['gif', 'gifbg', 'gedit', 'ganim'].includes(jobOf(it));
// En qué sale una imagen animada: al convertir, lo que se eligió; si no, lo mismo que traía (GIF, WebP o AVIF)
const animFmt = it => { const f = goal === 'convert' ? opt.cv[it.kind] : it.kind === 'gif' && it.info ? it.info.type.slice(6) : 'gif'; return f === 'avif' && canAvif === false && goal !== 'convert' ? 'webp' : f; };
const FMT_LBL = { webp: 'WebP', webm: 'WebM' }, fmtUp = f => FMT_LBL[f] || f.toUpperCase();
const tgtKey = it => gifJob(it) ? 'gt' : jobOf(it) === 'img' ? 'imt' : 'vt';
const tgtOf = it => opt[tgtKey(it)];
// al editar, quitar el fondo o convertir manda la calidad: el tope es solo para que el peso no se dispare
const targetBytes = it => { const j = jobOf(it); if (j === 'ganim') return Infinity; if (j === 'gedit' || j === 'gifbg') return Math.max(it.file.size * 1.25, 500 * KiB); const g = tgtOf(it); return g.u === '%' ? it.file.size * g.v / 100 : g.v * (g.u === 'MB' ? MiB : KiB); };
const SPEED_JOBS = ['compress', 'gif', 'audio', 'gifbg', 'gedit', 'acomp'];
const spdOf = it => SPEED_JOBS.includes(jobOf(it)) ? (+$('speed').value || 1) : 1;
// En "Recortar y editar" se guarda con la calidad más alta y la resolución original
const VM = () => goal === 'edit' ? 'q' : opt.vmode;
const QL = () => goal === 'edit' ? 'alta' : opt.qual;
const RES = () => goal === 'edit' ? 'orig' : $('res').value;
// «Formato» de un video: cada modo recuerda el suyo (al editar, igual que el original; al comprimir, el más liviano)
const vfKey = () => goal === 'edit' ? 'e' : 'c';
const VF = () => { const v = opt.vf[vfKey()]; return goal === 'merge' && v === 'same' ? 'auto' : v; };
const CROP_JOBS = ['compress', 'gif', 'gifbg', 'gedit', 'frames', 'bg', 'up', 'img', 'iedit', 'stk', 'vup', 'gifup'];
const TRIM_JOBS = ['compress', 'gif', 'audio', 'acomp', 'frames', 'vconv', 'stk', 'vup', 'gedit', 'gifbg', 'gifup', 'gconv', 'ganim'];
const cropOn = it => CROP_JOBS.includes(jobOf(it));
// el giro de cada archivo: 0, 90, 180 o 270, en sentido horario
const rotOn = it => ['compress', 'gif', 'iedit', 'gedit'].includes(jobOf(it));
const rotOf = it => rotOn(it) && it.rot || 0;
const trimOn = it => TRIM_JOBS.includes(jobOf(it)) || oneOf(it);
const ctxOf = it => {
  const I = it.info || {}, gif = it.kind === 'gif' && !!it.info, D = gif ? lenOf(it) : I.dur || 0, e = gif ? 0.001 : 0.05;
  const cr = cropOn(it) ? it.crop || null : null, one = oneOf(it) && !!it.trim, tr = !one && trimOn(it) ? it.trim || null : null;
  return { file: it.file, info: gif && tr ? gifCut(it.info, tr) : it.info, a: one ? posOf(it) : tr ? tr.a : 0, b: tr ? tr.b : D, get dur() { return Math.max(gif ? 0.02 : 0.1, this.b - this.a); }, trimmed: !!tr && (tr.a > e || tr.b < D - e), crop: cr, w: cr ? cr.w : I.w, h: cr ? cr.h : I.h, rot: rotOf(it), spd: spdOf(it) };
};
const wh = X => X.rot % 180 ? [X.h, X.w] : [X.w, X.h];   // las medidas ya girado
const cropOpt = c => ({ left: c.x, top: c.y, width: c.w, height: c.h });
const mergeOn = () => goal === 'merge' && items.filter(x => x.kind === 'video' && !broken(x)).length > 1;
const pdfOn = () => goal === 'convert' && opt.cv.img === 'pdf' && $('pdfOne').checked && items.filter(x => x.kind === 'img' && !broken(x)).length > 1;
// Carga una librería solo cuando hace falta (HEIC, TIFF, MP3)
const libs = {};
const loadScript = src => libs[src] || (libs[src] = new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete libs[src]; rej(new Error(T('libFailed'))); }; document.head.appendChild(s); }));
let aiP = null;
const VQ = new URL(document.currentScript.src).search;   // el mismo ?v=… con el que se pidió app.js
let avP = null;
const loadAvif = () => avP || (avP = import('./avif.js' + VQ).catch(e => { avP = null; throw e; }));
const loadAI = () => aiP || (aiP = import('./ai.js' + VQ).catch(e => { aiP = null; throw e; }));
const store = {
  get: k => { try { return JSON.parse(localStorage.getItem('compresor.' + k)); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem('compresor.' + k, JSON.stringify(v)); } catch (e) {} }
};

// ---------- piezas de la página ----------
const show = (id, on) => $(id).classList.toggle('hidden', !on);
const shown = id => !$(id).classList.contains('hidden');
const SMOOTH = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
const goTo = (id, block = 'start') => requestAnimationFrame(() => $(id).scrollIntoView({ behavior: SMOOTH, block }));
let toastT = null;
function toast(s) { $('toast').textContent = s; $('toast').classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('on'), 3400); }

// El círculo con «!»: una ventanita que sale al pasar el mouse, al tocar o con el teclado.
// data-i = texto de i18n · data-src = copia lo que dice otro elemento (oculto) · data-tx = texto suelto
const tip = $('tip');
let tipOf = null, tipPin = false, tipT = null;
const tipHTML = b => b.dataset.i ? T(b.dataset.i) : b.dataset.src ? $(b.dataset.src).innerHTML : esc(b.dataset.tx || '');
function tipPlace() {
  if (!tipOf || !tipOf.isConnected || !tipOf.offsetParent) return tipHide();
  const r = tipOf.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, W = document.documentElement.clientWidth, H = innerHeight;
  const x = Math.max(12, Math.min(W - w - 12, r.left + r.width / 2 - 34)), up = r.bottom + h + 22 > H && r.top - h - 14 > 0;
  tip.classList.toggle('up', up);
  tip.style.left = x + 'px'; tip.style.top = (up ? r.top - h - 14 : r.bottom + 14) + 'px';
  tip.style.setProperty('--ax', Math.max(22, Math.min(w - 22, r.left + r.width / 2 - x)) + 'px');
}
function tipShow(b, pin) {
  clearTimeout(tipT);
  const html = tipHTML(b); if (!html.trim()) return;
  if (tipOf && tipOf !== b) tipOf.setAttribute('aria-expanded', 'false');
  tipOf = b; tipPin = pin; $('tipText').innerHTML = html;
  b.setAttribute('aria-expanded', 'true'); tipPlace(); tip.classList.add('on');
}
function tipHide() { clearTimeout(tipT); if (tipOf) tipOf.setAttribute('aria-expanded', 'false'); tipOf = null; tipPin = false; tip.classList.remove('on'); }
document.addEventListener('pointerover', e => {
  if (e.pointerType !== 'mouse') return;
  const b = e.target.closest('.i');
  if (b && b !== tipOf) tipShow(b, false); else if (b || e.target.closest('#tip')) clearTimeout(tipT);
});
document.addEventListener('pointerout', e => { if (e.pointerType === 'mouse' && tipOf && !tipPin && e.target.closest('.i,#tip')) { clearTimeout(tipT); tipT = setTimeout(tipHide, 180); } });
document.addEventListener('click', e => {
  const b = e.target.closest('.i');
  if (b) { e.preventDefault(); if (tipOf === b && tipPin) tipHide(); else tipShow(b, true); }
  else if (tipOf && !e.target.closest('#tip')) tipHide();
});
document.addEventListener('focusout', e => { if (tipOf && e.target === tipOf) tipHide(); });
document.addEventListener('scroll', () => { if (tipOf) tipPlace(); }, { passive: true, capture: true });
addEventListener('resize', () => { if (tipOf) tipPlace(); });
// los «!» cuyo texto está vacío no se muestran, y cada uno dice de qué trata
function paintInfos() {
  document.querySelectorAll('.i[data-src]').forEach(b => b.classList.toggle('hidden', !$(b.dataset.src).textContent.trim()));
  document.querySelectorAll('.optl .i, .toolrow .i').forEach(b => { const l = b.parentElement.querySelector('.lbl,h3'); if (l) b.setAttribute('aria-label', T('info') + ': ' + l.textContent); });
  if (tipOf) { const h = tipHTML(tipOf); if (!h.trim()) tipHide(); else { $('tipText').innerHTML = h; tipPlace(); } }
}

// Listas cortas como botones. El <select> sigue siendo el dueño del valor (ajustes guardados, avisos de cambio); los botones lo muestran y lo cambian.
const SEGS = [...document.querySelectorAll('select[data-seg]')].map(s => {
  const g = document.createElement('div');
  g.className = ('seg ' + s.dataset.seg).trim(); g.dataset.for = s.id; g.setAttribute('role', 'group');
  s.hidden = true; s.after(g);
  g.addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b || busy) return; if (s.value === b.dataset.v) { if (b.dataset.v === 'hand' && !selOpen()) $('selToggle').click(); return; } s.value = b.dataset.v; s.dispatchEvent(new Event('change', { bubbles: true })); });
  return { s, g };
});
function paintSegs() {
  for (const { s, g } of SEGS) {
    setHTML(g, [...s.options].filter(o => !o.hidden).map(o => `<button type="button" class="chip" data-v="${esc(o.value)}">${esc(/^\d\.\d/.test(o.text) ? dec(o.text) : o.text)}</button>`).join(''));
    for (const b of g.children) b.setAttribute('aria-pressed', b.dataset.v === s.value);
    const l = g.closest('.opt').querySelector('.lbl'); if (l) g.setAttribute('aria-label', l.textContent);
  }
}

// ---------- el panel ----------
// En pantallas chicas se abre desde la izquierda; se cierra eligiendo, tocando afuera, con Esc o con «atrás».
const menuOpen = () => document.body.classList.contains('menu');
let menuCW = null, menuFrom = null;
function openMenu(e) {
  if (menuOpen()) return closeMenu();
  menuFrom = e && e.currentTarget; tipHide();
  document.body.classList.add('menu'); $('menuBtn').setAttribute('aria-expanded', 'true'); $('page').inert = true;
  const cur = $('side').querySelector('.nv[aria-current]') || $('side').querySelector('.nv'); setTimeout(() => cur && cur.focus({ preventScroll: true }), 60);
  if (window.CloseWatcher) try { menuCW = new CloseWatcher(); menuCW.onclose = () => { menuCW = null; closeMenu(); }; } catch (x) {}
}
function closeMenu() {
  if (!menuOpen()) return;
  document.body.classList.remove('menu'); $('menuBtn').setAttribute('aria-expanded', 'false'); $('page').inert = false;
  if (menuCW) { const c = menuCW; menuCW = null; c.onclose = null; c.destroy(); }
  if (menuFrom) menuFrom.focus({ preventScroll: true });
}
$('menuBtn').addEventListener('click', openMenu); $('barMode').addEventListener('click', openMenu); $('veil').addEventListener('click', closeMenu);
matchMedia('(min-width:900px)').addEventListener('change', closeMenu);
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (tipOf) tipHide(); else closeMenu(); } });
$('skip').addEventListener('click', () => { $('main').focus(); scrollTo(0, 0); });

function renderNav() {
  setHTML($('nav'), NAV.map(([k, gs]) => `<p class="grp">${esc(T(k))}</p><ul>${gs.map(g => `<li><a class="nv" href="#${HASH[g]}" data-g="${g}">${icon(g)}<span>${esc(T('g_' + g))}</span></a></li>`).join('')}</ul>`).join(''));
  const ok = items.filter(x => x.kind && x.info && !isStk(x));
  $('nav').querySelectorAll('.nv').forEach(a => {
    const g = a.dataset.g;
    if (g === goal) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    a.classList.toggle('na', !!ok.length && !ok.some(x => GOALS[g][x.kind]));   // con lo que hay cargado no se puede
  });
  document.body.classList.toggle('busy', busy);
  document.body.dataset.goal = goal || '';
  show('barMode', !!goal); show('barWord', !goal);
  if (goal) { setHTML($('barIcon'), icon(goal)); $('barName').textContent = T('g_' + goal); }
}
// Cambiar de modo, con su dirección para poder volver con «atrás» o guardar el enlace
const goalOf = h => Object.keys(HASH).find(g => '#' + HASH[g] === h) || null;
const urlOf = g => g ? '#' + HASH[g] : location.pathname + location.search;
history.scrollRestoration = 'manual';
function nav(g, push = true) {
  if (busy && g !== goal) { toast(T('busyNow')); return false; }
  closeMenu(); tipHide();
  if (g !== goal) { setGoal(g); if (push) history.pushState(null, '', urlOf(g)); }
  scrollTo(0, 0);
  return true;
}
// ventanas: historial, preguntas, instalar (se cierran con la X, tocando afuera, con Esc o con «atrás»)
const openDlg = id => { const d = $(id); tipHide(); if (!d.open) d.showModal ? d.showModal() : d.setAttribute('open', ''); d.scrollTop = 0; };
const shutDlg = d => d.close ? d.close() : d.removeAttribute('open');
document.querySelectorAll('.dlg').forEach(d => d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-shut]')) shutDlg(d); }));
addEventListener('popstate', () => { const g = goalOf(location.hash); if (g !== goal && !nav(g, false)) history.pushState(null, '', urlOf(goal)); });
document.addEventListener('click', e => {
  const a = e.target.closest('a[data-g],a[data-home],[data-open]');
  if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  if (a.dataset.open) { closeMenu(); return openDlg(a.dataset.open); }
  if (nav(a.dataset.g || null) && !a.closest('#nav')) $('main').focus({ preventScroll: true });
});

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
  openDlg('instDlg');
}
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; paintInst(); });
window.addEventListener('appinstalled', () => { deferred = null; store.set('instLater', Date.now() + 3650 * 864e5); paintInst(); });
$('install').addEventListener('click', instalar);
$('instGo').addEventListener('click', instalar);
$('instNo').addEventListener('click', () => { store.set('instLater', Date.now() + 7 * 864e5); paintInst(); });
paintInst();
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1')) navigator.serviceWorker.register('sw.js').catch(() => {});

// ---------- elegir archivos ----------
const drop = $('drop');
const pickFile = () => { if (busy) toast(T('busyNow')); else $('file').click(); };
function clearItems() { if (busy) return; items.filter(x => !isStk(x)).forEach(disposeItem); items = items.filter(isStk); sel = null; sums = {}; hideResult(); render(); }
$('file').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickFile(); } });
$('hero').addEventListener('click', e => { if (!e.target.closest('.i')) pickFile(); });
$('addMore').addEventListener('click', pickFile);
$('clearAll').addEventListener('click', clearItems); $('homeClear').addEventListener('click', clearItems);
// se puede soltar en cualquier parte de la página (menos lo que se arrastra desde la misma página)
let dragT = null, dragOwn = false;
const dragOff = () => { clearTimeout(dragT); document.body.classList.remove('dragging'); };
const hasFiles = e => !dragOwn && !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
document.addEventListener('dragstart', () => { dragOwn = true; }); document.addEventListener('dragend', () => { dragOwn = false; });
document.addEventListener('dragenter', e => { if (hasFiles(e)) e.preventDefault(); });
document.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); if (busy) return; document.body.classList.add('dragging'); clearTimeout(dragT); dragT = setTimeout(dragOff, 700); });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) dragOff(); });
document.addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); dragOff(); if (busy) toast(T('busyNow')); else addFiles([...e.dataTransfer.files]); });
// pegar un archivo con Ctrl+V
document.addEventListener('paste', e => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length && !busy) addFiles(fs); });

// ¿Es una imagen animada? GIF, WebP (como los stickers de WhatsApp) o AVIF: las tres se tratan igual. Devuelve su tipo, o null
async function animType(f) {
  const gif = /\.gif$/i.test(f.name) || f.type === 'image/gif' ? 'image/gif' : null;
  try {
    const h = new Uint8Array(await f.slice(0, 64).arrayBuffer()), s = String.fromCharCode(...h);
    if (s.startsWith('GIF8')) return 'image/gif';
    if (s.startsWith('RIFF') && s.slice(8, 16) === 'WEBPVP8X' && h[20] & 2) return 'image/webp';
    if (s.slice(4, 8) === 'ftyp' && s.slice(8, h[2] * 256 + h[3]).includes('avis')) return 'image/avif';
  } catch (e) {}
  return gif;
}

const IMG_RE = /\.(png|jpe?g|jfif|pjpeg|webp|bmp|avif|heic|heif|hif|tiff?|svg|ico|cur)$/i;
const AUD_RE = /\.(mp3|wav|wave|m4a|aac|ogg|oga|opus|flac|weba)$/i;
// Nombre corto del formato, para mostrarlo ("HEIC → JPG")
function fmtLabel(f) {
  const ext = (/\.([a-z0-9]{2,5})$/i.exec(f.name) || [])[1];
  const m = { jpeg: 'JPG', jfif: 'JPG', pjpeg: 'JPG', tif: 'TIFF', 'svg+xml': 'SVG', 'x-icon': 'ICO', 'vnd.microsoft.icon': 'ICO', quicktime: 'MOV', 'x-matroska': 'MKV', mpeg: 'MP3', 'x-m4a': 'M4A', wave: 'WAV', 'x-wav': 'WAV', hif: 'HEIF' };
  const k = (ext || (f.type || '').split('/')[1] || '').toLowerCase();
  return m[k] || k.toUpperCase();
}
async function kindOf(f) {
  if (await animType(f)) return 'gif';
  if ((f.type && f.type.startsWith('image/')) || IMG_RE.test(f.name)) return 'img';
  if ((f.type && f.type.startsWith('audio/')) || AUD_RE.test(f.name)) return 'audio';
  return 'video';
}
// Abre cualquier imagen: lo que el navegador entiende directo, y si no HEIC/HEIF (iPhone, Pinterest), TIFF o SVG
async function decodeImage(f) {
  const head = new Uint8Array(await f.slice(0, 64).arrayBuffer()), str = String.fromCharCode(...head);
  const isSvg = /svg/i.test(f.type) || /\.svg$/i.test(f.name) || /<svg|<\?xml/i.test(str);
  if (!isSvg) { try { return await createImageBitmap(f); } catch (e) {} }
  if (str.slice(4, 8) === 'ftyp' || /\.(heic|heif|hif)$/i.test(f.name) || /hei[cf]/i.test(f.type)) {
    await loadScript('lib/heic-to.js');
    return await window.HeicTo({ blob: f, type: 'bitmap' });
  }
  if (str.startsWith('II*\0') || str.startsWith('MM\0*')) {
    await loadScript('lib/UTIF.js');
    const buf = await f.arrayBuffer(), U = window.UTIF, ifds = U.decode(buf);
    const ifd = ifds.reduce((a, b) => ((b.t256 || [0])[0] * (b.t257 || [0])[0] > (a.t256 || [0])[0] * (a.t257 || [0])[0] ? b : a), ifds[0]);
    U.decodeImage(buf, ifd);
    return await createImageBitmap(new ImageData(new Uint8ClampedArray(U.toRGBA8(ifd).buffer), ifd.width, ifd.height));
  }
  if (isSvg) {
    const url = URL.createObjectURL(f.type ? f : new Blob([f], { type: 'image/svg+xml' }));
    try {
      const im = new Image(); im.src = url; await im.decode();
      let w = im.naturalWidth || 1024, h = im.naturalHeight || 1024; const k = Math.max(1, 1600 / Math.max(w, h)); w = Math.round(w * k); h = Math.round(h * k);
      const c = new OffscreenCanvas(w, h); c.getContext('2d').drawImage(im, 0, 0, w, h);
      return await createImageBitmap(c);
    } finally { URL.revokeObjectURL(url); }
  }
  throw new Error('imagen');
}
async function imgOpen(f) {
  const bmp = await decodeImage(f);
  const w = bmp.width, h = bmp.height, c = new OffscreenCanvas(Math.min(64, w), Math.min(64, h)), cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0, c.width, c.height);
  const px = cx.getImageData(0, 0, c.width, c.height).data; let alpha = false;
  for (let p = 3; p < px.length; p += 4) if (px[p] < 250) { alpha = true; break; }
  return { bmp, w, h, alpha, fmt: fmtLabel(f) };
}
// Miniatura propia (sirve también para HEIC o TIFF, que el navegador no muestra)
async function bmpThumb(bmp) {
  const k = Math.min(1, 320 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}
async function audioOpen(f) {
  const input = mkInput(f);
  try {
    const tracks = await input.getAudioTracks();
    if (!tracks.length) throw new Error('sin audio');
    const dur = await input.computeDuration(), atracks = [];
    for (const a of tracks) {
      let dc = false, br = 0;
      try { dc = await a.canDecode(); } catch (e) {}
      try { br = (await a.computePacketStats(400)).averageBitrate || 0; } catch (e) {}
      atracks.push({ id: a.id, codec: a.codec, dec: dc, ch: a.numberOfChannels, sr: a.sampleRate, br });
    }
    return { dur, w: 0, h: 0, fps: 0, atracks, audio: true, subs: 0, fmt: fmtLabel(f) };
  } finally { try { input.dispose(); } catch (e) {} }
}

const isStk = x => x.st === 'done' && !!x.out && !!x.out.stk;          // un sticker terminado (es del paquete)
const broken = x => x.st === 'error' && !x.info;                      // no se pudo abrir
const freeOut = o => { if (o && o.url) URL.revokeObjectURL(o.url); };
function addFiles(list) {
  if (busy || !list.length) return;
  if (!goal) { items.filter(broken).forEach(disposeItem); items = items.filter(x => !broken(x)); }
  const added = list.map(f => ({ id: ++uid, file: f, kind: null, info: null, trim: null, crop: null, st: 'read', est: null, out: null, err: '', thumb: '' }));
  items.push(...added);
  if (!sel || !items.includes(sel) || goal === 'sticker' || sel.st === 'done' || !jobOf(sel)) sel = added[0];
  hideResult();
  render();
  if (goal === 'sticker') toFile();
  (async () => { for (const it of added) await openItem(it); })();
}

async function openItem(it) {
  try {
    it.kind = await kindOf(it.file);
    if (!goal) renderHome();
    if (it.kind === 'gif') {
      if (!CAN_GIFDEC) throw new Error(T('noGifBrowser'));
      it.info = await gifOpen(it.file);
      it.thumb = URL.createObjectURL(it.file);
      if (it.info.n > 1) { it.trim = { a: 0, b: lenOf(it) }; stkTrim(it); }
    } else if (it.kind === 'img') {
      if (!CAN_IMG) throw new Error(T('noImgBrowser'));
      it.info = await imgOpen(it.file);
      it.thumb = await bmpThumb(it.info.bmp);
      if (['JPG', 'PNG', 'WEBP', 'AVIF', 'BMP', 'ICO', 'SVG'].includes(it.info.fmt)) it.view = URL.createObjectURL(it.file);
    } else {
      if (!M) throw new Error(T('noVideoBrowser'));
      if (it.kind === 'video') {
        try { it.info = await videoOpen(it.file); }
        catch (e) { if (!/sin video/.test(e.message)) throw e; it.kind = 'audio'; }   // un MP4 o WebM que solo tiene audio
      }
      if (it.kind === 'audio') it.info = await audioOpen(it.file);
      else if (!CAN_VIDEO) throw new Error(T('noVideoBrowser'));
      it.trim = { a: 0, b: it.info.dur }; stkTrim(it);
      if (it.kind === 'video') try { it.thumb = await frameURL(it.file, it.info.dur * 0.1, 160); } catch (e) {}
    }
    it.st = 'ready';
  } catch (e) {
    console.error(e);
    try { it.info && it.info.dec && it.info.dec.close(); it.info && it.info.bmp && it.info.bmp.close(); } catch (x) {}
    it.info = null; it.st = 'error';
    it.err = e && /browser|navegador|internet/i.test(e.message) ? e.message : T(it.kind === 'gif' ? 'cantReadGif' : it.kind === 'img' ? 'cantReadImg' : it.kind === 'audio' ? 'cantReadAudio' : 'cantReadVideo');
  }
  if (!items.includes(it)) return disposeItem(it);
  if (it === sel) autoTools();
  render();
  if (it === sel) { redraw(); if (goal === 'sticker') toFile(); }
}

function disposeItem(it) {
  if (PL.it === it) plClose();
  if (GC.it === it) gifDrop();
  try { it.info && it.info.dec && it.info.dec.close(); } catch (e) {}
  try { it.info && it.info.bmp && it.info.bmp.close(); } catch (e) {}
  if (it.thumb && it.thumb.startsWith('blob:')) URL.revokeObjectURL(it.thumb);
  if (it.view) URL.revokeObjectURL(it.view);
  freeOut(it.out); Object.values(it.keep || {}).forEach(k => freeOut(k.out));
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
  if (it.st === 'read') return esc(T('reading'));
  if (it.st === 'error') return esc(it.err);
  if (it.st === 'merged') return T('mergedInto', { n: esc(it.mergedName) });
  const i = it.info, sz = fmt(it.file.size);
  if (it.st === 'done') return isComp(it) ? `${sz} → <b>${fmt(it.out.size)}</b>` + (it.out.size < it.file.size ? ` (${T('less', { p: Math.round((1 - it.out.size / it.file.size) * 100) })})` : '') : `${esc(fmtLabel({ name: it.out.name, type: '' }))} · <b>${fmt(it.out.size)}</b>`;
  const meta = [sz, it.kind === 'video' || it.kind === 'audio' ? t(i.dur) : it.trim ? secsT(lenOf(it)) : '', it.kind === 'audio' ? '' : `${i.w}×${i.h}`].filter(Boolean).join(' · ');
  if (goal && it.st === 'ready' && !jobOf(it)) return '<span class="bad">' + esc(T('notForGoal', { g: T('g_' + goal) })) + '</span>';
  if (it.st === 'work') return esc(T('working')) + (it.pct != null ? ' ' + Math.floor(it.pct * 100) + ' %' : '');
  if (busy) return sz + ' · ' + esc(T('waiting'));
  if (it.st === 'cancel') return meta + ' · ' + esc(T('cancelledShort'));
  const X = ctxOf(it);
  return meta + (X.trimmed ? ' · ' + T('trimmedTo', { d: secsT(X.dur) }) : '') + (X.crop ? ' · ' + T('croppedTo', { w: Math.round(X.crop.w), h: Math.round(X.crop.h) }) : '');
}

function renderQueue() {
  const many = items.length > 1;
  setHTML($('queue'), items.map(it => {
    const kindLbl = it.kind === 'gif' ? 'GIF' : it.kind === 'video' ? T('kindVideo') : it.kind === 'img' ? T('kindImg') : it.kind === 'audio' ? T('kindAudio') : '…';
    const thumb = it.thumb ? `<img src="${esc(it.thumb)}" alt="" draggable="false">` : `<span class="ph">${kindLbl}</span>`;
    const done = it.st === 'done' && it.out;
    const inRes = !many && !!sum && sum.one === it;   // con un solo archivo, descargar y compartir ya están en «Resultado»
    let btns = '';
    if (done) {
      if (!inRes && it.out.url && !it.out.saved) btns += `<a class="mini dark" href="${esc(it.out.url)}" download="${esc(it.out.name)}">${T('download')}</a>`;
      if (!inRes && it.out.share) btns += `<button class="mini" data-act="share" data-id="${it.id}">${T('share')}</button>`;
      if (many && (it.out.cmp || it.out.gif || it.out.img)) btns += `<button class="mini" data-act="cmp" data-id="${it.id}">${T('seeResult')}</button>`;
      if (it.out.note) btns += `<button class="i" data-tx="${esc(it.out.note)}" aria-label="${esc(T('details'))}"></button>`;
    }
    const ordered = !busy && (mergeOn() && it.kind === 'video' || pdfOn() && it.kind === 'img');
    if (ordered) btns += `<button class="mini" data-act="up" data-id="${it.id}" aria-label="${esc(T('moveUp'))}">${UPICON}</button><button class="mini" data-act="down" data-id="${it.id}" aria-label="${esc(T('moveDown'))}">${DOWNICON}</button>`;
    const rm = busy ? '' : `<button class="x" data-act="rm" data-id="${it.id}" aria-label="${esc(T('remove') + ' ' + it.file.name)}">${XICON}</button>`;
    const bar = it.st === 'work' ? `<div class="qbar"><i style="width:${((it.pct || 0) * 100).toFixed(1)}%"></i></div>` : '';
    return `<li class="qi ${it.st === 'merged' ? 'done' : it.st}" data-id="${it.id}" aria-current="${it === sel && many}">
<button class="qsel" data-act="sel" data-id="${it.id}" aria-label="${esc(T('selectFile', { n: it.file.name }))}">${thumb}</button>
<div class="qmain" data-act="sel" data-id="${it.id}"><div class="name">${esc(it.file.name)}</div><div class="meta ${it.st === 'error' ? 'bad' : ''}">${statusText(it)}</div>${bar}</div>
<div class="qbtns${ordered ? ' many' : done && btns.includes('mini') ? ' acts' : ''}">${btns}</div>${rm}</li>`;
  }).join(''));
  show('qhint', many && !busy && !mergeOn() && items.filter(x => x.info && jobOf(x)).length > 1);
  show('clearAll', many && !busy); show('addMore', !busy);
}
const redraw = () => { drawStage(); refreshEstimate(); };
// abre solas las herramientas que son lo principal del modo; en los demás quedan plegadas
function autoTools() {
  const it = sel, X = it && it.info ? ctxOf(it) : null, free = !!it && !selOpen() && !isStk(it);   // marcando a mano, o con el sticker ya hecho, quedan cerradas
  show('trimBody', free && (EDIT_GOALS.includes(goal) || !!(X && X.trimmed)));
  show('cropBody', free && goal === 'edit' && !!it && (it.kind === 'img' || (it.kind === 'gif' && !(it.info && it.info.n > 2))));   // lo que no dura, solo se recorta
}
function choose(it) { sel = it; selView = null; show('selBody', !!it && handMode(it) && !hasMarks(it) && !SMALL.matches); autoTools(); render(); redraw(); }
$('queue').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const it = items.find(x => x.id === +b.dataset.id); if (!it) return;
  const act = b.dataset.act;
  if (act === 'sel') { if (sel !== it && !busy) choose(it); }
  else if (act === 'rm' && !busy) {
    items = items.filter(x => x !== it); disposeItem(it);
    if (it.st === 'done' || $('compare').dataset.id == it.id || !items.length) hideResult();
    if (sel === it) choose(items.find(x => jobOf(x)) || items[0] || null); else render();
  }
  else if ((act === 'up' || act === 'down') && !busy) {
    const i = items.indexOf(it), j = i + (act === 'up' ? -1 : 1);
    if (j >= 0 && j < items.length) { [items[i], items[j]] = [items[j], items[i]]; render(); const n = $('queue').querySelector(`[data-act=${act}][data-id="${it.id}"]`); if (n) n.focus(); }
  }
  else if (act === 'share') shareOut(it);
  else if (act === 'cmp') { openCompare(it); goTo('resSec'); }
});
async function shareOut(it) { try { await navigator.share({ files: [it.out.file], title: it.out.name }); } catch (x) {} }

// ---------- opciones ----------
function renderChips() {
  const k = sel ? tgtKey(sel) : 'vt', cur = opt[k];
  const list = CHIPS[{ vt: 'video', gt: 'gif', imt: 'img' }[k]].filter(([v, u]) => k !== 'gt' || (sel.kind === 'video' ? u !== '%' : v !== 2));   // el % del original solo sirve si el original es un GIF
  setHTML($('sizes'), list.map(([v, u, s]) => `<button class="chip" data-v="${v}" data-u="${u}">${v} ${u === '%' ? '%' : u}${s ? `<small>${T(s)}</small>` : ''}</button>`).join(''));
  for (const b of $('sizes').children) b.setAttribute('aria-pressed', +b.dataset.v === cur.v && b.dataset.u === cur.u);
  if (document.activeElement !== $('amt')) $('amt').value = cur.v; $('unit').value = cur.u;
  $('sHelp').textContent = T({ vt: 'sHelpV', gt: 'sHelpG', imt: 'sHelpI' }[k]);
}
function setTarget(v, u) { opt[sel ? tgtKey(sel) : 'vt'] = { v, u }; render(); }
$('sizes').addEventListener('click', e => { const b = e.target.closest('.chip'); if (b && !busy) setTarget(+b.dataset.v, b.dataset.u); });
const custom = () => { const v = parseFloat($('amt').value); if (v > 0 && !busy) { opt[sel ? tgtKey(sel) : 'vt'] = { v, u: $('unit').value }; renderChips(); plan(); saveSettings(); } };
$('amt').addEventListener('input', custom); $('unit').addEventListener('change', custom);
const pressGroup = (id, attr, val) => $(id).querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x.dataset[attr] === val));

// ---------- qué hacer ----------
const ACC = { v: 'video/*,.mp4,.mov,.mkv,.webm,.m4v,.ts', i: 'image/*,.heic,.heif,.hif,.tif,.tiff,.svg,.ico,.jfif,.avif', a: 'audio/*,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac' };
const ACCEPT = { compress: 'via', convert: 'via', edit: 'vi', up: 'vi', bg: 'i', gif: 'v', merge: 'v', audio: 'va', frames: 'v', sticker: 'vi' };
// un sticker animado dura como máximo 10 s: un video largo empieza con los primeros 5 s elegidos, y un GIF largo con los que entran
// (al salir de stickers vuelven a estar enteros)
function stkTrim(it) {
  if (!['video', 'gif'].includes(it.kind) || !it.trim || !it.info) return;
  const D = lenOf(it), gif = it.kind === 'gif', e = gif ? 0.001 : 0.05;
  if (goal === 'sticker') { if (it.trim.a < e && it.trim.b > D - e && D > STK.secs) it.trim = it.autoTrim = { a: 0, b: gif ? gifFit(it.info, 0) : 5 }; }
  else if (it.autoTrim) { if (it.trim === it.autoTrim) it.trim = { a: 0, b: D }; it.autoTrim = null; }
}
function setGoal(g) {
  const was = goal;
  // los stickers terminados son del paquete: se apartan al cambiar de modo y vuelven al regresar
  if (was === 'sticker' && g !== 'sticker') { stkStash = items.filter(isStk); items = items.filter(x => !isStk(x)); if (!items.includes(sel)) sel = items[0] || null; }
  // cada modo recuerda lo que ya hizo con cada archivo
  for (const x of items) {
    if (!x.info || isStk(x)) continue;
    if (was && ['done', 'merged', 'error'].includes(x.st)) (x.keep = x.keep || {})[was] = { st: x.st, out: x.out, err: x.err, mergedName: x.mergedName };
    const k = g && x.keep && x.keep[g];
    Object.assign(x, { st: 'ready', out: null, err: '' }, k); if (k) delete x.keep[g];
  }
  if (g === 'sticker' && was !== 'sticker') { items = stkStash.concat(items); stkStash = []; }
  goal = g;
  items.forEach(x => { stkTrim(x); x.held = false; });
  if (g === 'gif' && opt.gt.u === '%') opt.gt = { v: 5, u: 'MB' };
  $('moreBox').open = g === 'edit';
  selView = null; show('selBody', !!sel && handMode(sel) && !hasMarks(sel) && !SMALL.matches);
  if (was && sum) sums[was] = sum;
  hideResult(); autoTools();
  render(); redraw();
  if (g === 'sticker') return stkRestore();
  // al volver a un modo donde ya se terminó, el resultado sigue ahí (si los archivos son los mismos)
  const s = sums[g]; delete sums[g];
  if (s && s.tot === items.length && s.made.every(x => items.includes(x) && x.st === 'done')) { sum = s; renderQueue(); Promise.resolve(s.one && openCompare(s.one)).then(() => sum === s && renderSum()); }
}

// Inicio: el bloque grande para soltar archivos; si ya hay uno cargado, pregunta qué hacer con él
function renderHome() {
  show('home', !goal); show('tool', !!goal);
  if (goal) return;
  const ok = items.filter(x => x.kind && x.st !== 'error'), wait = items.some(x => x.st === 'read'), bad = items.find(broken), ask = ok.length > 0 || wait;
  const list = ok.length ? GOAL_LIST.filter(g => ok.some(x => GOALS[g][x.kind])) : ask ? [] : GOAL_LIST;
  $('home').classList.toggle('ask', ask);
  show('hero', !ask); show('how', !ask); show('homeClear', ask);
  $('goalAsk').textContent = !ask ? T('askAny') : !ok.length ? T('askRead') : ok.length > 1 ? T('askN', { n: ok.length }) : T('ask_' + (ok[0].kind === 'gif' && ok[0].info && ok[0].info.fmt !== 'GIF' ? 'anim' : ok[0].kind));
  $('askName').textContent = ask && ok.length === 1 ? ok[0].file.name : '';
  const pic = ask && ok.length === 1 && ok[0].thumb; show('askPic', !!pic); if (pic && $('askPic').src !== pic) $('askPic').src = pic;
  $('homeErr').textContent = bad ? `${bad.file.name}: ${bad.err}` : ''; show('homeErr', !!bad);
  setHTML($('goals'), list.map(g => `<a class="goal" href="#${HASH[g]}" data-g="${g}"><span class="gicon">${icon(g)}</span><span><b>${esc(T('g_' + g))}</b><small>${esc(T('gs_' + g))}</small></span></a>`).join(''));
}
// Formatos a los que se puede convertir cada tipo de archivo
let canAvif = null, canFlac = false;   // canAvif: null mientras no se sabe
(async () => { try { canFlac = !!M && await M.canEncodeAudio('flac'); } catch (e) {} if (canFlac) render(); })();
setTimeout(async () => { try { canAvif = CAN_GIFDEC && typeof VideoEncoder !== 'undefined' && await (await loadAvif()).canEncode(); } catch (e) { canAvif = false; } if (!canAvif) render(); }, 700);
const avifNo = it => canAvif === false && ((['iconv', 'ganim', 'gif'].includes(jobOf(it)) && goal === 'convert' && opt.cv[it.kind] === 'avif') || (jobOf(it) === 'img' && $('imgFmt').value === 'avif'));
function convList(kind) {
  if (goal === 'audio' || kind === 'audio') return [['mp3', 'cvMp3'], ['m4a', 'cvM4a'], ['wav', 'cvWav'], ['ogg', 'cvOgg']].concat(canFlac ? [['flac', 'cvFlac']] : []);
  if (kind === 'video') return [['mp4', 'cvMp4'], ['mov', 'cvMov'], ['mkv', 'cvMkv'], ['webm', 'cvWebm'], ['gif', 'cvGif'], ['webp', 'cvAnWebp'], ['avif', 'cvAnAvif'], ['mp3', 'cvToMp3'], ['m4a', 'cvToM4a'], ['wav', 'cvToWav'], ['ogg', 'cvToOgg']];
  if (kind === 'gif') return [['mp4', 'cvGifMp4'], ['webm', 'cvGifWebm'], ['gif', 'cvGif'], ['webp', 'cvAnWebp'], ['avif', 'cvAnAvif'], ['png', 'cvFirst'], ['jpg', 'cvFirst']];
  return [['jpg', 'cvJpg'], ['png', 'cvPng'], ['webp', 'cvWebp'], ['avif', 'cvAvif'], ['gif', 'cvGifImg'], ['bmp', 'cvBmp'], ['ico', 'cvIco'], ['pdf', 'cvPdf']];
}
const curFmt = kind => goal === 'audio' ? opt.af : opt.cv[kind];
$('cvFmt').addEventListener('click', e => {
  const b = e.target.closest('.chip'); if (!b || busy || !sel || !sel.kind) return;
  if (goal === 'audio') opt.af = b.dataset.f; else opt.cv[sel.kind] = b.dataset.f;
  if (sel.kind === 'gif') autoTools();   // a video se corta; a foto se elige un cuadro
  if (ANIM_OUT.includes(b.dataset.f) && sel.kind === 'video' && opt.gt.u === '%') opt.gt = { v: 5, u: 'MB' };
  render(); refreshEstimate(); drawStage();
});
$('vmode').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b || busy) return; opt.vmode = b.dataset.m; render(); refreshEstimate(); });
$('quals').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b || busy) return; opt.qual = b.dataset.q; render(); refreshEstimate(); });
$('vfmt').addEventListener('change', () => { opt.vf[vfKey()] = $('vfmt').value; });
['res', 'vfmt', 'fps', 'mute', 'speed', 'afx'].forEach(id => $(id).addEventListener('change', () => { render(); refreshEstimate(); }));
['stkBg', 'bgModel'].forEach(id => $(id).addEventListener('change', () => { const hand = $(id).value === 'hand'; show('selBody', hand); autoTools(); if (hand && !SMALL.matches) goTo('selbox', 'nearest'); }));
['gmax', 'bgModel', 'bgFill', 'bgColor', 'upScale', 'imgFmt', 'imgMax', 'frMode', 'frEvery', 'frFmt', 'pdfOne', 'stkBg', 'stkBorder', 'stkFit', 'stkQual'].forEach(id => $(id).addEventListener('change', () => { render(); drawStage(); }));

const readyX = x => (x.st === 'ready' || x.st === 'cancel') && !!jobOf(x);
// ya hecho (o falló): con otras opciones se puede repetir sin volver a cargarlo
const redoX = x => !!x.info && !x.restored && ['done', 'merged', 'error'].includes(x.st) && !!jobOf(x);
const MOUSE = matchMedia('(hover: hover) and (pointer: fine)').matches;
const WIDE = matchMedia('(min-width:1120px)');
const toFile = () => goTo('fileSec', WIDE.matches ? 'nearest' : 'start');
const pageTitle = () => goal ? T('g_' + goal) + ' · Kuma' : T('title');

function render() {
  // si el archivo elegido no sirve para este modo, se muestra uno que sí
  if (goal && (!sel || (sel.st !== 'read' && !jobOf(sel)))) { const f = items.find(x => jobOf(x) && !isStk(x)); if (f && (goal !== 'sticker' || sel)) { sel = f; autoTools(); setTimeout(redraw); } }
  document.title = pageTitle();
  renderNav(); renderHome(); renderFavs(); paintSegs();
  if (!goal) return paintInfos();

  const stk = goal === 'sticker', edit = goal === 'edit', it = sel, kind = it && it.kind ? it.kind : 'video', job = jobOf(it);
  const wait = items.some(x => x.st === 'read'), usable = items.some(x => x.info && jobOf(x)), ok = !!it && !!it.info && !!job;
  // ----- encabezado -----
  setHTML($('gbIcon'), icon(goal)); $('gbName').textContent = T('g_' + goal);
  setHTML($('gbHelp'), `${esc(T('gs_' + goal))}.<small>${esc(T('fm_' + goal))}</small>`);
  $('file').accept = [...ACCEPT[goal]].map(k => ACC[k]).join(',');
  // ----- 1 · archivo -----
  renderQueue(); renderSlots();
  show('fileSec', !stk || !!it); show('drop', !stk && !usable && !wait); show('fileinfo', !stk && items.length > 0);
  $('dropMain').textContent = T(MOUSE ? 'dropMouse' : 'dropTouch', { x: T('x_' + goal) });
  $('t1').textContent = T(stk ? 's1stk' : items.length > 1 ? 's1n' : 's1'); $('n1').textContent = stk ? 2 : 1;
  $('readerr').textContent = stk ? (it && it.st === 'error' ? it.err : '') : items.length && !usable && !wait && !items.every(broken) ? T('noneForGoal', { g: T('g_' + goal) }) : '';
  show('readerr', !!$('readerr').textContent);
  $('tool').classList.toggle('two', ok);
  show('work', !stk || !!it);

  // ----- 2 · opciones -----
  show('step2', ok && !it.restored); show('n2', !stk); show('stkInfo', stk);
  const comp = kind === 'video' && job === 'compress', g = job === 'gif', audio = job === 'audio', acomp = job === 'acomp', frames = job === 'frames';
  const bg = job === 'bg' || job === 'gifbg', up = ['up', 'vup', 'gifup'].includes(job), imgc = job === 'img', q = opt.vmode === 'q';
  pressGroup('vmode', 'm', opt.vmode); pressGroup('quals', 'q', opt.qual);
  show('vmodeBox', comp && !edit);
  show('qbox', (comp && !edit && q) || acomp); $('qHelp').textContent = T(acomp ? 'qHelpAudio' : 'qHelp');
  show('sbox', g || imgc || (comp && !edit && !q));
  show('vidopts', comp); show('resWrap', !edit); $('vfmt').value = VF(); $('vfmt').options[0].hidden = goal === 'merge';
  if (comp) $('vfmtNote').textContent = VF() !== 'same' ? T(VF() === 'auto' ? 'vfAuto' : 'vfAvc') : !ok ? '' : boxOf(ctxOf(it)).ext === it.info.box ? T('vfSame', { f: fmtUp(it.info.box) }) : T('vfSameNo', { f: it.info.fmt || T('kindVideo') });
  const noAv = [...$('imgFmt').options].find(o => o.value === 'avif'); noAv.hidden = canAvif === false; if (canAvif === false && $('imgFmt').value === 'avif') $('imgFmt').value = 'webp'; show('gifopts', g); show('imgcopts', imgc);
  show('optRow', comp || g || imgc || acomp);
  show('bgopts', bg); show('bgColor', $('bgFill').value === 'custom');
  show('upopts', up); show('frameopts', frames); show('frEveryWrap', $('frMode').value === 'many'); show('stkopts', job === 'stk');
  // con calidad automática la resolución no se toca: "automática" y "la original" serían lo mismo
  $('resAuto').textContent = T(q ? 'resOrig' : 'resAuto'); $('resOrig').hidden = q; if (q && $('res').value === 'orig') $('res').value = 'auto';
  $('resNote').textContent = T(q ? 'resNoteQ' : 'resNoteS');
  const cv = ok && (goal === 'convert' || goal === 'audio');
  show('cvBox', cv);
  if (cv) {
    const same = kind === 'img' || kind === 'gif' ? new Set(items.filter(x => x.kind === kind && x.info).map(x => String(x.info.fmt).toLowerCase())) : new Set();
    const list = convList(kind).filter(([f]) => !(same.size === 1 && same.has(f))), cur = curFmt(kind);   // convertirla a lo que ya es no haría nada
    if (!list.some(([f]) => f === cur)) { if (goal === 'audio') opt.af = list[0][0]; else opt.cv[kind] = list[0][0]; }
    $('cvLbl').textContent = goal === 'audio' ? T('cvAudioLbl') : T('cvLbl', { f: it.info.fmt || T('kind_' + kind) });
    setHTML($('cvFmt'), list.map(([f]) => `<button class="chip" data-f="${f}">${fmtUp(f)}</button>`).join(''));
    pressGroup('cvFmt', 'f', curFmt(kind));
    const hk = (list.find(([f]) => f === curFmt(kind)) || [])[1];
    $('cvNote').textContent = hk ? T(hk) : '';
  }
  show('pdfOneBox', goal === 'convert' && opt.cv.img === 'pdf' && items.filter(x => x.kind === 'img' && !broken(x)).length > 1);
  // más opciones: solo las que valen para este trabajo; en "Recortar y editar" van a la vista
  show('speedWrap', SPEED_JOBS.includes(job));
  show('afxWrap', (comp && !$('mute').checked) || audio || acomp);
  show('fpsWrap', comp && !edit); show('muteWrap', comp);
  show('stkFitWrap', job === 'stk'); show('stkQualWrap', job === 'stk');
  show('aiModeBox', bg || up || (job === 'stk' && $('stkBg').value !== 'no'));
  show('moreBox', [...$('moreBox').children].some(x => x.tagName !== 'SUMMARY' && !x.classList.contains('hidden')));
  $('moreBox').classList.toggle('flat', edit);
  aiNote(ok ? job : '');
  renderChips(); renderTrim(); renderCrop(); renderSel(); renderStage();

  // ----- el botón -----
  plan();
  const todo = items.filter(readyX).length, redo = items.filter(redoX).length, nv = items.filter(x => x.kind === 'video' && !broken(x)).length;
  let label = T('go_' + (goal === 'audio' && kind === 'audio' ? 'convert' : goal)), off = wait, note = '';
  if (goal === 'merge') { if (nv < 2) { off = true; note = T('mergeNeed'); } else label = T('mergeGo', { n: nv }); }
  else if (pdfOn() && items.filter(readyX).every(x => x.kind === 'img')) label = T('pdfGo');
  else if (todo > 1) label = T('goN', { a: label, n: todo });
  if (!todo && redo) label = T('goAgain', { a: label });
  if (stk) { off = !ok || !(readyX(it) || redoX(it)); label = T(it && it.st === 'done' ? 'stkRedo' : 'stkSave'); if (it && it.restored) note = T('stkSavedOne'); }
  if (ok && !it.restored && handMode(it) && !hasMarks(it)) { off = true; note = T('selNeedMarks'); }
  if (ok && avifNo(it)) off = true;
  $('go').textContent = label; $('go').disabled = busy || off || !(todo || redo);
  $('go').classList.toggle('again', !stk && !todo && !!redo);
  show('go', !(it && it.restored));
  show('stkDiscard', stk && !!it && !busy); $('stkDiscard').textContent = T(it && it.st === 'done' ? 'stkRemove' : 'stkDiscard');
  $('readyNote').textContent = note;
  show('plan', ok && !it.restored);
  show('goSec', busy || (ok && items.some(x => readyX(x) || redoX(x))) || (stk && !!it)); show('ready', !busy); show('working', busy);

  // ----- 3 · resultado -----
  renderPack(); paintRes(); paintInfos();
  saveSettings();
}

// ---------- cortar un trozo ----------
// un trozo nunca queda más corto que medio segundo (dos cuadros en un GIF), ni más largo que 10 s si es para un sticker
const cutting = () => shown('trimbox') && shown('trimBody') && !oneOf(sel);
const cropping = () => shown('cropbox') && cropOpen();
const rangeOf = it => it.trim && trimOn(it) && !oneOf(it) ? it.trim : { a: 0, b: lenOf(it) };
function renderTrim() {
  const it = sel, one = oneOf(it), on = !!it && !!it.trim && !!it.info && !it.restored && trimOn(it) && !mergeOn() && (one || it.kind !== 'gif' || it.info.n > 2);
  show('trimbox', on);
  if (!on) return;
  const X = ctxOf(it);
  if (one) show('trimBody', true);
  const open = shown('trimBody');
  $('trimBody').classList.toggle('single', one); $('taL').textContent = T(one ? 'moment' : 'start');
  $('trimTitle').textContent = T(one ? 'trimTitleFrames' : 'trimTitle');
  setHTML($('trimHelp'), T(one ? 'momentHelp' : 'trimHelp'));
  show('trimToggle', !one); $('trimToggle').textContent = T(open ? 'cropDone' : X.trimmed ? 'cropEdit' : 'trimOpen'); $('trimToggle').setAttribute('aria-expanded', open); $('trimToggle').disabled = busy;
  for (const id of ['ta', 'tb', 'cutA', 'cutB', 'trimAll']) $(id).disabled = busy;
  show('trimAll', X.trimmed && !(jobOf(it) === 'stk' && lenOf(it) > STK.secs));
  paintTrim();
}
// lo que cambia mientras se arrastra: va aparte para no volver a dibujar toda la página en cada movimiento
function paintTrim() {
  const it = sel, X = ctxOf(it), r = rangeOf(it), f = document.activeElement;
  if (f !== $('ta')) $('ta').value = tPrec(oneOf(it) ? headOf(it) : r.a, 2);
  if (f !== $('tb')) $('tb').value = tPrec(r.b, 2);
  $('trimLen').textContent = X.trimmed ? secsT(X.dur) : '';
  if (plOn(it)) paintTL();
}
let trimTimer = null;
const trimLater = () => { clearTimeout(trimTimer); trimTimer = setTimeout(() => { drawStage(); refreshEstimate(); }, 250); };
function setTrim(a, b, which, live) {
  const it = sel; if (!it || !it.trim || busy) return;
  const D = lenOf(it), min = Math.min(0.5, D), max = jobOf(it) === 'stk' ? STK.secs : Infinity;
  if (it.kind === 'gif') {   // de cuadro a cuadro: los extremos se pegan al borde más cercano
    const { n, at } = it.info; let i = gifEdge(it.info, a), j = gifEdge(it.info, b);
    if (j - i < 2) { if (which === 'a') { i = Math.max(0, j - 2); j = Math.max(j, i + 2); } else { j = Math.min(n, i + 2); i = Math.min(i, j - 2); } }
    while (at[j] - at[i] > max * 1000 + 1 && j - i > 2) if (which === 'b') i++; else j--;
    a = at[i] / 1000; b = at[j] / 1000;
  } else {
    a = Math.max(0, Math.min(a, D)); b = Math.max(0, Math.min(b, D));
    if (b - a < min) { if (which === 'a') { a = Math.max(0, b - min); b = Math.max(b, a + min); } else { b = Math.min(D, a + min); a = Math.min(a, b - min); } }
    if (b - a > max) { if (which === 'b') a = b - max; else b = a + max; }
  }
  it.trim = { a, b }; it.est = null;
  if (live) { paintTrim(); plan(); } else { render(); trimLater(); }
}
// poner un extremo en un punto exacto: si queda del otro lado, el trozo entero se corre hasta ahí
const putA = x => { const { a, b } = sel.trim; setTrim(x, x < b - (sel.kind === 'gif' ? 0.001 : 0.4) ? b : x + b - a, 'a'); };
const putB = x => { const { a, b } = sel.trim; setTrim(x > a + (sel.kind === 'gif' ? 0.001 : 0.4) ? a : x - (b - a), x, 'b'); };
// Los dos extremos se ven al moverlos: en el inicio, el primer cuadro del trozo; en el fin, el último
const seeA = () => plSeek(sel.trim.a), seeB = () => plSeek(sel.trim.b, lastOf(sel, sel.trim.b));
$('ta').addEventListener('change', e => {
  const v = parseTime(e.target.value); if (isNaN(v)) return renderTrim();
  if (oneOf(sel)) { plPause(true); plSeek(v); return render(); }
  putA(v); seeA();
});
$('tb').addEventListener('change', e => { const v = parseTime(e.target.value); if (isNaN(v)) return renderTrim(); putB(v); seeB(); });
$('trimAll').addEventListener('click', () => { if (sel) setTrim(0, lenOf(sel), 'both'); });
// «Empieza aquí» y «Termina aquí»: el cuadro que se está viendo es el primero, o el último, del trozo
$('cutA').addEventListener('click', () => { PL.free = false; putA(hereOf(sel)); });
$('cutB').addEventListener('click', () => { const it = sel, x = hereOf(it); PL.free = false; putB(it.kind === 'gif' ? it.info.at[gifAt(it, x) + 1] / 1000 : x + frameLen(it)); });
// una herramienta abierta a la vez: así se sabe qué se está moviendo
function openTool(id) {
  if (shown('selbox') && selOpen()) selClose();
  for (const x of ['trimBody', 'cropBody']) show(x, x === id);
  if (id === 'cropBody' && sel && sel.kind === 'video' && sel.pos === undefined) sel.pos = posOf(sel);   // el cuadro que se ve es el de guía
  render(); drawStage();
}
$('trimToggle').addEventListener('click', () => { openTool(shown('trimBody') ? '' : 'trimBody'); if (shown('trimBody') && shown('stage')) seeStage(); });

// ---------- reproductor y línea de tiempo ----------
// El video se reproduce, se pausa y se mueve cuadro a cuadro ahí mismo: para recortar una zona viendo el cuadro que uno quiera
// y para cortar un trozo viendo cómo se mueve. El <video> del navegador muestra el mismo cuadro que después se corta y va fluido
// en el celular; los GIF y lo que no sabe abrir (.ts) se dibujan cuadro a cuadro en el lienzo (PL.soft). Un GIF anda solo y se repite.
// it.pos = segundo en el que está parado; sin definir, nadie lo tocó todavía y se ve una imagen de muestra (o el GIF andando).
const vid = $('vid');
const PL = { it: null, on: false, soft: false, url: '', want: null, ft: null, from: null, step: null, free: false, mute: false, owe: false, lag: false, run: 0, drawing: false, ask: 0, back: false, clock: null, input: null, sink: null };
const EDIT_GOALS = ['edit', 'gif', 'frames', 'sticker', 'up'];   // aquí lo primero es elegir el trozo
const lenOf = it => it.kind === 'gif' ? it.info.total / 1000 : it.info.dur;
const frameLen = it => it.kind === 'gif' ? it.info.total / 1000 / it.info.n : it.kind === 'audio' ? 0 : 1 / (it.info.fps || 30);
const lastOf = (it, s) => s - (it.kind === 'gif' ? 0.002 : frameLen(it) / 2);   // un punto del último cuadro antes de s
const oneOf = it => !!it && (jobOf(it) === 'frames' ? $('frMode').value === 'one' : it.kind === 'gif' && jobOf(it) === 'iconv');   // una foto: se elige un momento, no un trozo
// lo que se ve en la vista previa, y dónde va la aguja
const posOf = it => it.pos ?? (it.kind !== 'video' ? (it.trim ? it.trim.a : 0) : it.trim.a ? it.trim.a + frameLen(it) / 2 : Math.min(it.info.dur * 0.1, Math.max(0, it.info.dur - 0.05)));
const headOf = it => it.pos ?? (oneOf(it) ? posOf(it) : rangeOf(it).a);
const loops = it => it.kind === 'gif' || ['gif', 'stk'].includes(jobOf(it));   // lo que sale se repite, así que aquí también
const plCan = it => !!it && !!it.info && !it.restored && !!jobOf(it) && !!it.trim && !mergeOn() && !(shown('selbox') && selOpen());
function plOn(it) {
  if (!plCan(it)) return false;
  if (it.kind === 'audio') return trimOn(it);
  return cutting() || cropping() || (!isStk(it) && (EDIT_GOALS.includes(goal) || (it.kind === 'gif' ? it.held || oneOf(it) || ctxOf(it).trimmed : it.pos !== undefined)));
}
// dónde empieza el cuadro que se está viendo (null si todavía no llega el último que se pidió)
function seenAt(it) {
  if (PL.it !== it || PL.ft === null) return null;
  if (it.kind === 'gif') return PL.ft;
  const d = (headOf(it) - PL.ft) / frameLen(it); return PL.want === null && !vid.seeking && d > -0.2 && d < 1.2 ? PL.ft : null;
}
const hereOf = it => seenAt(it) ?? (PL.step === headOf(it) ? PL.step - frameLen(it) / 2 : headOf(it));

const PLI = {
  play: '<svg viewBox="0 0 24 24" class="f" aria-hidden="true"><path d="M8 5.4v13.2a.9.9 0 0 0 1.4.7l10-6.6a.9.9 0 0 0 0-1.5l-10-6.6A.9.9 0 0 0 8 5.4z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" class="f" aria-hidden="true"><path d="M7.4 5h2.4v14H7.4zM14.2 5h2.4v14h-2.4z"/></svg>',
  prev: svg('m14.5 5-7 7 7 7'), next: svg('m9.5 5 7 7-7 7'),
  near: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.4 15.4 5.1 5.1M7.8 10.5h5.4M10.5 7.8v5.4"/></svg>',
  far: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.4 15.4 5.1 5.1M7.8 10.5h5.4"/></svg>',
  snd: svg('M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4.2 4.2 0 0 1 0 6M18.3 6.2a8.2 8.2 0 0 1 0 11.6'),
  mute: svg('M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5')
};
setHTML($('plPrev'), PLI.prev); setHTML($('plNext'), PLI.next); setHTML($('bigPlay'), PLI.play);
const plName = (id, k) => { $(id).setAttribute('aria-label', T(k)); $(id).title = T(k); };
function renderPlayer() {
  const it = sel, on = plOn(it);
  if (PL.it && (PL.it !== it || !on || busy)) plClose();   // otro archivo, o empezó a procesar: se suelta el decodificador
  if (GC.it && (GC.it !== it || busy)) gifDrop();
  show('player', on);
  show('bigPlay', shown('stage') && it.kind === 'video' && it.pos === undefined && plCan(it) && !cropping() && !oneOf(it) && !isStk(it) && !busy);
  plName('bigPlay', 'play');
  if (!on) return;
  const aud = it.kind === 'audio', D = lenOf(it), noSnd = jobOf(it) === 'compress' && $('mute').checked;
  if (PL.it && !PL.soft) { vid.playbackRate = spdOf(it); vid.muted = PL.mute || noSnd; }
  $('player').classList.toggle('cutting', cutting()); $('player').classList.toggle('off', busy);
  setHTML($('plPlay'), PLI[PL.on ? 'pause' : 'play']); plName('plPlay', PL.on ? 'pause' : 'play');
  show('plPrev', !aud); show('plNext', !aud); plName('plPrev', 'plPrev'); plName('plNext', 'plNext');
  tlView(it);
  show('plNear', D > 20); setHTML($('plNear'), PLI[TL.near ? 'far' : 'near']); plName('plNear', TL.near ? 'plFar' : 'plNear');
  show('plSnd', it.kind !== 'gif' && it.info.audio && !PL.soft); setHTML($('plSnd'), PLI[PL.mute || noSnd ? 'mute' : 'snd']); plName('plSnd', PL.mute ? 'plUnmute' : 'plMute'); $('plSnd').disabled = noSnd;
  $('plTot').textContent = T('ofTot', { t: it.kind === 'gif' && D < 60 ? tPrec(D, 2) : t(D) });
  show('tlMap', TL.near); show('tlSel', cutting()); show('tlA', cutting()); show('tlB', cutting());
  paintTL(); drawStrip();
}
// deja a la vista el video con sus botones y la tira: que no los tapen la barra de arriba ni la de «Guardar»
const seeStage = () => requestAnimationFrame(() => {
  const a = $('stage').getBoundingClientRect().top, b = $(shown('player') ? 'player' : 'stage').getBoundingClientRect().bottom, g = $('goSec'), gs = getComputedStyle(g);
  const up = a - 26 - ($('topbar').offsetHeight || 0), down = b + 14 - innerHeight + (gs.position === 'sticky' ? g.offsetHeight + (parseFloat(gs.bottom) || 0) : 0);
  const d = up < 0 ? up : down > 0 ? Math.min(up, down) : 0; if (Math.abs(d) > 3) scrollBy({ top: d, behavior: SMOOTH });
});
function plOpen(it) {
  if (PL.it === it) return;
  plClose(); PL.it = it;
  if (it.kind === 'gif') { PL.soft = true; gifFill(it); return; }
  if (/\.m?2?ts$/i.test(it.file.name) && !vid.canPlayType('video/mp2t')) { PL.soft = true; return; }
  PL.url = URL.createObjectURL(it.file); vid.src = PL.url;
}
function plClose() {
  const it = PL.it, on = PL.on; if (!it) return;
  plPause(true); if (on && it.kind === 'gif') it.pos = undefined;   // un GIF que andaba no quedó parado en ningún cuadro
  // queda dibujado el último cuadro que se vio (si estaba buscando otro, se dibuja aparte)
  if (it === sel && it.kind === 'video') {
    if (PL.want === null && !vid.seeking && vid.readyState > 1 && $('cropStage').classList.contains('live') && Math.abs(vid.currentTime - it.pos) < frameLen(it)) { softPaint(it, vid); stageSig = stageKey(it); }
    else { stageSig = ''; setTimeout(drawStage); }
  }
  $('cropStage').classList.remove('live');
  const { url, input } = PL;
  Object.assign(PL, { it: null, soft: false, url: '', want: null, ft: null, input: null, sink: null, run: PL.run + 1 });
  if (url) { vid.removeAttribute('src'); vid.load(); URL.revokeObjectURL(url); }
  if (input) try { input.dispose(); } catch (e) {}
}
// el navegador no lo abre: sigue con el respaldo, en el mismo punto
function plSoft() {
  const it = PL.it, on = PL.on, url = PL.url; if (!it || PL.soft) return;
  Object.assign(PL, { on: false, soft: true, url: '', want: null, run: PL.run + 1 });
  vid.removeAttribute('src'); vid.load(); URL.revokeObjectURL(url);
  if (it.kind === 'audio') toast(T('plFail')); else if (on) plPlay(); else plSeek(headOf(it));
  renderPlayer();
}
function plSeek(s, shownAt = s) {
  const it = sel; if (!plCan(it) || busy) return;
  const D = lenOf(it), first = it.pos === undefined;
  it.pos = Math.max(0, Math.min(D, s)); PL.ask++;
  plOpen(it);
  if (PL.on && it.kind === 'gif') { softRun(it, it.pos); return plPaint(); }   // andando, sigue desde ahí
  PL.want = Math.max(0, Math.min(lastOf(it, D), shownAt)); plFlush();
  if (first) renderStage(); else plPaint();
}
// va al último punto pedido; si todavía está buscando el anterior, espera y salta directo al más nuevo
async function plFlush(force) {
  const it = PL.it; if (!it || PL.want === null) return;
  if (PL.soft) {
    if (it.kind === 'audio') { PL.want = null; return; }
    if (it.kind === 'gif' && gifQuick(it)) return;
    if (PL.drawing) return; PL.drawing = true;
    try { while (PL.it === it && PL.want !== null) { const s = PL.want; PL.want = null; await softShow(it, s); } } catch (e) { console.warn(e); } finally { PL.drawing = false; }
    return;
  }
  if (vid.readyState < 1 || vid.seeking) return;
  const s = PL.want; PL.want = null;
  if (Math.abs(vid.currentTime - s) > 0.002) vid.currentTime = s;
  else if (force) vid.currentTime = s + frameLen(it) / 8;   // al mismo punto exacto no iría a ningún lado
  else plLive();
}
const plLive = () => { if (PL.it && !PL.soft && PL.it.kind === 'video') $('cropStage').classList.add('live'); };
vid.addEventListener('loadedmetadata', () => { if (PL.it && PL.it.kind === 'video' && !vid.videoWidth) plSoft(); else plFlush(); });
vid.addEventListener('seeked', () => { if (PL.it) { plLive(); plFlush(); } });
vid.addEventListener('error', () => { if (PL.url) plSoft(); });
// avisa qué cuadro exacto está en pantalla
if (vid.requestVideoFrameCallback) { const cb = (n, m) => { if (PL.it && !PL.soft) PL.ft = m.mediaTime; vid.requestVideoFrameCallback(cb); }; vid.requestVideoFrameCallback(cb); }

function plPlay() {
  const it = sel; if (!plCan(it) || busy) return;
  const D = lenOf(it), r = rangeOf(it), fl = it.kind === 'gif' ? 0.002 : frameLen(it) || 0.02;
  let s = it.pos ?? (oneOf(it) ? posOf(it) : r.a);
  if (Math.abs(s - r.b) < fl * 1.5 || s > D - fl * 1.5) s = r.a;   // estaba al final: empieza otra vez
  $('cmpVideo').pause(); plOpen(it);
  if (PL.soft && it.kind === 'audio') return toast(T('plFail'));
  it.pos = s; PL.free = s > r.b; PL.on = true;   // desde el trozo llega hasta su fin; desde más allá sigue de largo
  if (phone && it.kind === 'video' && !it.est) refreshEstimate();
  if (PL.soft) softRun(it, s);
  else { PL.want = s; plFlush(); vid.play().then(plLive).catch(e => { if (e.name === 'NotAllowedError') plPause(); }); }
  renderStage(); requestAnimationFrame(plTick);
}
// moving = enseguida va a ir a otro punto
function plPause(moving) {
  if (!PL.on) return;
  const it = PL.it, fl = frameLen(it), run = ++PL.run, ask = PL.ask; PL.on = false;
  if (!PL.soft) { vid.pause(); if (PL.want === null && !vid.seeking && vid.readyState > 1) it.pos = vid.currentTime; }
  // queda parado justo en el cuadro que se estaba viendo: el reloj del video puede ir un cuadro corrido
  if (it.kind !== 'audio' && PL.ft !== null && (PL.soft ? !PL.lag : Math.abs(PL.ft - it.pos) < fl * 3)) it.pos = PL.step = PL.ft + (it.kind === 'gif' ? 0.001 : fl / 2);
  if (moving !== true && it.kind !== 'audio' && PL.want === null) {
    if (PL.soft) { if (PL.lag) { PL.want = it.pos; plFlush(); } }
    else {   // en un equipo lento, el aviso de qué cuadro quedó a la vista llega un instante después: se lo espera, y el video se clava ahí
      let left = 2;
      const hold = () => {
        if (PL.run !== run || PL.ask !== ask || PL.it !== it || PL.on || PL.want !== null || vid.seeking) return;
        if (left--) return requestAnimationFrame(hold);
        if (PL.ft !== null && Math.abs(PL.ft - vid.currentTime) < Math.max(0.5, fl * 3)) it.pos = PL.step = PL.ft + fl / 2;
        PL.want = it.pos; plFlush(true); plPaint();
      };
      requestAnimationFrame(hold);
    }
  }
  if (PL.it === sel && shown('player')) { setHTML($('plPlay'), PLI.play); plName('plPlay', 'play'); plPaint(); }
  if (PL.owe) { PL.owe = false; trimLater(); }
}
const plToggle = () => PL.on ? plPause() : plPlay();
function plTick() {
  const it = PL.it; if (!PL.on || !it) return;
  const r = rangeOf(it), hi = PL.free ? lenOf(it) : r.b;
  if (PL.soft) it.pos = Math.min(hi, PL.clock ? PL.clock() : it.pos);
  else if (PL.want === null && !vid.seeking && vid.readyState > 1) it.pos = vid.currentTime;
  if (it.pos >= hi - 0.004 || (!PL.soft && vid.ended)) {
    if (!loops(it) || PL.free) { plPause(true); return plSeek(hi, lastOf(it, hi)); }
    it.pos = r.a;
    if (PL.soft) softRun(it, r.a); else { PL.want = r.a; plFlush(); if (vid.paused) vid.play().catch(() => {}); }
  }
  if (TL.near && !TL.drag && (it.pos > TL.v1 || it.pos < TL.v0)) tlGo(it.pos + (TL.v1 - TL.v0) * 0.45);
  plPaint(); requestAnimationFrame(plTick);
}
// un cuadro atrás o adelante, medido desde el que se ve
function plStep(d) {
  const it = sel; if (!plCan(it) || busy) return;
  plPause();
  const fl = frameLen(it), p = headOf(it);
  if (it.kind === 'gif') plSeek(it.info.at[Math.max(0, Math.min(it.info.n - 1, gifAt(it, hereOf(it)) + d))] / 1000 + 0.001);
  else {
    // si con el paso anterior no cambió (cuadros de duración desigual) o todavía no llega, se cuenta desde el último pedido
    const f = seenAt(it), go = f !== null && !(d > 0 && f === PL.from) ? f : PL.step === p ? p - fl / 2 : Math.floor(p / fl + 0.01) * fl;
    plSeek(go + (d + 0.5) * fl); PL.from = f; PL.step = it.pos;
  }
  tlReveal();
}

// ----- respaldo: cuadro a cuadro en el lienzo -----
async function* softFrames(it, s) {
  if (it.kind === 'gif') {
    // solo hasta el final del trozo: así no se asoma el cuadro que sigue
    for (let i = gifAt(it, s); i < (PL.free ? it.info.n : gifEdge(it.info, rangeOf(it).b)); i++) { const f = await gifFrame(it, i, 30); try { yield { canvas: f.img, timestamp: it.info.at[i] / 1000, duration: it.info.dur[i] / 1000 }; } finally { f.close(); } }
  } else yield* (await softSink(it)).canvases(s);
}
async function softSink(it) {
  if (PL.sink) return PL.sink;
  const input = mkInput(it.file), v = await input.getPrimaryVideoTrack();
  if (PL.it !== it) { input.dispose(); throw new Error('otro archivo'); }
  PL.input = input;
  return PL.sink = new M.CanvasSink(v, { width: Math.max(2, Math.round(it.info.w * stageK(it))), poolSize: 3 });
}
function softPaint(it, img) {
  const c = $('cropCv'), k = stageK(it), W = Math.max(1, Math.round(it.info.w * k)), H = Math.max(1, Math.round(it.info.h * k));
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.clearRect(0, 0, W, H); x.drawImage(img, 0, 0, W, H);
}
async function softShow(it, s) {
  if (it.kind === 'gif') {
    const q = PL.ask, i = gifAt(it, s), f = await gifFrame(it, i);
    if (PL.it === it && !PL.on && PL.ask === q) { softPaint(it, f.img); PL.ft = it.info.at[i] / 1000; }   // si mientras tanto pidió otro, este ya no va
    return f.close();
  }
  const f = await (await softSink(it)).getCanvas(s);
  if (f && PL.it === it && !PL.on) { softPaint(it, f.canvas); PL.ft = f.timestamp; }
}
async function softRun(it, s) {
  const run = ++PL.run, sp = spdOf(it); let at = 0, len = 0, t0 = 0;   // cuadro que se ve, cuánto dura y cuándo le tocaba salir
  // la aguja va con el cuadro que se ve: si al equipo le cuesta, el video va más lento en vez de adelantarse
  PL.clock = () => t0 ? at + Math.min(len, (performance.now() - t0) / 1000 * sp) : s; PL.lag = true;
  try {
    for await (const f of softFrames(it, s)) {
      if (run !== PL.run) break;
      const due = t0 ? t0 + (f.timestamp - at) / sp * 1000 : performance.now(), wait = due - performance.now();
      if (wait > 3) await new Promise(r => setTimeout(r, wait));
      if (run !== PL.run) break;
      softPaint(it, f.canvas); PL.ft = at = f.timestamp; len = f.duration || 0; t0 = Math.max(due, performance.now() - 100); PL.lag = false;
    }
    len = 1e9;   // ya no hay más cuadros: sigue hasta el final marcado
  } catch (e) { if (run === PL.run) { console.warn(e); plPause(); } }
}

// ----- los cuadros de un GIF -----
// info.at[i] = milisegundo en que empieza el cuadro i; at[n] = lo que dura todo
const gifAt = (it, s) => { const { at, n } = it.info; let i = 0; while (i < n - 1 && at[i + 1] <= s * 1000 + 0.5) i++; return i; };   // el cuadro que se ve en el segundo s
const gifEdge = (I, s) => { let i = 0; while (i < I.n && I.at[i] + I.at[i + 1] <= s * 2000 + 0.01) i++; return i; };   // el borde entre cuadros más cercano
const gifFit = (I, i) => { let j = i + 1; while (j < I.n && I.at[j + 1] - I.at[i] <= STK.secs * 1000 + 1) j++; return I.at[Math.min(I.n, Math.max(j, i + 2))] / 1000; };   // hasta dónde entra en un sticker
// El trozo elegido, con la misma forma que el GIF entero: cada modo lo usa sin tener que saber que está cortado. off = su primer cuadro en el original
function gifCut(I, tr) {
  const o = gifEdge(I, tr.a), e = gifEdge(I, tr.b); if (!o && e === I.n) return I;
  const at = I.at.slice(o, e + 1).map(x => x - I.at[o]);
  return { ...I, off: o, n: e - o, dur: I.dur.slice(o, e), at, total: at[e - o], dec: { decode: q => I.dec.decode({ ...q, frameIndex: q.frameIndex + o }) } };
}
// Para volver atrás, un GIF hay que descifrarlo otra vez desde el principio. Con copias de sus cuadros, arrastrar, repetir el trozo y
// llenar la tira es inmediato. La memoria tiene un tope: si es muy largo se copia uno de cada varios (step), y encima se dibuja el exacto.
const GC = { it: null, pics: [], step: 1, on: false };
function gifDrop() { GC.pics.forEach(p => p.close()); Object.assign(GC, { it: null, pics: [], on: false }); }
async function gifFill(it) {
  if (GC.it === it || busy) return;
  gifDrop(); GC.it = it;
  const { w, h, n, type } = it.info, pics = GC.pics, live = () => GC.pics === pics, step = GC.step = Math.ceil(n * w * h * 4 / ((!phone ? 224 : MEM >= 6 ? 96 : 56) * MiB));
  if (it.file.size > (phone ? 32 : 160) * MiB) return;
  let d; GC.on = true;
  try {
    d = new ImageDecoder({ data: await it.file.arrayBuffer(), type });   // aparte del que usa el reproductor, para que no se estorben
    const copy = async i => { const { image } = await d.decode({ frameIndex: i }); try { return await createImageBitmap(image); } finally { image.close(); } };
    for (let i = 0; i < n && live();) {   // de a varios: esperarlos uno por uno tarda mucho más
      const some = await Promise.all(Array.from({ length: Math.min(8, Math.ceil((n - i) / step)) }, (_, j) => copy(i + j * step)));
      if (live()) pics.push(...some); else some.forEach(p => p.close());
      i += some.length * step;
    }
  } catch (e) { console.warn(e); } finally { if (d) d.close(); if (live()) GC.on = false; }
}
const gifCopy = (it, i) => (GC.it === it && GC.pics[Math.floor(i / GC.step)]) || null;   // la del cuadro i, o la anterior más cercana
// Un cuadro para dibujar: la copia si es justo ese; si no, se descifra. hurry = milisegundos que se lo espera antes de conformarse
// con la copia más cercana (0 = basta con ella)
async function gifFrame(it, i, hurry = Infinity) {
  const p = gifCopy(it, i), copy = { img: p, close: () => {} };
  if (p && (!hurry || i % GC.step === 0)) return copy;
  const d = it.info.dec.decode({ frameIndex: i }).then(r => r.image), img = p && hurry < Infinity ? await Promise.race([d, new Promise(r => setTimeout(r, hurry))]) : await d;
  if (img) return { img, close: () => img.close() };
  d.then(x => x.close(), () => {}); return copy;
}
// al mover algo, la copia se ve al instante. Devuelve true si ya no hace falta nada más
function gifQuick(it) {
  if (PL.on || PL.want === null) return false;
  const i = gifAt(it, PL.want), p = gifCopy(it, i), done = !!p && i % GC.step === 0;
  PL.ft = it.info.at[i] / 1000; if (p) softPaint(it, p);
  if (done) PL.want = null;
  return done;
}

// ----- línea de tiempo -----
// v0 y v1 = lo que abarca: el archivo entero, o unos segundos si se está viendo de cerca
const TL = { it: null, v0: 0, v1: 1, near: false, drag: null, key: '', gen: 0, pic: null };
function tlView(it) {
  if (TL.it !== it) Object.assign(TL, { it, near: false, key: '', pic: null, drag: null });
  if (!TL.near) { TL.v0 = 0; TL.v1 = lenOf(it); }
}
function tlGo(c) { const D = lenOf(sel), w = TL.v1 - TL.v0; TL.v0 = Math.max(0, Math.min(D - w, c - w / 2)); TL.v1 = TL.v0 + w; paintTL(); drawStrip(); }
const tlReveal = () => { const p = headOf(sel); if (TL.near && (p < TL.v0 || p > TL.v1)) tlGo(p); };
$('plNear').addEventListener('click', () => {
  const it = sel, D = lenOf(it), r = rangeOf(it), p = headOf(it), cut = r.b - r.a; TL.near = !TL.near;
  if (TL.near) {   // el trozo entero si es corto; si no, una ventana alrededor de la aguja
    const w = Math.max(10, Math.min(40, D / 8), cut * 1.3 < Math.min(52, D / 2) ? cut * 1.3 : 0), fits = cut < w && p >= r.a - 0.1 && p <= r.b + 0.1;
    TL.v0 = 0; TL.v1 = w; tlGo(fits ? (r.a + r.b) / 2 : p);
  }
  renderPlayer();
});
function paintTL() {
  const it = sel; tlView(it);
  const { v0, v1 } = TL, r = rangeOf(it), D = lenOf(it), c = $('tl'), pc = s => Math.max(0, Math.min(100, (s - v0) / (v1 - v0) * 100)) + '%';
  c.style.setProperty('--a', pc(r.a)); c.style.setProperty('--b', pc(r.b));
  c.classList.toggle('outa', r.a < v0 - 1e-6 || r.a > v1); c.classList.toggle('outb', r.b > v1 + 1e-6 || r.b < v0);
  for (const [id, s] of [['tlA', r.a], ['tlB', r.b]]) ariaT(id, s, D);
  if (TL.near) { const i = $('tlMap').firstElementChild.style; i.left = v0 / D * 100 + '%'; i.width = (v1 - v0) / D * 100 + '%'; }
  plPaint();
}
const ariaT = (id, s, D) => { const e = $(id); e.setAttribute('aria-valuemin', 0); e.setAttribute('aria-valuemax', D.toFixed(2)); e.setAttribute('aria-valuenow', s.toFixed(2)); e.setAttribute('aria-valuetext', tPrec(s, 2)); };
function plPaint() {
  const it = sel; if (!it || !it.info || TL.it !== it || !shown('player')) return;
  const p = headOf(it), x = (p - TL.v0) / (TL.v1 - TL.v0) * 100;
  $('tl').style.setProperty('--p', Math.max(0, Math.min(100, x)) + '%'); show('tlPos', x > -0.3 && x < 100.3);
  $('plNow').textContent = tPrec(p, 2); $('plNow').classList.toggle('long', $('plNow').textContent.length > 8); ariaT('tlPos', p, lenOf(it));
  if (oneOf(it)) { if (document.activeElement !== $('ta')) $('ta').value = tPrec(p, 2); plan(); }
}
// arrastrar: los extremos o la aguja. Tocar la tira lleva la aguja ahí
$('tl').addEventListener('pointerdown', e => {
  const it = sel; if (!plOn(it) || busy || e.button || TL.drag) return;
  const b = $('tl').getBoundingClientRect(), at = TL.v0 + (e.clientX - b.left) / b.width * (TL.v1 - TL.v0), X = s => b.left + (s - TL.v0) / (TL.v1 - TL.v0) * b.width;
  let h = e.target.closest('[role=slider]');
  // la aguja puede estar pegada a un extremo: se agarra lo que esté más cerca (el extremo se dibuja hacia afuera del trozo)
  if (h && h !== $('tlPos') && shown('tlPos') && Math.abs(e.clientX - X(headOf(it))) < Math.abs(e.clientX - (h === $('tlA') ? X(it.trim.a) - 10 : X(it.trim.b) + 10))) h = $('tlPos');
  const mode = h === $('tlA') ? 'a' : h === $('tlB') ? 'b' : 'p';
  // con el dedo sobre la tira puede que solo quiera deslizar la página: se espera a que toque o arrastre de lado
  TL.drag = { mode, h, x: e.clientX, x0: e.clientX, off: h ? (mode === 'p' ? headOf(it) : it.trim[mode]) - at : 0, wait: e.pointerType === 'touch' && !h };
  $('tl').setPointerCapture(e.pointerId); $('tl').classList.remove('kb'); e.preventDefault();
  if (!TL.drag.wait) tlStart();
});
function tlStart() {
  const d = TL.drag; d.wait = false; d.resume = PL.on && (d.mode === 'p' || sel.kind === 'gif');
  $('tl').classList.add('drag'); plPause(true); (d.h || $('tlPos')).focus({ preventScroll: true });
  tlMove(); if (TL.near) requestAnimationFrame(tlPan);
}
$('tl').addEventListener('pointermove', e => { const d = TL.drag; if (!d) return; d.x = e.clientX; if (!d.wait) tlMove(); else if (Math.abs(d.x - d.x0) > 4) tlStart(); });
function tlMove() {
  const d = TL.drag, it = sel, b = $('tl').getBoundingClientRect(), s = TL.v0 + (d.x - b.left) / b.width * (TL.v1 - TL.v0) + d.off;
  if (d.mode === 'a') { setTrim(s, it.trim.b, 'a', true); seeA(); }
  else if (d.mode === 'b') { setTrim(it.trim.a, s, 'b', true); seeB(); }
  else plSeek(s);
  const at = d.mode === 'p' ? it.pos : it.trim[d.mode];
  $('tlTip').textContent = tPrec(at, 2); $('tlTip').style.left = Math.max(0, Math.min(100, (at - TL.v0) / (TL.v1 - TL.v0) * 100)) + '%';
}
// de cerca, al llegar al borde la tira se corre sola
function tlPan() {
  const d = TL.drag; if (!d || !TL.near) return;
  const b = $('tl').getBoundingClientRect(), k = d.x < b.left + 20 ? d.x - b.left - 20 : d.x > b.right - 20 ? d.x - b.right + 20 : 0;
  if (k) { tlGo((TL.v0 + TL.v1) / 2 + Math.max(-60, Math.min(60, k)) / 60 * (TL.v1 - TL.v0) * 0.02); tlMove(); }
  requestAnimationFrame(tlPan);
}
const tlEnd = e => {
  const d = TL.drag; if (!d) return;
  if (d.wait) { if (e.type !== 'pointerup') { TL.drag = null; return; } tlStart(); }
  TL.drag = null; $('tl').classList.remove('drag');
  if (d.mode !== 'p') { render(); trimLater(); }
  // un GIF que andaba sigue andando con el trozo nuevo: si se movió el fin, desde un poco antes, para ver cómo empalma
  if (d.resume) { if (d.mode !== 'p') { const { a, b } = sel.trim; sel.pos = d.mode === 'a' ? a : Math.max(a, b - 1.5); } plPlay(); }
  else if (d.mode === 'p' && oneOf(sel)) render();
};
$('tl').addEventListener('pointerup', tlEnd); $('tl').addEventListener('pointercancel', tlEnd);
$('tl').addEventListener('keydown', e => {
  const it = sel, id = e.target.id; if (!plOn(it) || busy || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); return plToggle(); }
  const dir = { ArrowLeft: -1, ArrowDown: -1, PageDown: -1, ArrowRight: 1, ArrowUp: 1, PageUp: 1 }[e.key], end = { Home: 0, End: 1 }[e.key];
  if (!dir && end === undefined) return;
  e.preventDefault(); plPause(true);
  const big = e.shiftKey || e.key.startsWith('Page'), st = dir * (big ? 1 : it.kind === 'audio' ? 0.1 : frameLen(it)), r = rangeOf(it), D = lenOf(it);
  // en un GIF, cada paso es al menos un cuadro (pueden durar distinto)
  const go = s => { if (it.kind !== 'gif') return s + st; const { at, n } = it.info, i = gifEdge(it.info, s), j = big ? gifEdge(it.info, s + st) : i; return at[Math.max(0, Math.min(n, j === i ? i + dir : j))] / 1000; };
  if (id === 'tlA') { setTrim(dir ? go(r.a) : end ? r.b : 0, r.b, 'a'); seeA(); }
  else if (id === 'tlB') { setTrim(r.a, dir ? go(r.b) : end ? D : r.a, 'b'); seeB(); }
  else if (!dir) plSeek(end ? r.b : r.a, end ? lastOf(it, r.b) : r.a);
  else if (big || it.kind === 'audio') plSeek(headOf(it) + st); else plStep(dir);
  tlReveal();
});
document.addEventListener('keydown', () => $('tl').classList.add('kb'), true);
const mapGo = e => { const b = $('tlMap').getBoundingClientRect(); tlGo((e.clientX - b.left) / b.width * lenOf(sel)); };
$('tlMap').addEventListener('pointerdown', e => { if (busy || e.button) return; $('tlMap').setPointerCapture(e.pointerId); e.preventDefault(); mapGo(e); });
$('tlMap').addEventListener('pointermove', e => { if ($('tlMap').hasPointerCapture(e.pointerId)) mapGo(e); });
$('plPlay').addEventListener('click', plToggle);
$('plPrev').addEventListener('click', () => plStep(-1)); $('plNext').addEventListener('click', () => plStep(1));
$('plSnd').addEventListener('click', () => { PL.mute = !PL.mute; renderPlayer(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { PL.back = PL.on && PL.it.kind === 'gif'; plPause(); } else if (PL.back) { PL.back = false; if (PL.it && PL.it === sel) plPlay(); } });
$('cmpVideo').addEventListener('play', () => plPause());

// ----- la tira: cuadros del video, o la onda si es audio -----
// Se llena de a poco. La del archivo entero se guarda, para no calcularla otra vez al cambiar de modo.
let stripT = null;
function drawStrip() {
  const it = sel, cv = $('tlCv'), w = $('tl').clientWidth, h = $('tl').clientHeight; if (!w || !h) return;
  const key = [it.id, TL.v0.toFixed(2), TL.v1.toFixed(2), w, h].join('|'); if (key === TL.key) return;
  TL.key = key; clearTimeout(stripT);
  const g = ++TL.gen, k = Math.min(2, devicePixelRatio || 1), W = Math.round(w * k), H = Math.round(h * k), x = cv.getContext('2d'), whole = !TL.near;
  cv.width = W; cv.height = H;
  // mientras llega la nítida se ve la que ya había, corrida a su lugar
  for (const p of [it.strip, TL.pic]) if (p) x.drawImage(p.cv, (p.v0 - TL.v0) / (TL.v1 - TL.v0) * W, 0, (p.v1 - p.v0) / (TL.v1 - TL.v0) * W, H);
  if (whole && it.strip && it.strip.key === key) return;
  stripT = setTimeout(async () => {
    try {
      if (!await (it.kind === 'audio' ? waveStrip : filmStrip)(it, g, cv, k)) { if (g === TL.gen) TL.key = ''; return; }   // quedó a medias: la próxima vez se hace de nuevo
      const c = new OffscreenCanvas(W, H); c.getContext('2d').drawImage(cv, 0, 0);
      TL.pic = { key, v0: TL.v0, v1: TL.v1, cv: c }; if (whole) it.strip = TL.pic;
    } catch (e) { console.warn(e); }
  }, whole ? 30 : 160);
}
async function filmStrip(it, g, cv, k) {
  const x = cv.getContext('2d'), H = cv.height, n = Math.max(2, Math.round(cv.width / Math.max(46 * k, Math.min(96 * k, H * it.info.w / it.info.h * 0.72)))), cw = cv.width / n, step = (TL.v1 - TL.v0) / n;
  const at = Array.from({ length: n }, (_, i) => TL.v0 + (i + 0.5) * step);
  if (it.kind === 'gif') {
    // si hay pocos cuadros, cada uno ocupa en la tira lo que dura: así los extremos caen justo entre dos
    const E = it.info.at, i0 = gifAt(it, TL.v0), i1 = gifAt(it, lastOf(it, TL.v1)), px = i => (E[i] / 1000 - TL.v0) / (TL.v1 - TL.v0) * cv.width, cells = [];
    if (i1 - i0 < n) for (let i = i0; i <= i1; i++) { const x0 = px(i), w = px(i + 1) - x0, m = Math.max(1, Math.round(w / cw)); for (let j = 0; j < m; j++) cells.push([i, x0 + w * j / m, w / m]); }
    else at.forEach((s, j) => cells.push([gifAt(it, s), j * cw, cw]));
    gifFill(it);
    for (const [i, x0, w0] of cells) {
      while (GC.it === it && GC.on && !gifCopy(it, i)) await new Promise(r => setTimeout(r, 15));   // se llena a medida que llegan las copias
      if (g !== TL.gen || busy) return false;
      const f = await gifFrame(it, i, 0), p = f.img;
      try {
        if (g !== TL.gen) return false;
        const pw = p.displayWidth || p.width, ph = p.displayHeight || p.height, q = Math.max(w0 / pw, H / ph), w = pw * q, h = ph * q;
        x.save(); x.beginPath(); x.rect(x0, 0, w0, H); x.clip(); x.clearRect(x0, 0, w0, H); x.drawImage(p, x0 + (w0 - w) / 2, (H - h) / 2, w, h); x.restore();
      } finally { f.close(); }
    }
    return true;
  }
  const input = mkInput(it.file);
  try {
    const v = await input.getPrimaryVideoTrack(), pk = new M.EncodedPacketSink(v), t0 = await v.getFirstTimestamp();
    // si cada imagen abarca varios segundos basta el cuadro clave anterior: mucho más rápido que descifrar todo lo de en medio
    for (let i = 0; i < n; i++) { const p = step > 1.5 ? await pk.getKeyPacket(at[i], { metadataOnly: true }) : null; at[i] = Math.max(t0, p && at[i] - p.timestamp < step * 0.8 ? p.timestamp : at[i]); }
    let i = 0;
    for await (const f of new M.CanvasSink(v, { width: Math.ceil(cw), height: H, fit: 'cover', poolSize: 2 }).canvasesAtTimestamps(at)) {
      if (g !== TL.gen) return false;
      if (f) x.drawImage(f.canvas, i * cw, 0, cw, H); i++;
    }
    return true;
  } finally { try { input.dispose(); } catch (e) {} }
}
async function waveStrip(it, g, cv, k) {
  const n = Math.max(24, Math.min(150, Math.round(cv.width / k / 5))), step = (TL.v1 - TL.v0) / n, amp = [], input = mkInput(it.file);
  try {
    let tr = null; for (const a of await input.getAudioTracks()) if (await a.canDecode()) { tr = a; break; }
    if (!tr) return false;
    for await (const b of new M.AudioBufferSink(tr).buffersAtTimestamps(Array.from({ length: n }, (_, i) => TL.v0 + (i + 0.5) * step))) {
      if (g !== TL.gen) return false;
      let s = 0; if (b) { const d = b.buffer.getChannelData(0); for (let i = 0; i < d.length; i++) s += d[i] * d[i]; s = Math.sqrt(s / d.length); }
      amp.push(s);
    }
  } finally { try { input.dispose(); } catch (e) {} }
  const x = cv.getContext('2d'), W = cv.width, H = cv.height, mx = Math.max(0.01, ...amp), y = i => Math.max(1.5 * k, Math.sqrt(amp[i] / mx) * H * 0.42), px = i => i / (n - 1) * W;
  x.clearRect(0, 0, W, H); x.fillStyle = getComputedStyle(cv).color; x.beginPath(); x.moveTo(0, H / 2);
  for (let i = 0; i < n; i++) x.lineTo(px(i), H / 2 - y(i));
  for (let i = n - 1; i >= 0; i--) x.lineTo(px(i), H / 2 + y(i));
  x.closePath(); x.fill();
  return true;
}
const stripAgain = () => { TL.key = ''; if (sel && sel.info && shown('player')) { if (sel.kind === 'audio') sel.strip = TL.pic = null; drawStrip(); } };
new ResizeObserver(() => { if (shown('player')) drawStrip(); }).observe($('tl'));
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', stripAgain);

// ---------- video ----------
const CAPS = (async () => {
  if (typeof VideoEncoder === 'undefined') return {};
  const test = async (codec, hw, quant) => {
    try { return (await VideoEncoder.isConfigSupported({ codec, width: 1920, height: 1080, framerate: 30, hardwareAcceleration: hw, ...(quant ? { bitrateMode: 'quantizer' } : { bitrate: 2e6 }) })).supported; } catch (e) { return false; }
  };
  const [hevc, av1, avcHwQ, avcHw, avc, vp9] = await Promise.all([test('hvc1.1.6.L123.B0', 'prefer-hardware', true), test('av01.0.08M.08', 'no-preference', true), test('avc1.640028', 'prefer-hardware', true), test('avc1.640028', 'prefer-hardware', false), test('avc1.640028', 'no-preference', false), test('vp09.00.40.08', 'no-preference', true)]);
  return { hevc, av1, avcHwQ, avcHw, avc, vp9 };
})();
let capsNow = { vp9: true };   // lo mismo, para consultarlo sin esperar
CAPS.then(c => { capsNow = c; });
const BAD = new Set();   // códecs que fallaron en este dispositivo
const QP = {
  hevc: { alta: 23, media: 26, baja: 29, top: 21, max: 38, step: 6 },
  avc: { alta: 21, media: 24, baja: 27, top: 19, max: 36, step: 6 },
  av1: { alta: 85, media: 100, baja: 120, top: 75, max: 190, step: 45 },
  vp9: { alta: 75, media: 95, baja: 118, top: 60, max: 190, step: 42 }
};
// desde Chrome 145 la calidad de VP9 va de 0 a 255; antes iba de 0 a 63
if (+(/Chrom(?:e|ium)\/(\d+)/.exec(UA) || [0, 999])[1] < 145) for (const k in QP.vp9) QP.vp9[k] = Math.round(QP.vp9[k] / 4);
const CODEC_NAME = { hevc: 'HEVC (H.265)', av1: 'AV1', avc: 'H.264', vp9: 'VP9' };
// En qué tipo de archivo sale un video: MP4 o, con «Igual que el original», el que traía (lo que no se puede escribir, como un .ts, sale en MP4)
const boxOf = X => { const can = c => capsNow[c] && !BAD.has(c), b = VF() === 'same' && X.info.box; return VFMT[b && (b !== 'webm' || can('vp9') || can('av1')) ? b : 'mp4']; };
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
      atracks.push({ id: a.id, codec: a.codec, dec: dc, ch: a.numberOfChannels, sr: a.sampleRate, br });
    }
    let subs = 0, box = '';
    try { subs = (await input.getTracks()).filter(x => x.isSubtitleTrack()).length; } catch (e) {}
    try { const k = await input.getFormat(); box = k === M.WEBM ? 'webm' : k === M.MATROSKA ? 'mkv' : k === M.QTFF ? 'mov' : k === M.MP4 ? 'mp4' : ''; } catch (e) {}
    return { box, dur, w: v.displayWidth, h: v.displayHeight, fps, atracks, audio: atracks.length > 0, subs, vcodec: v.codec, fmt: fmtLabel(f) };
  } finally { try { input.dispose(); } catch (e) {} }
}

// Qué hacer con cada pista de audio. limit = bps por pista (null = según la calidad)
function audioPlan(X, limit, forAudioOnly) {
  const plan = new Map(); let rate = 0; const notes = [], F = boxOf(X), OK = F === VFMT.mp4 ? MP4_AUDIO : F.make(false).getSupportedAudioCodecs(), same = VF() === 'same', opus = F.a === 'opus';
  if ($('mute').checked && !forAudioOnly) { X.info.atracks.forEach(a => plan.set(a.id, { discard: true })); return { plan, rate: 0, kept: 0, note: '' }; }
  const decodable = X.info.atracks.filter(a => a.dec);
  const afx = $('afx').value, fx = X.spd !== 1 || afx !== 'none';
  for (const a of X.info.atracks) {
    let o, r = 0;
    if (!a.dec) {
      if (decodable.length || !OK.includes(a.codec) || X.spd !== 1) { o = { discard: true }; if (!decodable.length && X.spd !== 1) notes.push(T('audioCantSpeed')); }
      else { o = {}; r = a.br || 384000; notes.push(T('audioCopied')); }
    } else {
      const lim = limit ?? (forAudioOnly || QL() === 'alta' ? 192000 : 160000);
      if (!fx && (a.codec === 'aac' || same) && OK.includes(a.codec) && a.br && (goal === 'edit' && same || a.br <= Math.max(lim * 1.25, limit ? 0 : 200000))) { o = {}; r = a.br; notes.push(T('audioKeptAs', { c: (a.codec === 'aac' ? 'AAC' : a.codec.startsWith('pcm') ? 'WAV' : a.codec === 'opus' ? 'Opus' : a.codec === 'vorbis' ? 'Vorbis' : a.codec.toUpperCase()) })); }
      else { o = { codec: F.a, bitrate: lim, forceTranscode: true }; if (opus) o.sampleRate = 48000; if (fx) o.fx = true; if (a.ch > 2) o.numberOfChannels = 2; r = lim; notes.push((opus ? 'Opus ' : 'AAC ') + Math.round(lim / 1000) + ' kbps'); }
    }
    plan.set(a.id, o); rate += r / 8;
  }
  if (afx !== 'none' && decodable.length) notes.push(T(afx === 'clean' ? 'afxNoteClean' : 'afxNoteNorm'));
  return { plan, rate, kept: [...plan.values()].filter(o => !o.discard).length, note: [...new Set(notes)].join(', ') };
}

async function pickCodec(X) {
  const caps = await CAPS, f = VF(), can = c => caps[c] && !BAD.has(c), was = f === 'same' && X ? X.info.vcodec : '';
  let codec = 'avc';
  if (f === 'auto') codec = can('hevc') ? 'hevc' : can('av1') ? 'av1' : 'avc';
  else if (was === 'hevc' && can('hevc')) codec = 'hevc';
  else if (['vp8', 'vp9', 'av1'].includes(was) || (X && boxOf(X) === VFMT.webm)) codec = was === 'av1' && can('av1') ? 'av1' : can('vp9') ? 'vp9' : can('av1') ? 'av1' : 'avc';
  const quant = codec !== 'avc' || (caps.avcHwQ && !BAD.has('avc-hw'));
  const hw = codec === 'hevc' || (codec === 'avc' && caps.avcHw && !BAD.has('avc-hw')) ? 'prefer-hardware' : 'no-preference';
  return { codec, quant, hw };
}

function dimsFor(X, short) {
  const sh = Math.min(X.w, X.h), k = Math.min(1, short / sh);
  return k >= 1 ? { W: X.w, H: X.h, scaled: false } : { W: even(X.w * k), H: even(X.h * k), scaled: true };
}
function resCandidates(X) {
  const sh = Math.min(X.w, X.h), r = RES();
  if (VM() === 'q' || r === 'orig') return [r === 'auto' || r === 'orig' ? sh : Math.min(sh, +r)];
  if (r !== 'auto') return [Math.min(sh, +r)];
  return [...new Set([sh, 1080, 720, 540, 480, 360, 240].filter(x => x <= sh))];
}
const outFps = X => { const f = +$('fps').value; return f && f < X.info.fps - 0.5 ? f : 0; };
// La zona se guarda sobre la imagen sin girar; Mediabunny gira primero (en sentido horario) y recorta después
function rotCrop(c, W, H, deg) {
  switch (((deg % 360) + 360) % 360) {
    case 90: return { x: H - c.y - c.h, y: c.x, w: c.h, h: c.w };
    case 180: return { x: W - c.x - c.w, y: H - c.y - c.h, w: c.w, h: c.h };
    case 270: return { x: c.y, y: W - c.x - c.w, w: c.h, h: c.w };
    default: return c;
  }
}
const turnedCrop = X => cropOpt(rotCrop(X.crop, X.info.w, X.info.h, X.rot));
// lo mismo para leer cuadros sueltos (CanvasSink)
const sinkTurn = (X, vt) => ({ rotation: ((vt.rotation || 0) + X.rot) % 360, crop: X.crop ? turnedCrop(X) : undefined });

function vOpts(c, X) {
  const o = { codec: c.codec, forceTranscode: true, hardwareAcceleration: c.hw, keyFrameInterval: 5 };
  if (c.scaled) {
    // con giro de 90/270 el ancho y alto de salida se intercambian
    if (X.rot % 180) { o.width = c.H; o.height = c.W; } else { o.width = c.W; o.height = c.H; }
    o.fit = 'contain';
  }
  if (X.crop) o.crop = turnedCrop(X);
  const f = outFps(X);
  if (X.spd !== 1) o.process = speedProc(X.spd, f || Math.min(60, X.info.fps)); else if (f) o.frameRate = f;
  if (X.rot) o.rotate = X.rot;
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
  const key = [X.file.name, X.file.size, X.file.lastModified, X.a, X.b, c.codec, c.W, c.H, c.q, c.bitrate, outFps(X), X.spd, X.crop ? [X.crop.x, X.crop.y, X.crop.w, X.crop.h].join(',') : ''].join('|');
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
  const k = await pickCodec(X), d = dimsFor(X, resCandidates(X)[0]);
  const c = { ...k, ...d };
  if (k.quant) c.q = QP[k.codec][QL()]; else c.bitrate = fallbackBitrate(X, d, QL());
  const ap = audioPlan(X, null);
  const vr = await sampleRate(X, c, g);
  return { c, ap, bytes: (vr + ap.rate / X.spd) * X.dur * 1.003 + 50000 };
}

async function sizeConfig(X, tb, onStep) {
  const k = await pickCodec(X), T2 = QP[k.codec];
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
  if (!it || it.kind !== 'video' || !it.info || jobOf(it) !== 'compress' || VM() !== 'q' || busy || mergeOn()) return;
  if (cropDrag) { cropDrag.owe = true; return; }   // al soltar el recuadro se vuelve a pedir
  const g = ++estGen; it.est = null; plan();
  if (sampConv && sampConv.g != null && sampConv.g !== g) try { sampConv.cancel(); } catch (e) {}
  if (phone && PL.on) { PL.owe = true; return; }   // en el celular, primero que el video se vea fluido: el peso se calcula al pausar
  try { const r = await withFallback(() => qualityConfig(ctxOf(it), g), ctxOf(it)); if (g === estGen) { it.est = r; plan(); } }
  catch (e) { if (g === estGen) { console.error(e); it.est = { error: true }; plan(); } }
}

// Si un códec falla en este dispositivo (pasa en algunos celulares), se marca y se prueba con el siguiente
async function withFallback(fn, X) {
  for (let i = 0; i < 4; i++) {
    const k = await pickCodec(X);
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
  const X = ctxOf(it); let F, name;
  const t0 = performance.now();
  const el = () => (performance.now() - t0) / 1000;
  phase(VM() === 'q' ? T('preparing') : T('analyzing'));
  const tb = targetBytes(it);
  let cfg = await withFallback(() => VM() === 'q' ? qualityConfig(X) : sizeConfig(X, tb, n => { phase(T('analyzingN', { n })); prog(it, Math.min(0.04, n * 0.006), el(), '—'); }), X);
  if (cancelled) throw new Error('cancelado');
  const aOpts = await audioFxOpts(it, X, () => cfg.ap, p => prog(it, p * 0.03, el(), '—'));
  let tries = 0, out = null;
  for (;;) {
    const c = cfg.c;
    const qn = c.q == null ? '' : ' (' + T(QP[c.codec].alta >= c.q ? 'qAlta' : QP[c.codec].media >= c.q ? 'qMedia' : QP[c.codec].baja >= c.q ? 'qBaja' : 'qReduced') + ')';
    phase((tries ? T('adjusting') : T('compressing')) + `: ${CODEC_NAME[c.codec]}, ${X.rot % 180 ? c.H + '×' + c.W : c.W + '×' + c.H}${qn}…`);
    F = boxOf(X); name = outName(it, T(goal === 'edit' ? 'sufEdited' : 'sufCompressed'), F.ext);
    const s = await openSink(sink, name, F.mime);
    const input = mkInput(it.file);
    const target = s ? new M.StreamTarget(s.w, { chunked: true }) : new M.BufferTarget();
    const output = new M.Output({ format: F.make(s), target });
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
        cfg = await withFallback(() => VM() === 'q' ? qualityConfig(X) : sizeConfig(X, tb), X);
        continue;
      }
      throw e;
    } finally { conv = null; try { input.dispose(); } catch (e) {} }
    if (cancelled) throw new Error('cancelado');
    out = await finishOut(it, s, target, name, F.mime);
    if (VM() === 's' && out.size > tb && tries < 4) {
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
  const notes = [`${fmtUp(F.ext)}, ${CODEC_NAME[c.codec]}, ${X.rot % 180 ? c.H + '×' + c.W : c.W + '×' + c.H}` + (cfg.ap.kept ? ', ' + T('audioWord') + ' ' + cfg.ap.note : ', ' + T('noAudioWord')), T('tookTime', { d: t(el()) })];
  if (goal === 'compress' && out.size >= it.file.size * 0.97) notes.push(T('notSmaller'));
  else if (VM() === 's' && out.size > tb) notes.push(T('couldNotFit'));
  if (X.spd !== 1) notes.push(T('speedNote', { s: dec(String(X.spd)) }));
  if (it.info.subs) notes.push(T('subsLost'));
  out.note = notes.join('. ') + '.';
  out.cmp = !X.rot;
  return out;
}

// Solo el audio (M4A)
async function runAudio(it, sink) {
  const X = ctxOf(it), job = jobOf(it), { fk, lim } = audioTarget(it), A = AFMT[fk];
  const name = convName(it, A.ext, job === 'acomp' ? T('sufCompressed') : it.kind === 'video' ? T('sufAudio') : '');
  const ap = audioOutPlan(X, fk, lim);
  if (!ap.kept) throw new Error(T('noAudioTrack'));
  const t0 = performance.now();
  if ([...ap.plan.values()].some(o => o.codec === 'mp3')) { phase(T('loadingMp3')); await ensureMp3(); }
  const aOpts = await audioFxOpts(it, X, () => ap, p => prog(it, p * 0.05, (performance.now() - t0) / 1000, '—'));
  phase(it.kind === 'video' ? T('extracting') : T('convAudio'));
  const s = await openSink(sink, name, A.mime);
  const input = mkInput(it.file);
  const target = s ? new M.StreamTarget(s.w, { chunked: true }) : new M.BufferTarget();
  const output = new M.Output({ format: A.make(s), target });
  try {
    conv = await M.Conversion.init({ input, output, ...trimOpt(X), video: { discard: true }, audio: aOpts });
    if (!conv.isValid) throw new Error(T('cantConvert') + ' (' + conv.discardedTracks.map(d => d.reason).join(', ') + ')');
    conv.onProgress = p => { const e = (performance.now() - t0) / 1000; prog(it, p, e, '—'); };
    await conv.execute();
  } catch (e) {
    if (s) { try { await s.w.abort?.(); } catch (x) {} }
    throw e;
  } finally { conv = null; try { input.dispose(); } catch (e) {} }
  if (cancelled) throw new Error('cancelado');
  const out = await finishOut(it, s, target, name, A.mime);
  out.note = T('audioOut', { n: ap.note }) + '.' + (job === 'acomp' && out.size >= it.file.size * 0.97 ? ' ' + T('notSmaller') : '');
  return out;
}

// ---------- GIF ----------
async function gifOpen(f) {
  const data = await f.arrayBuffer(), type = await animType(f), dc = new ImageDecoder({ data, type });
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
  const at = [0]; for (const d of dur) at.push(at[at.length - 1] + d);
  return { dec: dc, type, fmt: fmtUp(type.slice(6)), n, dur, at, w, h, alpha, total: at[n] };
}
// Fuente de cuadros para el motor de GIF
const gifSrcFromDecoder = (info, crop, spd = 1, rot = 0) => rot ? turnSrc(gifSrcFromDecoder(info, crop, spd), rot) : ({
  ...info, w: crop ? crop.w : info.w, h: crop ? crop.h : info.h, dur: info.dur.map(d => d / spd), total: info.total / spd,
  draw: async (i, cx, W, H) => { const { image } = await info.dec.decode({ frameIndex: i }); cx.clearRect(0, 0, W, H); if (crop) cx.drawImage(image, crop.x, crop.y, crop.w, crop.h, 0, 0, W, H); else cx.drawImage(image, 0, 0, W, H); image.close(); }
});
// los mismos cuadros, girados
function turnSrc(src, deg) {
  const q = deg % 180, w = q ? src.h : src.w, h = q ? src.w : src.h; let c = null;
  return { ...src, w, h, draw: async (i, cx, W, H) => {
    const a = q ? H : W, b = q ? W : H; if (!c || c.width !== a || c.height !== b) c = new OffscreenCanvas(a, b);
    await src.draw(i, c.getContext('2d'), a, b);
    cx.clearRect(0, 0, W, H); cx.save(); cx.translate(W / 2, H / 2); cx.rotate(deg * Math.PI / 180); cx.drawImage(c, -a / 2, -b / 2); cx.restore();
  } };
}
const GIF_MAX_SECS = 30;
async function gifSrcFromVideo(it, onProg) {
  const X = ctxOf(it), cap = +$('gmax').value || 480;
  const secs = Math.min(X.dur / X.spd, GIF_MAX_SECS), fps = 12;
  const [w, h] = wh(X), k = Math.min(1, Math.min(480, cap) / Math.max(w, h));
  const W = Math.max(2, Math.round(w * k)), H = Math.max(2, Math.round(h * k));
  const n = Math.max(1, Math.floor(secs * fps)), times = Array.from({ length: n }, (_, i) => Math.min(X.b - 0.01, X.a + i * X.spd / fps));
  const input = mkInput(it.file), frames = [];
  try {
    const v = await input.getPrimaryVideoTrack();
    const sink = new M.CanvasSink(v, { width: W, height: H, fit: 'fill', ...sinkTurn(X, v), poolSize: 2 });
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

// ---------- WebP y AVIF animados ----------
// De un video, los cuadros se leen en orden a medida que hacen falta: así no llenan la memoria
const animSide = () => phone && !(aiTier && aiTier.fast) ? 480 : 640;
function animSrcFromVideo(it) {
  const X = ctxOf(it), fps = Math.min(15, X.info.fps || 15), secs = Math.min(X.dur / X.spd, GIF_MAX_SECS), [w, h] = wh(X), n = Math.max(1, Math.floor(secs * fps)), d = 1000 / fps;
  return { n, w, h, dur: Array(n).fill(d), total: d * n, alpha: false, cut: X.dur / X.spd > GIF_MAX_SECS + 0.05,
    stream: async function* (W, H) {
      const input = mkInput(it.file), cv = new OffscreenCanvas(W, H), cx = cv.getContext('2d', { willReadFrequently: true });
      try {
        const v = await input.getPrimaryVideoTrack(), sink = new M.CanvasSink(v, { width: W, height: H, fit: 'fill', ...sinkTurn(X, v), poolSize: 2 });
        for await (const fr of sink.canvasesAtTimestamps(Array.from({ length: n }, (_, i) => Math.min(X.b - 0.01, X.a + i * X.spd / fps)))) { if (fr) cx.drawImage(fr.canvas, 0, 0, W, H); yield { cv, cx, ms: d }; }
      } finally { try { input.dispose(); } catch (e) {} }
    } };
}
async function* framesOf(src, W, H) {
  if (src.stream) return yield* src.stream(W, H);
  const cv = new OffscreenCanvas(W, H), cx = cv.getContext('2d', { willReadFrequently: true }); cx.imageSmoothingQuality = 'high';
  for (let i = 0; i < src.n; i++) { await src.draw(i, cx, W, H); yield { cv, cx, ms: src.dur[i] }; }
}
// La parte que cambió entre dos cuadros (en posiciones pares, como pide WebP); null si son iguales
function diffRect(a, b, W, H) {
  const dif = p => Math.abs(a[p] - b[p]) > 2 || Math.abs(a[p + 1] - b[p + 1]) > 2 || Math.abs(a[p + 2] - b[p + 2]) > 2 || Math.abs(a[p + 3] - b[p + 3]) > 2;
  const row = y => { for (let p = y * W * 4, e = p + W * 4; p < e; p += 4) if (dif(p)) return true; return false; };
  let y0 = 0, y1 = H - 1, x0 = W, x1 = -1;
  while (y0 <= y1 && !row(y0)) y0++;
  if (y0 > y1) return null;
  while (!row(y1)) y1--;
  for (let y = y0; y <= y1; y++) {
    const o = y * W * 4;
    for (let x = 0; x < x0; x++) if (dif(o + x * 4)) { x0 = x; break; }
    for (let x = W - 1; x > x1; x--) if (dif(o + x * 4)) { x1 = x; break; }
  }
  x0 &= ~1; y0 &= ~1;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
// WebP: de cada cuadro se guarda solo lo que cambió, y el mismo dibujo seguido es un cuadro que dura más
async function webpAnim(src, W, H, q, on) {
  const out = []; let ref = null, size = 0, i = 0;
  for await (const { cv, cx, ms } of framesOf(src, W, H)) {
    const px = cx.getImageData(0, 0, W, H).data, r = ref ? diffRect(ref, px, W, H) : { x: 0, y: 0, w: W, h: H };
    if (!r) out[out.length - 1].ms += ms;
    else {
      let c = cv;
      if (r.w < W || r.h < H) { c = new OffscreenCanvas(r.w, r.h); c.getContext('2d').drawImage(cv, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h); for (let y = r.y; y < r.y + r.h; y++) ref.set(px.subarray((y * W + r.x) * 4, (y * W + r.x + r.w) * 4), (y * W + r.x) * 4); }
      else ref = px;
      const bytes = await webpBytes(c, q); size += bytes.length + 24; out.push({ bytes, ms, ...r });
    }
    if (on(++i, size) === false) return null;
    if (i % 4 === 3) await tick();
  }
  return muxAnimWebp(out, W, H);
}
async function avifAnim(src, W, H, q, on) {
  const av = await loadAvif(), g = framesOf(src, W, H);
  try { return await av.anim({ w: W, h: H, n: src.n, alpha: src.alpha, on, frame: async () => { const f = (await g.next()).value; return { px: f.cx.getImageData(0, 0, W, H).data, ms: f.ms }; } }, q); }
  finally { await g.return(); }
}
// Los dibujos de pocos colores salen más livianos y nítidos sin pérdida (en WebP, calidad 1)
async function webpFlat(src, W, H) {
  if (src.stream) return false;
  const cv = new OffscreenCanvas(W, H), cx = cv.getContext('2d', { willReadFrequently: true }), n = Math.min(4, src.n); let a = 0, b = 0;
  for (let k = 0; k < n; k++) { await src.draw(Math.floor(k * src.n / n), cx, W, H); a += (await webpBytes(cv, 1)).length; b += (await webpBytes(cv, 0.88)).length; }
  return a <= b * 1.1;
}
// lv: cuánto se baja la calidad (cada punto es más o menos la mitad del peso). free = sin achicar: manda la calidad
const ANIM_Q = { webp: lv => lv <= 1 ? 0.88 - 0.18 * lv : 0.7 - 0.4 * (lv - 1), avif: lv => Math.round(75 + 45 * lv) };
async function animMake(src, fk, tb, cap, free, P) {
  const run = fk === 'webp' ? webpAnim : avifAnim, top = 1.7; let lv = 0, scale = cap, flat = null;
  for (let t = 1; ; t++) {
    const W = Math.max(1, Math.round(src.w * scale)), H = Math.max(1, Math.round(src.h * scale)); let est = 0;
    if (fk === 'webp' && flat === null) flat = await webpFlat(src, W, H);
    phase(t > 1 ? T('gifAdjust') : T('animMaking', { f: fmtUp(fk) }));
    const last = t >= 6 || (free && lv >= 1), blob = await run(src, W, H, flat ? 1 : ANIM_Q[fk](lv), (i, bytes) => {
      if (cancelled) throw new Error('cancelado');
      P(i / src.n, t); est = bytes / i * src.n;
      return last || i < Math.max(6, src.n * 0.3) || est < tb * 1.5;   // ya se ve que no va a entrar: se corta y se prueba con menos
    });
    if (blob && (blob.size <= tb || last)) return { blob, W, H };
    const over = (blob ? blob.size : est) / tb;
    if (flat) { flat = false; continue; }
    if (lv < top && (free || Math.log2(over) < top - lv + 0.8)) lv = Math.min(free ? 1 : top, lv + Math.log2(over) + 0.15);
    else { scale *= Math.max(0.35, Math.sqrt(2 ** Math.max(0, top - lv) / over)) * 0.95; lv = top; if (Math.max(src.w, src.h) * scale < 32) scale = 32 / Math.max(src.w, src.h); }
  }
}

async function runGif(it, sink) {
  const t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
  const fk = animFmt(it), job = jobOf(it), free = job !== 'gif';   // free: no se busca un peso, manda la calidad
  let src, fromVideo = it.kind === 'video';
  if (fk === 'avif' && canAvif === false) throw say(T('avifNo'));
  if (fromVideo && fk !== 'gif') src = animSrcFromVideo(it);
  else if (fromVideo) { phase(T('readingFrames')); src = await gifSrcFromVideo(it, p => prog(it, p * 0.2, el(), '—')); }
  else { const X = ctxOf(it); src = gifSrcFromDecoder(X.info, X.crop, X.spd, X.rot); }
  let base0 = fromVideo && fk === 'gif' ? 0.2 : 0;
  const noBg = job === 'gifbg';
  if (noBg) { src = hasSel(it) ? await gifSrcSelected(src, it, p => prog(it, p * 0.5, el(), '—'), fillColor(), tOfGif(it)) : await gifSrcMasked(src, p => prog(it, p * 0.5, el(), '—')); base0 = 0.5; }
  // al acelerar, si los cuadros quedarían de menos de 20 ms se juntan (los navegadores no muestran cuadros más cortos)
  const minStep = Math.max(1, Math.ceil(20 / (src.total / src.n) - 1e-9));
  try {
    const tb = targetBytes(it), target = tb * 0.97, P = x => base0 + (1 - base0) * x, big = Math.max(src.w, src.h);
    const nm = job === 'ganim' || goal === 'convert' ? convName(it, fk) : outName(it, noBg ? T('sufNoBg') : fromVideo ? '' : T(goal === 'edit' ? 'sufEdited' : 'sufCompressed'), fk);
    if (fk !== 'gif') {
      const cap = free ? 1 : Math.min(gifCap(src), fromVideo ? animSide() / big : 1);
      const r = await animMake(src, fk, tb, cap, free, (p, t) => prog(it, P(p * 0.98), el(), String(t)));
      const out = await writeOut(it, sink, r.blob, nm, IMG_MIME[fk]), secs = src.total / 1000;
      out.note = T('animNote', { f: fmtUp(fk), w: r.W, h: r.H, n: src.n, fps: Math.max(1, Math.round(src.n / secs)), d: t(el()) }) + (out.size > tb && !free ? ' ' + T('gifTooBig') : '') + (src.cut ? ' ' + T('gifCut', { s: GIF_MAX_SECS }) : '') + (noBg ? ' ' + T('gifBgDone') : '');
      out.gif = true;
      return out;
    }
    phase(T('gifSearching'));
    const cap = free ? 1 : gifCap(src), minScale = Math.min(cap, 32 / big);
    let best = null, tries = 0;
    const totalTries = PROFILES.length * 6;
    // con las medidas de siempre: si pesa de más, se quitan colores
    if (free) for (const [colors, tol] of [[256, 1], [256, 4], [128, 6], [96, 9]]) { best = { scale: 1, step: minStep, colors, tol }; prog(it, P(++tries * 0.05), el(), String(tries)); if (await gifEstimate(src, best) <= target) break; }
    else for (const pr of PROFILES) {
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
      if (free) break;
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
    const out = await writeOut(it, sink, new Blob([res.bytes], { type: 'image/gif' }), nm, 'image/gif');
    const fps = Math.round(outFrames(src, best.step).length / (src.total / 1000));
    out.note = T('gifNote', { w: res.W, h: res.H, c: best.colors, n: outFrames(src, best.step).length, fps, d: t(el()) }) + (out.size > tb && !free ? ' ' + T('gifTooBig') : '') + (src.cut ? ' ' + T('gifCut', { s: GIF_MAX_SECS }) : '') + (noBg ? ' ' + T('gifBgDone') : '');
    out.gif = true;
    return out;
  } finally { src.close && src.close(); }
}

// ---------- lo que va a salir (arriba del botón) ----------
// l = etiqueta, s = lo grande, p = tamaño nuevo ÷ original (barra), d = detalle que sale en el «!», w = avisos que sí hay que ver
function plan() {
  const P = { l: '', s: '—', p: null, d: [], w: [], bad: false }, it = sel;
  if (it && it.info && jobOf(it)) {
    planOf(it, P, (s, bad) => { P.w.push(s); if (bad) P.bad = true; });
    if (items.filter(x => x.kind === it.kind && readyX(x)).length > 1 && !mergeOn() && !pdfOn() && goal !== 'sticker') P.d.push(esc(T('batchNote')));
  }
  $('pLbl').textContent = P.l; setHTML($('pSize'), esc(P.s).replace(' → ', ` ${TOICON} `)); setHTML($('pDet'), P.d.filter(Boolean).join('<br>'));
  const cut = P.p == null ? 0 : Math.round((1 - P.p) * 100);
  show('pBar', P.p != null); if (P.p != null) $('pBar').firstElementChild.style.width = Math.max(4, Math.min(100, P.p * 100)) + '%';
  show('pPct', cut > 0); $('pPct').textContent = T('minus', { p: cut });
  const w = $('pWarn'); w.className = 'note' + (P.w.length ? ' alert' : '') + (P.bad ? ' bad' : ''); w.textContent = P.w.join(' ');
  $('plan').querySelector('.i').classList.toggle('hidden', !$('pDet').textContent.trim());
  if (tipOf && tipOf.dataset.src === 'pDet') paintInfos();
}
function planOf(it, P, warn) {
  const X = ctxOf(it), job = jobOf(it), tb = targetBytes(it), orig = `${esc(T('original'))}: ${esc(fmt(it.file.size))}`;
  const arrow = (a, b) => `${a} → ${fmtUp(b)}`, dim = (w, h) => `${Math.round(w)}×${Math.round(h)}`;
  if (job === 'audio' || job === 'acomp') {
    const { fk, lim } = audioTarget(it), ap = audioOutPlan(X, fk, lim), size = ap.rate * X.dur / X.spd + 4000;
    P.l = T('willBe');
    if (!ap.kept) return warn(T('noAudioTrack'), true);
    P.s = fmt(size); P.d.push(esc(arrow(it.info.fmt || T('kind_' + it.kind), fk)), esc(T('audioPlan', { n: ap.note })));
    if (job === 'acomp') { P.p = size / it.file.size; P.d.unshift(orig); if (P.p >= 0.9) warn(T('alreadyAudio'), true); }
    return;
  }
  if (job === 'stk') {
    const anim = stkAnimated(it), o = stkOpt(), secs = anim ? Math.min(X.dur, STK.secs) : 0;
    P.l = T('stkPlanLbl'); P.s = T(anim ? 'stkAnimT' : 'stkStillT');
    P.d.push(esc(T(anim ? 'stkPlanAnim' : 'stkPlanStill', { d: dec(secs.toFixed(1)) })), hasSel(it) ? esc(T('selUsed')) : '');
    if (anim && X.dur > STK.secs + 0.05) warn(T('stkCutPlan'));
    if (anim && (o.bg !== 'no' || (hasSel(it) && selNeedsAI(it)))) { const n = Math.round(it.kind === 'gif' ? X.info.n * secs / X.dur : secs * (phone ? Math.min(STK_Q[o.q].fps, 10) : STK_Q[o.q].fps)); warn(T(n > 24 ? 'stkBgSlow' : 'gifBgSlow', { n })); }
    canWebp().then(ok => { if (!ok && sel === it) { const w = $('pWarn'); w.textContent = T('stkNoWebp'); w.className = 'note alert bad'; } });
    return;
  }
  if (job === 'vconv') {
    const c = convPlan(it);
    P.l = T('convLbl'); P.s = arrow(it.info.fmt || T('kindVideo'), c.F.ext);
    P.d.push(esc(c.copyV ? T('planCopy') : T('planEncode', { c: CODEC_LBL[c.F.v] })));
    if (c.dropA) warn(T('audioDropped'), true);
    if (it.info.subs) warn(T('subsLost'));
    return;
  }
  if (job === 'gconv') {
    P.l = T('convLbl'); P.s = arrow(it.info.fmt, opt.cv.gif);
    P.d.push(esc(T('planGifVideo', { w: evenDown(X.w), h: evenDown(X.h), n: X.info.n })));
    return;
  }
  if (job === 'iconv' || job === 'iedit') {
    const k = job === 'iedit' ? editFmt(it) : opt.cv[it.kind], [W, H] = wh(X);
    if (job === 'iedit') { P.l = T('resultLbl'); P.s = dim(W, H); }
    else { P.l = T('convLbl'); P.s = arrow(it.info.fmt || T('kindImg'), k); }
    P.d.push(esc(k === 'ico' ? T('planIco') : k === 'pdf' ? (pdfOn() ? T('planPdfOne', { n: items.filter(x => x.kind === 'img' && !broken(x)).length }) : T('planPdf')) : job === 'iedit' ? fmtUp(k) : T('planImg', { w: Math.round(W), h: Math.round(H) })));
    if (it.info.alpha && ['jpg', 'bmp', 'pdf'].includes(k)) warn(T('alphaLost'));
    if (it.kind === 'gif' && it.info.n > 1) warn(T('gifFirstNote'));
    if (avifNo(it)) warn(T('avifNo'), true);
    return;
  }
  if (job === 'ganim') {
    P.l = T('convLbl'); P.s = arrow(it.info.fmt, opt.cv.gif); P.d.push(esc(T('planAnim', { w: Math.round(X.w), h: Math.round(X.h), n: X.info.n })));
    if (avifNo(it)) warn(T('avifNo'), true);
    return;
  }
  if (job === 'gedit' || job === 'gifbg') {
    const [w, h] = wh(X), k = job === 'gifbg' ? Math.min(1, 640 / Math.max(w, h)) : 1;
    P.l = T('resultLbl'); P.s = dim(w * k, h * k) + (X.trimmed ? ' · ' + secsT(X.dur / X.spd) : ''); P.d.push(esc(T('planGifEdit', { n: X.info.n, f: fmtUp(animFmt(it)) })));
    if (job === 'gifbg') { if (hasSel(it)) P.d.push(esc(T('selUsed'))); if (!hasSel(it) || selNeedsAI(it)) warn(T('gifBgSlow', { n: X.info.n }) + (X.info.n > 24 ? ' ' + T('cutTip') : '')); }
    return;
  }
  if (job === 'frames') {
    const m = $('frMode').value, v = { w: X.w, h: X.h };
    P.l = T(m === 'one' ? 'frLblOne' : 'willSave');
    P.s = m === 'one' ? tPrec(X.a) : m === 'sheet' ? T('frN16') : T('frNN', { n: Math.min(600, Math.floor(X.dur / (+$('frEvery').value || 5)) + 1) });
    P.d.push(esc(T(m === 'one' ? 'frPlanOne' : m === 'sheet' ? 'frPlanSheet' : 'frPlanMany', v)));
    return;
  }
  if (job === 'vup' || job === 'gifup') {
    const L = mvUp(it), n = job === 'vup' ? Math.round(X.dur * L.fps) : X.info.n;
    P.l = T('resultLbl'); P.s = `${L.ow}×${L.oh}`;
    P.d.push(esc(T('planMvUp', { w: Math.round(X.w), h: Math.round(X.h), s: L.sc, n })), L.k < 1 ? esc(T('mvUpReduced', { w: L.w, h: L.h })) : '');
    if (L.ow <= X.w * 1.1) warn(T('mvUpAlreadyBig'));
    warn(T(n <= 24 ? 'mvUpFew' : n > 300 ? 'mvUpSlowLong' : 'mvUpSlow', { n }), n > 300);
    return;
  }
  if (job === 'bg') {
    P.l = T('resultLbl'); P.s = dim(X.w, X.h);
    P.d.push(hasSel(it) ? esc(T('selUsed')) : esc(T('planBg', { m: T(bgM() === 'anime' ? 'bgAnime' : 'bgPhoto'), f: '' })), esc(T($('bgFill').value === 'none' ? 'planTransp' : 'planFilled')));
    return;
  }
  if (job === 'up') {
    const sc = +$('upScale').value, L = upIn(X.w, X.h, sc), ow = L.w * sc, oh = L.h * sc;
    P.l = T('resultLbl'); P.s = `${ow}×${oh}`; P.d.push(esc(T('planUp', { w: Math.round(X.w), h: Math.round(X.h), s: sc })));
    if (L.k < 1) warn(T('upTooBig', { w: ow, h: oh }));
    return;
  }
  if (job === 'compress' && mergeOn()) {
    const vids = items.filter(x => x.kind === 'video' && x.info);
    if (vids.length < 2) return;
    const tot = vids.reduce((a, x) => { const Y = ctxOf(x); return a + Y.dur / Y.spd; }, 0), F = ctxOf(vids[0]), d = dimsFor(F, resCandidates(F)[0]), sw = F.rot % 180;
    P.l = T('mergeLbl'); P.s = t(tot); P.d.push(esc(T('mergeDet', { n: vids.length, w: sw ? d.H : d.W, h: sw ? d.W : d.H })));
    return;
  }
  if (job === 'compress') {
    const subs = () => { if (it.info.subs) warn(T('subsLost')); };
    P.d.push(orig);
    if (VM() === 'q') {
      P.l = T('willBe');
      const e = it.est;
      if (!e) { P.s = T('calculating'); P.d = [esc(T('calcDetail'))]; }
      else if (e.error) P.d = [esc(T('calcFailed'))];
      else {
        const c = e.c;
        P.s = fmt(e.bytes); P.d.push(`${fmtUp(boxOf(X).ext)}, ${esc(CODEC_NAME[c.codec])}, ${X.rot % 180 ? c.H + '×' + c.W : c.W + '×' + c.H}` + (e.ap.kept ? `, ${esc(T('audioWord'))} ${esc(e.ap.note)}` : ', ' + esc(T('noAudioWord'))));
        if (goal === 'compress') { P.p = e.bytes / it.file.size; if (P.p >= 0.85) warn(T('alreadyCompressed'), true); }
      }
      return subs();
    }
    P.l = T('willNotExceed'); P.s = fmt(tb); P.p = tb / it.file.size;
    const bps = tb * 8 * 0.9 / X.dur, px360 = 360 * 640 * Math.min(it.info.fps, 60);
    if (P.p >= 0.95) warn(T('alreadySmall'), true); else if (bps / px360 < 0.035) warn(T('tooLowVideo'), true);
    return subs();
  }
  // con un peso máximo: imagen, o GIF (de un GIF o de un video)
  P.l = T('willNotExceed'); P.s = fmt(job === 'img' ? Math.min(tb, it.file.size) : tb);
  if (it.kind === 'video') {
    P.d.push(esc(T('gifFromVideoPlan', { f: fmtUp(animFmt(it)), d: t(Math.min(X.dur / X.spd, GIF_MAX_SECS)) })));
    if (X.dur / X.spd > GIF_MAX_SECS + 0.05) warn(T('gifCut', { s: GIF_MAX_SECS }));
  } else {
    P.p = tb / it.file.size;
    const cap = it.kind === 'gif' ? gifCap({ w: X.w, h: X.h }) : 1;
    const [w, h] = wh(X); P.d.push(orig + ', ' + dim(X.w, X.h), cap < 1 ? esc(T('atMost', { w: Math.round(w * cap), h: Math.round(h * cap) })) : '');
    if (P.p >= 0.95) { if (job === 'img') P.p = null; else warn(T('alreadySmall'), true); }   // una imagen igual baja de peso aunque ya esté por debajo del máximo
  }
  if (it.kind !== 'img' && tb < 60 * KiB) warn(T('tooLowGif'), true);
  if (avifNo(it)) warn(T('avifNo'), true);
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
  $('sEl').textContent = el >= 1 ? T('elapsed', { d: t(el) }) : '';
  $('sLeft').textContent = p > 0.02 && el > 3 ? T('left', { d: t(el * (1 - p) / p) }) : T('calculatingShort');
  $('sSpd').textContent = /\d/.test(spd) ? T(gifJob(it) ? 'attempt' : 'speed', { v: spd }) : '';
  document.title = Math.floor(pct) + ' % · Kuma';
  const li = document.querySelector(`.qi[data-id="${it.id}"]`);
  if (li) { const bar = li.querySelector('.qbar i'); if (bar) bar.style.width = pct.toFixed(1) + '%'; const m = li.querySelector('.meta'); if (m) m.innerHTML = statusText(it); }
}

// un error con explicación propia (se muestra tal cual)
const say = m => Object.assign(new Error(m), { own: true });
async function run() {
  if (busy) return;
  plPause();
  let todo = items.filter(readyX);
  if (goal === 'sticker') todo = sel && (readyX(sel) || redoX(sel)) ? [sel] : [];   // de a un sticker: el de la casilla elegida
  else if (!todo.length) todo = items.filter(redoX);
  if (!todo.length) return;
  // varios archivos que dan un solo resultado: unir videos o juntar imágenes en un PDF
  const pdfMode = pdfOn();
  let mergeList = mergeOn() ? todo.filter(x => x.kind === 'video') : pdfMode ? todo.filter(x => x.kind === 'img') : [];
  if (mergeList.length < 2) mergeList = [];
  todo = todo.filter(x => !mergeList.includes(x));
  const jobsN = todo.length + (mergeList.length ? 1 : 0);
  // dónde guardar: un video → "Guardar como"; varios resultados → una carpeta
  let sink = {};
  if (goal !== 'sticker') try {
    const j0 = todo[0] && jobOf(todo[0]);
    const one = jobsN === 1 && ((mergeList.length && !pdfMode) || (todo[0] && todo[0].kind === 'video' && (j0 === 'compress' || j0 === 'vconv')));
    if (one && window.showSaveFilePicker) {
      const F = mergeList.length ? VFMT.mp4 : j0 === 'vconv' ? VFMT[opt.cv.video] : boxOf(ctxOf(todo[0]));
      const name = mergeList.length ? T('mergedName') + '.mp4' : j0 === 'vconv' ? convName(todo[0], F.ext) : outName(todo[0], T(goal === 'edit' ? 'sufEdited' : 'sufCompressed'), F.ext);
      sink.handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: T('videoFile'), accept: { [F.mime]: ['.' + F.ext] } }] });
    } else if (jobsN > 1 && window.showDirectoryPicker) {
      sink.dir = await window.showDirectoryPicker({ id: 'compresor', mode: 'readwrite' });
    }
  } catch (e) { if (e && e.name === 'AbortError') return; sink = {}; }
  for (const x of [...mergeList, ...todo]) if (!readyX(x)) { freeOut(x.out); x.out = null; x.err = ''; x.st = 'ready'; }   // se repite con las opciones de ahora
  busy = true; cancelled = false;
  hideResult();
  $('cancel').disabled = false; $('cancel').textContent = T('cancel');
  try { wake = await navigator.wakeLock?.request('screen'); } catch (e) {}
  const t0 = performance.now();
  let okN = 0, inBytes = 0, outBytes = 0, errs = 0, lastOut = null; const made = [];
  const autoSave = out => { if (out.url && !out.saved && !sink.dir && !sink.handle) { const a = document.createElement('a'); a.href = out.url; a.download = out.name; document.body.appendChild(a); a.click(); a.remove(); } };
  try {
    if (mergeList.length) {
      const it = mergeList[0], inSize = mergeList.reduce((a, x) => a + x.file.size, 0);
      mergeList.forEach(x => { x.st = 'work'; x.pct = 0; x.err = ''; });
      $('fileN').textContent = T(pdfMode ? 'pdfFiles' : 'mergeFiles', { n: mergeList.length });
      render(); prog(it, 0, 0, '—');
      try {
        const out = pdfMode ? await runPdf(mergeList, sink) : await runMerge(mergeList, sink);
        it.out = out; it.st = 'done'; mergeList.slice(1).forEach(x => { x.st = 'merged'; x.mergedName = out.name; });
        made.push(it); okN++; inBytes += inSize; outBytes += out.size; lastOut = it; autoSave(out); addHist(out.name, pdfMode ? 'pdf' : 'merge', inSize, out.size);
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
      try {
        const job = jobOf(it);
        const out = job === 'stk' ? await runSticker(it) : job === 'vup' ? await runVideoUp(it, sink) : job === 'gifup' ? await runGifUp(it, sink) : gifJob(it) ? await runGif(it, sink) : job === 'audio' || job === 'acomp' ? await runAudio(it, sink) : job === 'frames' ? await runFrames(it, sink) : ['bg', 'up', 'img', 'iconv', 'iedit'].includes(job) ? await runImg(it, sink) : job === 'vconv' ? await runConv(it, sink) : job === 'gconv' ? await runGifVideo(it, sink) : await runVideo(it, sink);
        if (job === 'stk' && !out.stk.ok) { freeOut(out); throw say(T('stkTooBig')); }
        it.out = out; it.st = 'done'; made.push(it); okN++; inBytes += it.file.size; outBytes += out.size; lastOut = it;
        if (job !== 'stk') autoSave(out); addHist(it.file.name, job === 'compress' && goal === 'edit' ? 'edit' : job, it.file.size, out.size);
      } catch (e) {
        if (cancelled) { it.st = 'cancel'; break; }
        console.error(e); errs++;
        it.st = 'error';
        it.err = e && (e.own || /browser|navegador|audio|WebGPU|modelo|model|internet/i.test(e.message)) ? e.message : T('failed', { m: (e && e.message) || e });
      }
      render();
    }
  } finally {
    busy = false;
    items.forEach(x => { if (x.st === 'work') x.st = 'cancel'; });
    try { wake && await wake.release(); } catch (e) {} wake = null;
    render();
    if (cancelled && sel && (!sel.est || sel.est.error)) refreshEstimate();   // al cancelar también se cortó el cálculo del peso
  }
  const secs = (performance.now() - t0) / 1000;
  if (okN) {
    if (goal === 'sticker') {
      // listo: se cierra este sticker y se vuelve a las casillas para hacer el siguiente
      const n = stkDone().length;
      choose(null); toast(T('stkSlotSaved', { n })); goTo(n < STK.min ? 'slotbox' : 'resSec', n < STK.min ? 'start' : 'nearest');
      notifyDone(T('notifyTitle'), T('stkSlotSaved', { n }), secs);
      return;
    }
    sum = { made, tot: items.length, n: okN, comp: made.every(isComp), a: inBytes, b: outBytes, secs, errs, stopped: cancelled, one: jobsN === 1 ? lastOut : null,
      where: sink.dir ? ['savedFolder', { f: sink.dir.name }] : sink.handle ? ['savedAs', { f: sink.handle.name }] : ['savedDownloads'] };
    renderQueue();
    if (sum.one) await openCompare(sum.one);
    renderSum(); goTo('resSec');
    notifyDone(T('notifyTitle'), $('sumTitle').textContent, secs);
  } else if (!cancelled && errs) {
    $('runerr').textContent = jobsN === 1 ? (todo[0] || mergeList[0]).err : T('allFailed'); show('runerr', true);
    notifyDone(T('notifyFail'), $('runerr').textContent, secs);
  }
}

// ---------- 3 · resultado ----------
// Lo que se puede volver a abrir: todo menos un ZIP o un PDF
const canGoOn = x => !!(x.out && x.out.file) && !/zip|pdf/.test(x.out.type);
// el resultado pasa a ser el archivo: vuelve la pregunta de qué hacer, con cualquier modo
function goOn() {
  const own = ['merge', 'frames'].includes(goal);   // estos ya salen con un nombre propio
  const files = sum.made.filter(canGoOn).map(x => {
    const f = new File([x.out.file], x.out.name, { type: x.out.type });
    f.base = own ? baseName(x.out.name) : nameOf(x); f.past = [...(x.file.past || []), x.file.name, x.out.name];
    return f;
  });
  if (!files.length) return;
  clearItems(); nav(null); addFiles(files); $('main').focus({ preventScroll: true });
}
const paintRes = () => { show('resSec', ['summary', 'compare', 'gifcmp', 'stkPack'].some(shown)); $('t3').textContent = T(goal === 'sticker' ? 's3stk' : 's3'); };
let sum = null, sums = {};   // lo que se dijo al terminar: {made, tot, n, comp, a, b, where, secs, errs, stopped, one}, y lo de los otros modos
function hideResult() { sum = null; show('summary', false); show('runerr', false); closeCompare(); }
function renderSum() {
  show('summary', !!sum);
  if (!sum) return paintRes();
  const { n, comp, a, b, one } = sum, p = Math.round((1 - b / a) * 100), less = comp && p > 0;
  $('sumTitle').textContent = T('done' + (n > 1 ? 'N' : '') + (less ? 'Less' : 'Ok'), { n, p });
  $('sumText').textContent = [less ? '' : comp ? T('notSmaller') + '.' : T(n > 1 ? 'weighsN' : 'weighs', { b: fmt(b) }), T(...sum.where), sum.secs >= 5 ? T('tookTime', { d: t(sum.secs) }) + '.' : '', sum.errs ? T('someFailed', { n: sum.errs }) : '', sum.stopped ? T('stoppedRest') : ''].filter(Boolean).join(' ');
  show('sumBars', comp);
  if (comp) { $('sumA').textContent = fmt(a); $('sumB').textContent = fmt(b); $('sumFill').style.width = Math.max(2, Math.min(100, b / a * 100)) + '%'; }
  const o = one && one.out, get = o && o.url && !o.saved;
  setHTML($('sumBtns'), (get ? `<a class="go" href="${esc(o.url)}" download="${esc(o.name)}">${T('download')}</a>` : '') + (sum.made.some(canGoOn) ? `<button class="${get ? 'ghost' : 'go'}" data-sum="on">${T('goOn')}</button>` : '') + (o && o.share ? `<button class="ghost" data-sum="share">${T('share')}</button>` : '') + `<button class="ghost" data-sum="new">${T('another')}</button>`);
  paintRes();
}
$('sumBtns').addEventListener('click', e => {
  const b = e.target.closest('[data-sum]'); if (!b || !sum) return;
  if (b.dataset.sum === 'share') return shareOut(sum.one);
  if (b.dataset.sum === 'on') return goOn();
  clearItems(); scrollTo(0, 0); $('main').focus({ preventScroll: true });
});

// ----- antes y después: en video e imágenes, una línea que se arrastra; en GIFs y recortes de fondo, uno al lado del otro -----
let cmp = null, cmpGen = 0, cmpIt = null;
function closeCompare() {
  cmpGen++; cmpIt = null;
  show('compare', false); $('compare').dataset.id = '';
  const v = $('cmpVideo'); v.pause(); v.removeAttribute('src'); v.load();
  if (cmp) { try { cmp.inA.dispose(); cmp.inB.dispose(); } catch (e) {} cmp = null; }
  show('gifcmp', false); paintRes();
}
function sideBySide(it) {
  cmpIt = it; show('gifcmp', true); paintRes();
  $('gifcmp').classList.toggle('checker', ['bg', 'gifbg'].includes(jobOf(it)) || !!it.info.alpha);
  const solo = it.kind === 'video';   // una foto o un GIF sacado de un video no se compara con nada
  show('figA', !solo); $('gifcmp').classList.toggle('solo', solo);
  if (!solo) { $('imgA').src = it.view || it.thumb; $('capA').textContent = `${T('original')} · ${fmt(it.file.size)}`; }
  $('imgB').src = it.out.url; $('capB').textContent = `${resLbl(it)} · ${fmt(it.out.size)}`;
}
function openCompare(it) {
  closeCompare();
  if (!it.out) return;
  if (it.kind === 'img' && it.out.img && it.info.bmp && ['up', 'img', 'iconv'].includes(jobOf(it))) return slideImg(it).catch(e => { console.warn(e); show('compare', false); sideBySide(it); });
  if (it.out.gif || it.out.img) return sideBySide(it);
  if (it.out.cmp) return slideVideo(it);
}
function cmpHead(it, video) {
  cmpIt = it; $('compare').dataset.id = it.id;
  $('cmpTitle').textContent = T('cmpTitle'); $('cmpWrap').querySelector('.tag.r').textContent = resLbl(it);
  $('cmpWrap').classList.remove('zoom'); $('cmpZoom').setAttribute('aria-pressed', 'false'); setSplit(50);
  for (const id of ['cmpT', 'cmpTime', 'cmpVideo']) show(id, video);
  show('cmpNoPlay', false); show('compare', true); paintRes();
}
async function slideImg(it) {
  const g = ++cmpGen, X = ctxOf(it), b = await createImageBitmap(it.out.file), k = Math.min(1, 2400 / Math.max(b.width, b.height)), W = Math.round(b.width * k), H = Math.round(b.height * k);
  if (g !== cmpGen) return b.close();
  for (const [id, draw] of [['cA', x => x.drawImage(it.info.bmp, X.crop ? X.crop.x : 0, X.crop ? X.crop.y : 0, X.w, X.h, 0, 0, W, H)], ['cB', x => x.drawImage(b, 0, 0, W, H)]]) {
    const c = $(id); c.width = W; c.height = H;
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.fillStyle = '#d5f4e7'; x.fillRect(0, 0, W, H); draw(x);
  }
  b.close(); cmpHead(it, false);
}
async function slideVideo(it) {
  cmpHead(it, true);
  const v = $('cmpVideo');
  v.onerror = () => { show('cmpVideo', false); show('cmpNoPlay', true); };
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
const splitFromEvent = e => { const w = $('cmpWrap'), r = $('cB').getBoundingClientRect(); setSplit((e.clientX - r.left) / r.width * 100); };
$('cmpWrap').addEventListener('pointerdown', e => { dragging = true; $('cmpWrap').setPointerCapture(e.pointerId); splitFromEvent(e); });
$('cmpWrap').addEventListener('pointermove', e => { if (dragging) splitFromEvent(e); });
for (const ev of ['pointerup', 'pointercancel']) $('cmpWrap').addEventListener(ev, () => { dragging = false; });
$('cmpZoom').addEventListener('click', () => { const z = $('cmpWrap').classList.toggle('zoom'); $('cmpZoom').setAttribute('aria-pressed', z); });

// ---------- idioma ----------
document.addEventListener('langchange', () => { render(); renderHist(); renderSum(); if (cmpIt && shown('compare')) { $('cmpTitle').textContent = T('cmpTitle'); $('cmpWrap').querySelector('.tag.r').textContent = resLbl(cmpIt); } });

// ---------- vista previa y recortar zona ----------
const ASPECTS = [['free', 0], ['16:9', 16 / 9], ['9:16', 9 / 16], ['1:1', 1], ['4:3', 4 / 3], ['4:5', 0.8]];
let cropAsp = 0, cropGen = 0, cropDrag = null, cropTimer = null;
const cropOK = it => !!it && !it.restored && !!it.info && cropOn(it) && !(it.kind === 'video' && mergeOn());
const cropOpen = () => shown('cropBody');
function renderCrop() {
  const it = sel, on = cropOK(it);
  show('cropbox', on);
  if (!on) return;
  const open = cropOpen(), mv = it.kind === 'video' || it.kind === 'gif';
  setHTML($('cropHelp'), T(mv ? 'cropHelpMv' : 'cropHelp')); $('cropAll').textContent = mv ? T(it.kind === 'gif' ? 'cropAllG' : 'cropAllV') : '';
  $('cropToggle').textContent = open ? T('cropDone') : it.crop ? T('cropEdit') : T('cropOpen');
  $('cropToggle').setAttribute('aria-expanded', open);
  $('cropToggle').disabled = busy;
  $('cropSum').textContent = it.crop ? wh({ ...it.crop, rot: rotOf(it) }).map(Math.round).join('×') : '';
  setHTML($('cropAsp'), ASPECTS.map(([k, v]) => `<button class="chip" data-r="${v}">${k === 'free' ? esc(T('cropFree')) : k}</button>`).join(''));
  for (const b of $('cropAsp').children) b.setAttribute('aria-pressed', +b.dataset.r === cropAsp);
  show('cropAuto', it.kind !== 'img'); show('cropReset', !!it.crop);
}
const stageOK = it => !!it && !!it.info && !!jobOf(it) && it.kind !== 'audio' && !(shown('selbox') && selOpen()) && !(it.kind === 'video' && mergeOn());
function renderStage() {
  const it = sel, on = stageOK(it), crop = on && cropOK(it) && cropOpen(), src = !on ? '' : stagePic(it);
  show('stage', on); renderSpin(on);
  if (on) {
    const done = isStk(it) && src, rot = done ? 0 : rotOf(it), q = rot % 180, ar = done ? 1 : q ? it.info.h / it.info.w : it.info.w / it.info.h, s = $('spin').style;
    $('cropStage').style.setProperty('--ar', ar.toFixed(4)); $('cropStage').classList.toggle('q', !!q);
    s.width = q ? 100 / ar + '%' : ''; s.height = q ? 100 * ar + '%' : ''; s.setProperty('--turn', (rot ? it.turn : 0) + 'deg');
    $('cropStage').classList.toggle('on', crop); $('cropStage').classList.toggle('can', plCan(it) && !(isStk(it) && src) && !crop && !busy);
    show('prevImg', !!src); show('cropCv', !src); show('cropRect', crop || (!!it.crop && cropOK(it) && !(isStk(it) && src)));
    if (src && $('prevImg').getAttribute('src') !== src) $('prevImg').src = src;
    placeCropRect();
  }
  renderPlayer();
}
// un GIF se ve en movimiento, y un sticker terminado se ve como quedó
const stagePic = it => isStk(it) && !plOn(it) && !(cropOK(it) && cropOpen()) ? it.out.url : it.kind === 'gif' && !plOn(it) ? it.thumb : '';
function placeCropRect() {
  const it = sel; if (!it || !it.info) return;
  const W = it.info.w, H = it.info.h, r = (cropOK(it) && it.crop) || { x: 0, y: 0, w: W, h: H }, st = $('cropRect').style, box = $('cropStage').style;
  st.left = r.x / W * 100 + '%'; st.top = r.y / H * 100 + '%'; st.width = r.w / W * 100 + '%'; st.height = r.h / H * 100 + '%';
  box.setProperty('--x0', st.left); box.setProperty('--y0', st.top); box.setProperty('--x1', (r.x + r.w) / W * 100 + '%'); box.setProperty('--y1', (r.y + r.h) / H * 100 + '%');
}
// ---- girar: se ve al momento ----
const canSpin = it => !!it && !!it.info && !it.restored && rotOn(it) && stageOK(it);
function renderSpin(on) {
  const it = sel, ok = on && canSpin(it); show('spinBox', ok); if (!ok) return;
  $('spinL').disabled = $('spinR').disabled = $('spinAll').disabled = busy;
  show('spinAll', items.some(x => x !== it && x.info && !x.restored && rotOn(x) && rotOf(x) !== rotOf(it)));
}
let spinT = null;
function spin(d) {
  const it = sel; if (busy || !canSpin(it)) return;
  // turn: la vuelta que se ve (sigue de largo para no girar al revés); rot: el ángulo que se guarda
  it.turn = (it.rot ? it.turn : 0) + d; it.rot = ((it.turn % 360) + 360) % 360; if (!it.rot) it.turn = 0;
  const a = cropAsp && 1 / cropAsp; cropAsp = ASPECTS.map(x => x[1]).find(v => Math.abs(v - a) < 1e-6) || 0;   // 16:9 girado es 9:16
  $('spin').classList.add('go'); clearTimeout(spinT); spinT = setTimeout(() => $('spin').classList.remove('go'), 260);
  render();
}
$('spinL').addEventListener('click', () => spin(-90)); $('spinR').addEventListener('click', () => spin(90));
$('spinAll').addEventListener('click', () => { const it = sel; for (const x of items) if (x.info && !x.restored && rotOn(x)) { x.rot = rotOf(it); x.turn = it.turn || 0; } render(); });
let stageSig = '';
const stageK = it => Math.min(1, 1100 / Math.max(it.info.w, it.info.h));
const stageKey = it => it.id + '|' + (it.kind === 'video' ? posOf(it) : 0);
// el cuadro quieto que se ve hasta que se toca el reproductor
async function drawStage() {
  const it = sel;
  if (!stageOK(it) || stagePic(it)) { stageSig = ''; return; }
  // elegir un momento: se tiene que ver justo el cuadro que se va a guardar
  if (oneOf(it) && PL.it === it && !PL.on && !busy) plSeek(posOf(it));
  if (it.kind === 'gif') {   // con las herramientas abiertas, el GIF se mueve en el lienzo: así se puede pausar y cortar
    stageSig = ''; if (PL.it !== it && !busy) { if (it.pos === undefined && SMOOTH === 'smooth' && !oneOf(it)) plPlay(); else plSeek(posOf(it)); }
    return;
  }
  const sig = stageKey(it);
  if (PL.it === it || sig === stageSig) return;
  const g = ++cropGen;
  let img = null;
  try {
    if (it.kind === 'img') img = it.info.bmp;
    else {
      const input = mkInput(it.file);
      try {
        const fr = await new M.CanvasSink(await input.getPrimaryVideoTrack(), { width: Math.max(2, Math.round(it.info.w * stageK(it))), poolSize: 1 }).getCanvas(Math.max(0, posOf(it) >= rangeOf(it).b ? rangeOf(it).b - frameLen(it) / 2 : posOf(it)));
        if (fr) { img = document.createElement('canvas'); img.width = fr.canvas.width; img.height = fr.canvas.height; img.getContext('2d').drawImage(fr.canvas, 0, 0); }
      } finally { try { input.dispose(); } catch (e) {} }
    }
    if (g !== cropGen || !img || sel !== it || PL.it === it) return;
    softPaint(it, img); stageSig = sig;
  } catch (e) { console.warn(e); }
}
// tocar el video o el GIF (o el botón grande) lo reproduce o lo pausa
$('cropStage').addEventListener('click', () => {
  if (!shown('stage') || !plCan(sel) || (isStk(sel) && !plOn(sel)) || cropping()) return;
  const gif = sel.kind === 'gif', first = !plOn(sel) || (gif ? !sel.held : sel.pos === undefined); if (gif) sel.held = true;   // el GIF pasa de verse como imagen a tener sus controles
  plToggle(); if (first) seeStage();
});
$('cropToggle').addEventListener('click', () => { openTool(cropOpen() ? '' : 'cropBody'); if (cropOpen()) seeStage(); });
$('cropReset').addEventListener('click', () => { if (!sel || busy) return; sel.crop = null; cropAsp = 0; commitCrop(); });
$('cropAsp').addEventListener('click', e => {
  const b = e.target.closest('.chip'), it = sel; if (!b || !it || !it.info || busy) return;
  cropAsp = +b.dataset.r;
  if (cropAsp) {
    const W = it.info.w, H = it.info.h, r = it.crop || { x: 0, y: 0, w: W, h: H }, asp = aspOf(it);
    const w = Math.min(W, H * asp), h = w / asp;
    const cx = Math.max(w / 2, Math.min(W - w / 2, r.x + r.w / 2)), cy = Math.max(h / 2, Math.min(H - h / 2, r.y + r.h / 2));
    it.crop = { x: cx - w / 2, y: cy - h / 2, w, h };
  }
  commitCrop();
});
$('cropAuto').addEventListener('click', async () => {
  const it = sel; if (!it || !it.info || busy) return;
  $('cropAuto').disabled = true;
  try { const r = await detectBorders(it); if (r) { it.crop = r; cropAsp = 0; commitCrop(); } else toast(T('cropNoBorders')); }
  catch (e) { console.warn(e); } finally { $('cropAuto').disabled = false; }
});
const aspOf = it => cropAsp && rotOf(it) % 180 ? 1 / cropAsp : cropAsp;
const cropPt = e => {
  const b = $('cropStage').getBoundingClientRect(), it = sel, u = Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)), v = Math.max(0, Math.min(1, (e.clientY - b.top) / b.height));
  const [x, y] = { 0: [u, v], 90: [v, 1 - u], 180: [1 - u, 1 - v], 270: [1 - v, u] }[rotOf(it)];
  return { x: x * it.info.w, y: y * it.info.h };
};
$('cropStage').addEventListener('pointerdown', e => {
  const it = sel; if (!it || !it.info || busy || !cropOK(it) || !cropOpen()) return;
  const p = cropPt(e), r = it.crop || { x: 0, y: 0, w: it.info.w, h: it.info.h };
  const mode = e.target.dataset.h || (e.target === $('cropRect') && it.crop ? 'move' : 'new');
  cropDrag = { mode, p0: p, r0: mode === 'new' ? { x: p.x, y: p.y, w: 0, h: 0 } : { ...r }, old: it.crop, x: e.clientX, y: e.clientY, tap: true };
  $('cropStage').setPointerCapture(e.pointerId); e.preventDefault();
});
$('cropStage').addEventListener('pointermove', e => {
  const d = cropDrag; if (!d || !sel) return;
  if (d.tap && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;   // todavía puede ser un toque
  d.tap = false; sel.crop = dragRect(d, cropPt(e), sel.info.w, sel.info.h); placeCropRect();
});
const endDrag = e => {
  if (!cropDrag || !sel) return;
  const d = cropDrag; cropDrag = null;
  if (d.tap) { if (['new', 'move'].includes(d.mode) && e.type === 'pointerup' && plOn(sel)) plToggle(); if (d.owe) refreshEstimate(); return; }   // un toque sin arrastrar: play o pausa
  if (d.mode === 'new' && (!sel.crop || sel.crop.w < 8 || sel.crop.h < 8)) sel.crop = d.old;
  commitCrop();
};
$('cropStage').addEventListener('pointerup', endDrag);
$('cropStage').addEventListener('pointercancel', endDrag);
function dragRect(d, p, W, H) {
  const r = d.r0, asp = aspOf(sel);
  if (d.mode === 'move') return { x: Math.max(0, Math.min(W - r.w, r.x + p.x - d.p0.x)), y: Math.max(0, Math.min(H - r.h, r.y + p.y - d.p0.y)), w: r.w, h: r.h };
  let fx, fy;   // esquina que queda fija
  if (d.mode === 'new') { fx = d.p0.x; fy = d.p0.y; } else { fx = d.mode.includes('w') ? r.x + r.w : r.x; fy = d.mode.includes('n') ? r.y + r.h : r.y; }
  const sx = p.x >= fx ? 1 : -1, sy = p.y >= fy ? 1 : -1, maxW = sx > 0 ? W - fx : fx, maxH = sy > 0 ? H - fy : fy;
  let w = Math.min(Math.abs(p.x - fx), maxW), h = Math.min(Math.abs(p.y - fy), maxH);
  if (asp) { if (w / Math.max(h, 1e-6) > asp) w = h * asp; else h = w / asp; if (w > maxW) { w = maxW; h = w / asp; } if (h > maxH) { h = maxH; w = h * asp; } }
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
    const I = ctxOf(it).info;
    for (const i of [0, I.n >> 1]) { const { image } = await I.dec.decode({ frameIndex: i }); const c = new OffscreenCanvas(w, h); c.getContext('2d').drawImage(image, 0, 0, w, h); image.close(); shots.push(c); }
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
  const aRate = VM() === 's' ? 96000 : 160000, afx = $('afx').value;
  let d, bitrate;
  if (VM() === 's') {
    const tot = list.reduce((a, it) => a + it.file.size, 0), tb = opt.vt.u === '%' ? tot * opt.vt.v / 100 : opt.vt.v * (opt.vt.u === 'MB' ? MiB : KiB);
    const vbps = Math.max(80000, tb * 0.93 * 8 / totalOut - (audioOn ? aRate : 0)), cands = resCandidates(first);
    let sh = cands[cands.length - 1];
    for (const s0 of cands) { const dd = dimsFor(first, s0); if (vbps / (dd.W * dd.H * fps) >= 0.06) { sh = s0; break; } }
    d = dimsFor(first, sh); bitrate = Math.round(vbps);
  } else {
    d = dimsFor(first, resCandidates(first)[0]);
    bitrate = k.quant ? new M.Quality({ quantizer: QP[k.codec][QL()] }) : fallbackBitrate(first, d, QL());
  }
  const [W, H] = first.rot % 180 ? [d.H, d.W] : [d.W, d.H], name = T('mergedName') + '.mp4', SR = 48000;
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
        const cs = new M.CanvasSink(vt, { width: W, height: H, fit: 'contain', ...sinkTurn(X, vt), poolSize: 2 });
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
// Lee un zip (.wastickers): guardado sin comprimir o con "deflate"
async function readZip(buf) {
  const u = new Uint8Array(buf), dv = new DataView(buf), out = [];
  let e = -1; for (let i = u.length - 22; i >= Math.max(0, u.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('zip');
  const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
  const td = new TextDecoder();
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csz = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = td.decode(u.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + xl + cl;
    if (name.endsWith('/')) continue;
    const ds = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), raw = u.subarray(ds, ds + csz);
    let data;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    else continue;
    out.push({ name: name.split('/').pop(), data });
  }
  return out;
}
async function writeOut(it, sink, blob, name, type) {
  const s = await openSink(sink, name, type);
  if (s) { await s.w.write(blob); await s.w.close(); }
  return finishOut(it, s, { buffer: blob }, name, type);
}
async function runFrames(it, sink) {
  const t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
  const X = ctxOf(it), mode = $('frMode').value, f = $('frFmt').value, type = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[f], base = nameOf(it);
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
      cx.fillStyle = '#fff'; cx.font = '800 22px Nunito, sans-serif'; cx.fillText(it.file.name.slice(0, 100), pad * 2, 30);
      cx.fillStyle = '#bbb'; cx.font = '16px Nunito, sans-serif'; cx.fillText(`${t(X.dur)} · ${X.w}×${X.h} · ${fmt(it.file.size)}`, pad * 2, 54);
      const times = Array.from({ length: n }, (_, i) => X.a + (i + 0.5) * X.dur / n);
      const sk = new M.CanvasSink(v, { width: tw, height: th, fit: 'fill', crop, poolSize: 2 });
      let i = 0;
      for await (const fr of sk.canvasesAtTimestamps(times)) {
        if (cancelled) throw new Error('cancelado');
        const x = pad + (i % cols) * (tw + pad), y = head + Math.floor(i / cols) * (th + pad);
        if (fr) cx.drawImage(fr.canvas, x, y, tw, th);
        const lbl = t(times[i]); cx.font = '800 15px Nunito, sans-serif'; const lw = cx.measureText(lbl).width + 12;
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
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' };
// AVIF: q de 0 (idéntica) a 255. En un celular, una foto enorme se achica un poco para que entre en la memoria
const AVIF_MAX = phone ? (navigator.deviceMemory >= 8 ? 24e6 : 12e6) : 48e6;
async function toAvif(c, q, alpha) {
  if (canAvif === false) throw say(T('avifNo'));
  const k = Math.min(1, Math.sqrt(AVIF_MAX / (c.width * c.height)), 16384 / Math.max(c.width, c.height));
  try { return await (await loadAvif()).still(k < 1 ? shrink(c, Math.round(c.width * k), Math.round(c.height * k)) : c, q, alpha); }
  catch (e) { console.error(e); throw say(T('avifNo')); }
}
// una foto que ya está en un formato que se puede crear sale en ese mismo formato
const keepFmt = (it, list, other) => { const f = (it.info.fmt || '').toLowerCase(); return list.includes(f) && (f !== 'avif' || canAvif !== false) ? f : other; };
const fillColor = () => { const v = $('bgFill').value; return v === 'none' ? null : v === 'custom' ? $('bgColor').value : v; };
function cropCanvas(src, X) {
  const c = new OffscreenCanvas(X.w, X.h), r = X.crop || { x: 0, y: 0, w: X.w, h: X.h };
  c.getContext('2d').drawImage(src, r.x, r.y, r.w, r.h, 0, 0, X.w, X.h);
  return c;
}
// Límites para la IA: en un celular la memoria alcanza para mucho menos que en una PC
// (una foto de 50 MP ocupa 200 MB por copia; con 3 o 4 copias, un celular de 4 GB se queda sin memoria y se cuelga)
const MEM = navigator.deviceMemory || (phone ? 4 : 8);
// en el celular la IA usa el procesador (más lento, con descansos): se procesa como máximo ~1 megapíxel de la original
// en un celular potente (o con el modo rápido) se procesa mucho más
const UPM = () => !phone ? { side: 8192, px: 40e6, inPx: Infinity } : aiTier && aiTier.fast ? { side: 6144, px: 24e6, inPx: MEM >= 8 ? 4e6 : 2.5e6 } : { side: 4096, px: 16e6, inPx: MEM >= 8 ? 1.5e6 : 1e6 };
const BG_MAX = phone ? (MEM >= 6 ? 16e6 : 12e6) : 60e6;
// Medidas de entrada para que el resultado de "Mejorar calidad" no pase del límite
function upIn(w, h, sc) { const U = UPM(), k = Math.min(1, U.side / (Math.max(w, h) * sc), Math.sqrt(U.px / (w * h * sc * sc)), Math.sqrt(U.inPx / (w * h))); return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)), k }; }
function shrink(src, W2, H2) { const c2 = new OffscreenCanvas(W2, H2), cx2 = c2.getContext('2d'); cx2.imageSmoothingQuality = 'high'; cx2.drawImage(src, 0, 0, W2, H2); return c2; }
// ---- mejorar calidad de videos y GIFs: cada cuadro con la misma IA que las fotos ----
// El resultado se limita (Full HD en PC, 720p en celulares; GIFs más chicos), si no tardaría horas y no cabría en la memoria.
function mvUp(it) {
  const X = ctxOf(it), sc = +$('upScale').value, gif = it.kind === 'gif';
  const strong = !phone || (aiTier && aiTier.fast);
  const maxSide = gif ? (strong ? 960 : 640) : (strong ? 1920 : 1280), maxPx = gif ? (strong ? 960 * 540 : 640 * 360) : (strong ? 1920 * 1080 : 1280 * 720);
  const k = Math.min(1, maxSide / (Math.max(X.w, X.h) * sc), Math.sqrt(maxPx / (X.w * X.h * sc * sc)));
  const even = v => Math.max(2, 2 * Math.round(v / 2));
  const w = even(X.w * k), h = even(X.h * k);
  return { sc, k, w, h, ow: w * sc, oh: h * sc, fps: gif ? 0 : Math.min(30, Math.round(X.info.fps) || 30) };
}
async function runVideoUp(it, sink) {
  const t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
  const X = ctxOf(it), L = mvUp(it), ai = await loadAI(), name = outName(it, T('sufUp', { s: L.sc }), 'mp4');
  phase(T('aiDownloading', { p: 0 }));
  await ai.upModel(p => phase(p < 1 ? T('aiDownloading', { p: Math.round(p * 100) }) : T('mvUpWorking')));
  const total = Math.max(1, Math.round(X.dur * L.fps));
  const fc = new OffscreenCanvas(L.w, L.h), fx = fc.getContext('2d'); fx.imageSmoothingQuality = 'high';
  let done = 0;
  const s = await openSink(sink, name, 'video/mp4'), input = mkInput(it.file);
  const target = s ? new M.StreamTarget(s.w, { chunked: true }) : new M.BufferTarget();
  const output = new M.Output({ format: new M.Mp4OutputFormat(s ? {} : { fastStart: 'in-memory' }), target });
  try {
    const video = { codec: 'avc', forceTranscode: true, width: L.w, height: L.h, fit: 'fill', frameRate: L.fps, bitrate: M.QUALITY_VERY_HIGH, keyFrameInterval: 2,
      processedWidth: L.ow, processedHeight: L.oh,
      process: async smp => {
        if (cancelled) throw new Error('cancelado');
        fx.clearRect(0, 0, L.w, L.h); smp.draw(fx, 0, 0, L.w, L.h);
        const out = await ai.upscale(fc, L.w, L.h, null, () => cancelled, L.sc);
        done++; phase(T('mvUpFrame', { i: done, n: total })); prog(it, Math.min(0.99, done / total), el(), done + '/' + total);
        return out;
      } };
    if (X.crop) video.crop = cropOpt(X.crop);
    conv = await M.Conversion.init({ input, output, ...trimOpt(X), video, audio: {} });
    if (!conv.isValid) throw new Error(T('cantConvert') + ' (' + conv.discardedTracks.map(d => d.reason).join(', ') + ')');
    await conv.execute();
  } catch (e) {
    if (s) { try { await s.w.abort?.(); } catch (x) {} }
    throw e;
  } finally { conv = null; try { input.dispose(); } catch (e) {} }
  if (cancelled) throw new Error('cancelado');
  const out = await finishOut(it, s, target, name, 'video/mp4');
  out.note = T('mvUpNote', { w: L.ow, h: L.oh, n: done, d: t(el()) }) + (L.k < 1 ? ' ' + T('mvUpReduced', { w: L.w, h: L.h }) : '');
  out.cmp = true;
  return out;
}
async function runGifUp(it, sink) {
  const t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
  const X = ctxOf(it), L = mvUp(it), ai = await loadAI(), base = gifSrcFromDecoder(X.info, X.crop, 1), fk = animFmt(it), name = outName(it, T('sufUp', { s: L.sc }), fk);
  await ai.upModel(p => phase(p < 1 ? T('aiDownloading', { p: Math.round(p * 100) }) : T('mvUpWorking')));
  const fc = new OffscreenCanvas(L.w, L.h), fx = fc.getContext('2d'), frames = [];
  let src;
  try {
    for (let i = 0; i < base.n; i++) {
      if (cancelled) throw new Error('cancelado');
      await base.draw(i, fx, L.w, L.h);
      const up = await ai.upscale(fc, L.w, L.h, null, () => cancelled, L.sc, it.info.alpha);
      frames.push(await createImageBitmap(up));
      phase(T('mvUpFrame', { i: i + 1, n: base.n })); prog(it, (i + 1) / base.n * 0.8, el(), (i + 1) + '/' + base.n);
    }
    src = { ...base, w: L.ow, h: L.oh, draw: async (i, cx, W, H) => { cx.clearRect(0, 0, W, H); cx.drawImage(frames[i], 0, 0, W, H); } };
    phase(T('gifMaking'));
    const pg = p => prog(it, 0.8 + 0.2 * p, el(), '—');
    const r = fk === 'gif' ? await gifEncode(src, { scale: 1, step: 1, colors: 256, tol: 0 }, outFrames(src, 1), (j, N) => pg(j / N)) : await animMake(src, fk, Infinity, 1, true, pg);
    const out = await writeOut(it, sink, r.blob || new Blob([r.bytes], { type: 'image/gif' }), name, IMG_MIME[fk]);
    out.note = T('mvUpNote', { w: r.W, h: r.H, n: base.n, d: t(el()) }) + (L.k < 1 ? ' ' + T('mvUpReduced', { w: L.w, h: L.h }) : '');
    out.gif = true;
    return out;
  } finally { frames.forEach(f => f.close()); }
}

async function runImg(it, sink) {
  const t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
  const X = ctxOf(it), job = jobOf(it);
  // para la IA sin recorte se usa la imagen tal cual (una copia menos en memoria)
  let src = (job === 'bg' || job === 'up') && it.kind === 'img' && !X.crop ? it.info.bmp : cropCanvas(it.kind === 'gif' ? await gifStill(it) : it.info.bmp, X), w = X.w, h = X.h, blob, name, type, note;
  if (job === 'iconv' || job === 'iedit') {
    phase(T('imgWorking'));
    const k = job === 'iedit' ? editFmt(it) : opt.cv[it.kind];
    if (job === 'iedit') src = rotateCanvas(src, X.rot);
    prog(it, 0.2, el(), '—');
    blob = await encodeImage(src, k, it.info.alpha);
    type = IMG_MIME[k]; name = job === 'iedit' ? convName(it, k, T('sufEdited')) : convName(it, k);
    note = T(job === 'iedit' ? 'editImgNote' : 'convImgNote', { f: fmtUp(k), w: src.width, h: src.height, d: t(el()) }) + (k === 'ico' ? ' ' + T('icoNote') : '');
  } else if (job === 'img') {
    phase(T('imgWorking'));
    const tb = targetBytes(it), r = await imgCompress(src, w, h, tb, cmpFmt(it), p => prog(it, p, el(), '—'), it.info.alpha);
    blob = r.blob; type = r.type; name = outName(it, T('sufCompressed'), EXT[type]);
    note = T('imgNote', { w: r.W, h: r.H, f: fmtUp(EXT[type]), d: t(el()) }) + (r.q ? ' ' + T('imgQ', { q: Math.round(r.q * 100) }) : '') + (blob.size > tb ? ' ' + T('imgTooBig') : '');
  } else {
    phase(T('aiLoading'));
    const ai = job === 'bg' && hasSel(it) ? null : await loadAI();   // marcado por color no hace falta ningún modelo
    if (job === 'bg') {
      const m = bgM(), fill = fillColor();
      if (w * h > BG_MAX) { const k = Math.sqrt(BG_MAX / (w * h)); w = Math.round(w * k); h = Math.round(h * k); src = shrink(src, w, h); }
      phase(T('aiWorking'));
      const mask = hasSel(it) ? await selAlphaStill(it, src, w, h, phase) : await ai.bgMask(src, w, h, p => { phase(p < 1 ? T('aiDownloading', { p: Math.round(p * 100) }) : T('aiWorking')); prog(it, p * 0.8, el(), '—'); }, m);
      if (cancelled) throw new Error('cancelado');
      const outC = applyMask(src, w, h, mask, fill);
      const k = fill ? keepFmt(it, ['jpg', 'png', 'webp', 'avif'], 'jpg') : keepFmt(it, ['webp', 'avif'], 'png');
      type = IMG_MIME[k]; blob = await encodeImage(outC, k, !fill); name = outName(it, T('sufNoBg'), k);
      note = hasSel(it) ? T('bgNoteSel', { w, h, d: t(el()) }) : T('bgNote', { m: T(m === 'anime' ? 'bgAnime' : 'bgPhoto'), w, h, d: t(el()) });
    } else {
      const sc = +$('upScale').value, lim = upIn(w, h, sc);
      let pre = '';
      if (lim.k < 1) { src = shrink(src, lim.w, lim.h); w = lim.w; h = lim.h; pre = ' ' + T('upReduced', { w, h }); }
      phase(T('aiUpscaling'));
      const outC = await ai.upscale(src, w, h, p => prog(it, p, el(), '—'), () => cancelled, sc, it.info.alpha);
      let k = keepFmt(it, ['jpg', 'png', 'webp', 'avif'], it.info.alpha ? 'png' : 'jpg');
      if (k === 'png' && !it.info.alpha && outC.width * outC.height > 12e6) k = 'jpg';
      type = IMG_MIME[k]; blob = k === 'avif' ? await toAvif(outC, 50, it.info.alpha) : await outC.convertToBlob({ type, quality: 0.95 });
      name = outName(it, T('sufUp'), k);
      note = T('upNote', { w: outC.width, h: outC.height, s: sc, d: t(el()) }) + pre;
    }
  }
  if (cancelled) throw new Error('cancelado');
  const out = await writeOut(it, sink, blob, name, type);
  out.note = note; out.img = type !== 'application/pdf';
  return out;
}
// Busca la mejor calidad que entra en el peso; si no alcanza, achica la imagen
async function imgCompress(src, w, h, tb, fmtSel, onP, alpha) {
  const type = 'image/' + fmtSel, avif = fmtSel === 'avif';
  const cap = +$('imgMax').value; let k = cap ? Math.min(1, cap / Math.max(w, h)) : 1, n = 0, best = null;
  const enc = async (k, q) => {
    const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k)), c = new OffscreenCanvas(W, H), cx = c.getContext('2d');
    if (type === 'image/jpeg') { cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H); }
    cx.imageSmoothingQuality = 'high'; cx.drawImage(src, 0, 0, W, H);
    const blob = avif ? await toAvif(c, Math.round(55 + (0.9 - q) * 230), alpha) : await c.convertToBlob({ type, quality: q });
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
// En la animación casi siempre el mismo dibujo dura varios cuadros: se reconoce con una miniatura
function thumb(src, n = 64) { const c = new OffscreenCanvas(n, n), x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, n, n); return x.getImageData(0, 0, n, n).data; }
function alike(a, b) { let s = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > 9) return false; s += d; } return s < a.length * 1.1; }
// Aplica la máscara: fondo transparente o de un color ('#rrggbb')
function applyMask(src, w, h, alpha, bg) {
  const c = new OffscreenCanvas(w, h), cx = c.getContext('2d', { willReadFrequently: true }); cx.drawImage(src, 0, 0, w, h);
  const d = cx.getImageData(0, 0, w, h), p = d.data;
  if (!bg) for (let i = 0, q = 3; i < alpha.length; i++, q += 4) p[q] = Math.min(p[q], alpha[i]);
  else {
    const B = [1, 3, 5].map(i => parseInt(bg.slice(i, i + 2), 16));
    for (let i = 0, q = 0; i < alpha.length; i++, q += 4) { const a = alpha[i] / 255 * p[q + 3] / 255; for (let k = 0; k < 3; k++) p[q + k] = p[q + k] * a + B[k] * (1 - a); p[q + 3] = 255; }
  }
  cx.putImageData(d, 0, 0);
  return c;
}
// GIF sin fondo: se procesa cada cuadro con el modelo
async function gifSrcMasked(base, onProg, model = bgM(), fill = fillColor()) {
  const ai = await loadAI();
  const k = Math.min(1, 640 / Math.max(base.w, base.h)), W = Math.max(2, Math.round(base.w * k)), H = Math.max(2, Math.round(base.h * k));
  const c = new OffscreenCanvas(W, H), cx = c.getContext('2d', { willReadFrequently: true }), frames = [];
  phase(T('aiWorking'));
  try {
    for (let i = 0; i < base.n; i++) {
      if (cancelled) throw new Error('cancelado');
      await base.draw(i, cx, W, H);
      const mask = await ai.bgMask(c, W, H, p => { if (p < 1) phase(T('aiDownloading', { p: Math.round(p * 100) })); }, model);
      frames.push(await createImageBitmap(applyMask(c, W, H, mask, fill)));
      phase(T('gifBgFrame', { i: i + 1, n: base.n }));
      onProg((i + 1) / base.n);
    }
  } catch (e) { frames.forEach(f => f.close()); throw e; }
  return { ...base, w: W, h: H, alpha: !fill, draw: async (i, cx2, w2, h2) => { cx2.clearRect(0, 0, w2, h2); cx2.drawImage(frames[i], 0, 0, w2, h2); }, close: () => { frames.forEach(f => f.close()); base.close && base.close(); } };
}
let aiGen = 0, aiTier = null;
// avisa solo lo que importa antes de empezar: cuánto hay que descargar la primera vez y si este equipo va a tardar
async function aiNote(job) {
  const el = $('aiNote'), useSel = SEL_JOBS.includes(job) && !!sel && handMode(sel), g = ++aiGen;
  if (!(['bg', 'gifbg', 'up', 'vup', 'gifup'].includes(job) || (job === 'stk' && $('stkBg').value !== 'no')) || (useSel && selWay !== 'ia' && !selNeedsAI(sel))) return show('aiNote', false);   // por color no hace falta ningún modelo
  const model = ['up', 'vup', 'gifup'].includes(job) ? 'up' : useSel ? 'samEnc' : job === 'stk' ? $('stkBg').value : bgM();
  let cached = false, tr = null;
  try { const ai = await loadAI(); cached = await ai.isModelCached(model); tr = await ai.tier(); } catch (e) {}
  if (g !== aiGen) return;
  const changed = !!tr && (!aiTier || aiTier.fast !== tr.fast); aiTier = tr;
  if (tr && $('aiMode').value !== tr.mode) { $('aiMode').value = tr.mode; paintSegs(); }
  el.textContent = [cached ? '' : T('aiNoteDl', { s: model === 'up' ? '5 MB' : useSel ? '37 MB' : '84 MB' }), tr && !tr.gpu ? T('aiNoteSlow') : ''].filter(Boolean).join(' ');
  show('aiNote', !!el.textContent);
  if (changed) plan();
}
$('aiMode').addEventListener('change', async () => {
  const ai = await loadAI(); ai.setMode($('aiMode').value); paintSegs();
  const now = ai.resetTier(); show('aiModeNote', !now); $('aiModeNote').textContent = T('aiModeReload');
  if (now) { aiTier = null; render(); }
});

// ---------- elegir a mano qué se queda (las cuentas están en seleccion.js) ----------
// Las marcas se guardan por cuadro (imagen: 0; GIF: número de cuadro; video: milisegundo) en coordenadas 0–1 del cuadro
// completo, así sirven aunque después se recorte una zona. Lo calculado (it.sc) sale de las marcas: se puede tirar.
const SEL_JOBS = ['bg', 'gifbg', 'stk'];
let selTool = 1, selWay = 'ia', selView = null, selP = null, markId = 0;
const loadSel = () => selP || (selP = import('./seleccion.js' + VQ).catch(e => { selP = null; throw e; }));
// "A mano" es una forma más de quitar el fondo (junto a las automáticas)
const handMode = it => { const j = jobOf(it); return j === 'stk' ? $('stkBg').value === 'hand' : (j === 'bg' || j === 'gifbg') && $('bgModel').value === 'hand'; };
const selOn = it => !!it && !it.restored && SEL_JOBS.includes(jobOf(it)) && handMode(it) && !!it.info && !mergeOn();
const marksOf = (it, key) => (it.sel && it.sel.marks[key]) || [];
const hasMarks = it => !!it && !!it.sel && Object.values(it.sel.marks).some(a => a.length);
const hasSel = it => hasMarks(it) && handMode(it);
const bgM = () => $('bgModel').value === 'hand' ? 'bg' : $('bgModel').value;
const selKeys = it => hasMarks(it) ? Object.keys(it.sel.marks).filter(k => it.sel.marks[k].length).map(Number).sort((a, b) => a - b) : [];
const selMulti = it => it.kind === 'video' || (it.kind === 'gif' && it.info.n > 1);
// el modelo hace falta para las piezas y para seguir lo pintado de un cuadro a otro; con solo colores, no
const selNeedsAI = it => Object.values((it.sel || { marks: {} }).marks).flat().some(m => m.t === 'ia' || (m.t === 'pinta' && selMulti(it)));
// lo que se ve y se marca: la zona recortada (o todo el cuadro) a ≤ 1024 px
const selRect = it => ctxOf(it).crop || { x: 0, y: 0, w: it.info.w, h: it.info.h };
const selDims = it => { const r = selRect(it), k = Math.min(1, 1024 / Math.max(r.w, r.h)); return { r, W: Math.max(1, Math.round(r.w * k)), H: Math.max(1, Math.round(r.h * k)) }; };
async function selFrame(it, key) {
  const { r, W, H } = selDims(it), c = new OffscreenCanvas(W, H), cx = c.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingQuality = 'high';
  if (it.kind === 'img') cx.drawImage(it.info.bmp, r.x, r.y, r.w, r.h, 0, 0, W, H);
  else if (it.kind === 'gif') { const { image } = await it.info.dec.decode({ frameIndex: key }); cx.drawImage(image, r.x, r.y, r.w, r.h, 0, 0, W, H); image.close(); }
  else {
    const input = mkInput(it.file);
    try { const v = await input.getPrimaryVideoTrack(), sink = new M.CanvasSink(v, { width: W, height: H, fit: 'fill', crop: ctxOf(it).crop ? cropOpt(r) : undefined, poolSize: 1 }), fr = await sink.getCanvas(key / 1000); if (fr) cx.drawImage(fr.canvas, 0, 0, W, H); }
    finally { try { input.dispose(); } catch (e) {} }
  }
  return c;
}
// lo calculado de este archivo: los cuadros abiertos (keys) y las máscaras ya hechas de los demás (seen)
function selCache(it) { const r = selRect(it), geo = [r.x, r.y, r.w, r.h].join(); if (!it.sc || it.sc.geo !== geo) it.sc = { geo, keys: new Map(), seen: new Map(), revs: new Map(), B: null }; return it.sc; }
async function selKey(it, key) {
  const C = selCache(it); let K = C.keys.get(key);
  if (K) { C.keys.delete(key); C.keys.set(key, K); }   // el último que se usó, al final
  else {
    const cv = await selFrame(it, key), w = cv.width, h = cv.height;
    K = { key, cv, px: cv.getContext('2d').getImageData(0, 0, w, h).data, E: { w, h, k: 1024 / Math.max(w, h), emb: null }, done: [], st: [], q: Promise.resolve() };
    C.keys.set(key, K);
    // los cuadros que solo se miraron, y lo más pesado de los marcados, no se guardan todos
    for (const [k, o] of C.keys) if (C.keys.size > 8 && o !== K && !marksOf(it, k).length) C.keys.delete(k);
    [...C.keys.values()].slice(0, -(phone ? 2 : 5)).forEach(o => { o.E.emb = null; o.embP = null; });
  }
  return K;
}
// lo que ve el modelo en ese cuadro (es lo que tarda: se hace una vez)
const selEmb = (K, onP) => K.E.emb ? Promise.resolve() : K.embP || (K.embP = (async () => { const ai = await loadAI(); await ai.samReady(p => onP && onP(p < 1 ? T('selDl', { p: Math.round(p * 100) }) : T('selPreparing'))); onP && onP(T('selPreparing')); K.E.emb = (await ai.samEmbed(K.cv, K.E.w, K.E.h)).emb; })().finally(() => { K.embP = null; }));
// Los marcados más cercanos, antes y después, entre los que se empezaron a marcar antes que este (b: en qué orden)
const selBorn = (it, k) => { const m = marksOf(it, k)[0]; return m ? m.b : Infinity; };
const selNear = (it, key) => { const b = selBorn(it, key), o = selKeys(it).filter(k => k !== key && selBorn(it, k) < b); return [o.filter(k => k < key).pop(), o.find(k => k > key)]; };
// la versión de un cuadro marcado: cambia con sus marcas y con las de los cuadros de los que parte
function selRev(it, key, memo = new Map()) {
  if (!memo.has(key)) {
    const { revs } = selCache(it), s = [key, ...selNear(it, key).map(k => k === undefined ? '' : k + ':' + selRev(it, k, memo)), marksOf(it, key).map(m => m.id).join('.')].join('|');
    if (!revs.has(s)) revs.set(s, revs.size + 1); memo.set(key, revs.get(s));
  }
  return memo.get(key);
}
// De dónde parte un cuadro: vacío si es el primero que se marca; si no, de lo que se ve en él, que sigue a los otros
// marcados. Así una corrección cambia solo lo que se toca
async function selBase(it, K, onP) {
  const se = await loadSel(), near = selNear(it, K.key), id = near.map(k => k === undefined ? '' : k + ':' + selRev(it, k)).join('|');
  if (K.base && K.base.id === id) return K.base;
  if (id === '|') return K.base = { id, S: se.start(K.E) };
  const need = selNeedsAI(it), C = selCache(it), say = s => s && onP && onP(s), R = [];
  for (const k of near) R.push(k === undefined ? null : await selRef(it, k, need, say));
  const [A, B] = R, key = A || B, list = key.S.hues, o = C.seen.get(segId(A, B))?.get(K.key); let S;
  if (o) S = { ...se.from(K.E, o.alpha, o.w, o.h), zs: list.length ? se.hues(se.start(K.E), K.px, list, selZones(se, key.S, K.E.w, K.E.h)).zs : [] };   // ya se hizo: tal cual quedó
  else {
    if (need) { await selEmb(K, onP); K.F = K.F || se.feats(K.E, C.B); }   // en celulares lo pesado se suelta: se vuelve a sacar
    S = await selFollow(se, need ? await loadAI() : null, K.E, K.px, need ? K.F : null, A, B, null);
  }
  return K.base = { id, S: { ...S, n: 1, all: key.S.all, zs: null, hues: list.map((q, i) => ({ ...q, z: S.zs[i] })) } };
}
// La selección de un cuadro marcado. Solo se calculan las marcas nuevas: al deshacer se vuelve a la anterior, tal cual
async function selState(it, K, onP) {
  const base = await selBase(it, K, onP);
  return K.q = K.q.catch(() => {}).then(async () => {
    const se = await loadSel(), { r, W } = selDims(it), k = W / r.w, I = it.info; let S;
    if (K.st[0] !== base.S) { K.st = [base.S]; K.done = []; }
    for (;;) {
      const acts = marksOf(it, K.key); let i = 0; while (i < acts.length && K.done[i] === acts[i] && K.st[i + 1]) i++;
      K.done.length = i; K.st.length = i + 1;
      S = K.st[i]; if (i >= acts.length) return S;
      const m = acts[i]; let ai = null;
      if (m.t === 'ia') { await selEmb(K, onP); ai = await loadAI(); onP && onP(T('selWorking')); }
      S = await se.add(ai, S, { ...m, r: m.r * Math.max(I.w, I.h) * k, pts: m.pts.map(p => ({ x: (p[0] * I.w - r.x) * k, y: (p[1] * I.h - r.y) * k })) }, K.px);
      if (marksOf(it, K.key)[i] !== m) continue;   // mientras tanto se deshizo o se cambió
      K.done[i] = m; K.st[i + 1] = S; onP && onP('', S);
    }
  });
}
// Lo que sirve para llevar un cuadro marcado a los demás. B: las direcciones con las que se comparan todos
async function selRef(it, key, need, onP) {
  const se = await loadSel(), C = selCache(it), K = await selKey(it, key), S = await selState(it, K, onP);
  if (need && !K.F) { await selEmb(K, onP); if (!C.B) C.B = se.basis(K.E); K.F = se.feats(K.E, C.B); }
  if (!K.th) K.th = thumb(K.cv);
  const P = se.labels(S);
  return { t: key, K, S, F: K.F, P, w: K.base.id === '|' ? null : se.changed(P, se.labels(K.base.S)), th: K.th, rev: selRev(it, key), b: selBorn(it, key) };
}
const selZones = (se, S, w, h) => S.zs || S.hues.map(q => se.fit(q.z, S.E.w, S.E.h, w, h));
// La selección de un cuadro sin marcas: A = el marcado de antes, B = el de después, prev = el anterior ya hecho
async function selFollow(se, ai, E, px, F, A, B, prev) {
  const near = prev || A || B, key = A || B, list = key.S.hues;
  let S = F ? await se.follow(ai, E, F, [A, B, prev].filter(Boolean)) : se.start(E, key.S.all);
  if (list.length) S = se.hues(S, px, list, prev && prev.zs ? prev.zs : selZones(se, near.S || key.S, E.w, E.h));
  return S;
}
const pickRefs = (R, t) => [R.filter(r => r.t <= t + 0.6).pop() || null, R.find(r => r.t > t + 0.6) || null];
const segId = (A, B) => (A ? A.t + ':' + A.rev : '') + '|' + (B ? B.t + ':' + B.rev : '');
// Imagen fija: alfa del tamaño w×h
async function selAlphaStill(it, src, w, h, onP) {
  const se = await loadSel(), K = await selKey(it, selKeys(it)[0] || 0), S = await selState(it, K, s => s && onP && onP(s));
  const c = new OffscreenCanvas(w, h), cx = c.getContext('2d', { willReadFrequently: true }); cx.drawImage(src, 0, 0, w, h);
  return se.alpha(S, K.px, cx.getImageData(0, 0, w, h).data, w, h);
}
// GIF o video: cada cuadro sigue a los marcados. tOf(i): a qué momento (en las unidades de las marcas) corresponde el cuadro i
async function gifSrcSelected(base, it, onProg, fill, tOf) {
  const se = await loadSel(), need = selNeedsAI(it), ai = need ? await loadAI() : null, C = selCache(it), n = base.n, frames = new Array(n);
  const k = Math.min(1, 640 / Math.max(base.w, base.h)), W = Math.max(2, Math.round(base.w * k)), H = Math.max(2, Math.round(base.h * k));
  const c = new OffscreenCanvas(W, H), cx = c.getContext('2d', { willReadFrequently: true }), R = [], made = [];
  for (const key of selKeys(it)) { if (cancelled) throw new Error('cancelado'); R.push(await selRef(it, key, need, s => s && phase(s))); }
  // las máscaras de marcas que ya cambiaron no sirven
  const ok = new Set([null, ...R].flatMap((a, i) => segId(a, R[i] || null))); for (const id of [...C.seen.keys()]) if (!ok.has(id)) C.seen.delete(id);
  let done = 0;
  const one = async (i, prev) => {
    if (cancelled) throw new Error('cancelado');
    await base.draw(i, cx, W, H);
    const px = cx.getImageData(0, 0, W, H).data, th = thumb(c), t = tOf(i), [A, B] = pickRefs(R, t), id = segId(A, B), kept = C.seen.get(id) || C.seen.set(id, new Map()).get(id);
    let x = null, r = R.filter(r => alike(r.th, th)).sort((a, b) => b.b - a.b)[0], o = kept.get(Math.round(t));
    if (r) { r.zs = r.zs || selZones(se, r.S, W, H); x = { alpha: r.a || (r.a = se.alpha(r.S, r.K.px, px, W, H)), F: r.F, P: r.P, zs: r.zs }; }   // el mismo dibujo que uno marcado
    else if (o && o.w === W && o.h === H) x = o;
    else if (!(x = made.find(m => m.id === id && alike(m.th, th)))) {
      const E = { w: W, h: H, k: 1024 / Math.max(W, H), emb: null }; let F = null;
      if (need) { E.emb = (await ai.samEmbed(c, W, H)).emb; F = se.feats(E, C.B); }
      const S = await selFollow(se, ai, E, px, F, A, B, prev && prev.id === id && (prev.F || !need) ? prev : null);
      x = { alpha: se.alpha(S, px, px, W, H), F, P: S.P, zs: S.zs, th };
    }
    x = { ...x, id, th, w: W, h: H }; made.push(x); if (made.length > (phone ? 12 : 40)) made.shift();
    kept.set(Math.round(t), { alpha: x.alpha, w: W, h: H });
    frames[i] = await createImageBitmap(applyMask(c, W, H, x.alpha, fill));
    phase(T('selFrame', { i: ++done, n })); onProg(done / n);
    if (done % 8 === 0) await tick();
    return x;
  };
  try {
    // desde el primer cuadro marcado hacia adelante, y después hacia atrás
    let first = 0; while (first < n && tOf(first) < R[0].t - 0.6) first++;
    let p = null; for (let i = first; i < n; i++) p = await one(i, p);
    p = null; for (let i = first - 1; i >= 0; i--) p = await one(i, p);
  } catch (e) { frames.forEach(f => f && f.close()); throw e; }
  return { ...base, n, w: W, h: H, alpha: !fill, draw: async (i, cx2, w2, h2) => { cx2.clearRect(0, 0, w2, h2); cx2.drawImage(frames[i], 0, 0, w2, h2); }, close: () => { frames.forEach(f => f && f.close()); base.close && base.close(); } };
}

// ---- el editor ----
const selOpen = () => !$('selBody').classList.contains('hidden');
const stkFps = () => { const q = (STK_Q[stkOpt().q] || STK_Q.media).fps; return phone && !(aiTier && aiTier.fast) ? Math.min(q, 10) : q; };
// por qué cuadros se puede pasar: en un video, por los mismos que se van a usar
function selGrid(it) {
  const X = ctxOf(it), keys = selKeys(it);
  if (it.kind === 'gif') { const o = X.info.off || 0; return { n: X.info.n, at: i => i + o, of: k => k - o }; }
  if (it.kind !== 'video') return { n: 1, at: () => 0, of: () => 0 };
  const f = stkFps(), t = i => (X.a + i / f) * 1000;
  return { n: Math.max(2, Math.floor(Math.min(X.dur, STK.secs) * f)), at: i => keys.find(k => Math.abs(k - t(i)) <= 500 / f) ?? Math.round(t(i)), of: k => Math.round((k / 1000 - X.a) * f) };
}
const selLbl = it => { $('selTLbl').textContent = it.kind === 'gif' ? T('selFrameN', { i: it.selKey + 1, n: it.info.n }) : tPrec(it.selKey / 1000, 2); };
// En pantallas chicas el editor ocupa toda la pantalla; se sale con «Aceptar» o con «atrás»
const SMALL = matchMedia('(max-width:899px), (max-height:520px)');
let selCW = null;
function selFull(on) {
  if (document.body.classList.contains('marking') === on) return;
  document.body.classList.toggle('marking', on); tipHide();
  if (on && window.CloseWatcher) try { selCW = new CloseWatcher(); selCW.onclose = () => { selCW = null; selClose(); }; } catch (e) {}
  if (!on && selCW) { const c = selCW; selCW = null; c.onclose = null; c.destroy(); }
}
SMALL.addEventListener('change', () => renderSel());
function renderSel() {
  const it = sel, on = selOn(it);
  show('selbox', on); selFull(on && selOpen() && SMALL.matches);
  if (!on) return;
  const keys = selKeys(it), multi = selMulti(it), { r } = selDims(it), open = selOpen();
  $('selSum').textContent = !keys.length ? '' : !multi ? T('selSumOn') : keys.length === 1 ? T('selSumMulti1') : T('selSumMulti', { n: keys.length });
  $('selToggle').textContent = T(keys.length ? 'selEdit' : 'selOpen');
  $('selToggle').setAttribute('aria-expanded', open); $('selToggle').classList.toggle('hidden', open); $('selToggle').classList.toggle('dark', !keys.length);
  $('selStage').style.setProperty('--ar', (r.w / r.h).toFixed(4));
  pressGroup('selTools', 'tool', String(selTool)); pressGroup('selWays', 'way', selWay);
  $('selHint').textContent = T('selHint_' + selWay);
  show('selFrameRow', multi);
  if (multi) {
    const G = selGrid(it), R = $('selT'); R.min = 0; R.max = G.n - 1; R.step = 1; R.disabled = busy;
    if (it.selKey == null || G.of(it.selKey) < 0 || G.of(it.selKey) > G.n - 1) it.selKey = keys.find(k => G.of(k) >= 0 && G.of(k) < G.n) ?? G.at(0);
    R.value = G.of(it.selKey); selLbl(it);
    const near = keys.length ? keys.reduce((a, b) => Math.abs(b - it.selKey) < Math.abs(a - it.selKey) ? b : a) : null;
    $('selKeysNote').textContent = !keys.length ? T('selKeysNone') : keys.includes(it.selKey) ? T('selKeyHere') : T('selKeyFollow', { f: it.kind === 'gif' ? '#' + (near + 1) : tPrec(near / 1000, 2) });
  } else it.selKey = 0;
  renderSelBtns();
  if (open && (!selView || selView.it !== it || selView.key !== it.selKey || selView.geo !== selCache(it).geo)) selLoad();
}
function renderSelBtns() {
  const it = sel; if (!it) return;
  $('selUndo').disabled = $('selClear').disabled = busy || !selKeys(it).length;
  show('selBrushRow', selWay === 'pinta');
  // «Parecido» corrige el último color tocado en este cuadro
  const m = marksOf(it, it.selKey || 0).at(-1), v = selView; show('selTolRow', selWay === 'color' && !!m && m.t === 'color');
  if (m && m.t === 'color' && document.activeElement !== $('selTol')) $('selTol').value = m.tol ?? (v && v.S && v.S.tol) ?? 20;
}
const selStatus = s => { $('selStatus').textContent = s || ''; show('selStatus', !!s); };
async function selLoad() {
  const it = sel, v = { it, key: it.selKey || 0, geo: selCache(it).geo, K: null, S: null, alpha: null };
  if (!selView || selView.it !== it || selView.geo !== v.geo) zoomSet(1);
  selView = v; selStatus(T('selLoading'));
  try { v.K = await selKey(it, v.key); } catch (e) { console.error(e); if (selView === v) selStatus(T('selFailed')); return; }
  if (selView !== v) return;
  selStatus(''); selDraw(); selRun();
}
// Pone al día lo que se ve: hace las marcas que faltan (se puede seguir tocando mientras tanto) o, si el cuadro no tiene
// marcas, muestra cómo sigue a los marcados
let selBusy = false, selAgain = false;
async function selRun() {
  if (selBusy) { selAgain = true; return; }
  selBusy = true;
  do {
    selAgain = false; const v = selView; if (!v || !v.K) break;
    const say = s => { if (selView === v) selStatus(s); };
    try {
      if (marksOf(v.it, v.key).length) await selState(v.it, v.K, (s, S) => S ? selMask(v, S) : say(s)).then(S => { if (v.S !== S || !v.alpha) return selMask(v, S); });
      else if (hasMarks(v.it) && selMulti(v.it)) { const { S } = await selBase(v.it, v.K, say); if (selView === v && v.S !== S) await selMask(v, S); }
      else { v.S = v.alpha = null; selDraw(); if (selWay === 'ia') await selEmb(v.K, say); }
      say('');
    } catch (e) { console.error(e); if (!selAgain && selView === v) { selStatus(T('selFailed')); setTimeout(() => { if (selView === v && !selBusy) selStatus(''); }, 5000); } }
  } while (selAgain);
  selBusy = false; renderSelBtns();
}
async function selMask(v, S) {
  const se = await loadSel(), { w, h } = v.K.E; if (selView !== v) return;
  v.S = S; v.alpha = se.alpha(S, v.K.px, v.K.px, w, h); v.aw = w; v.ah = h; selDraw(); renderSelBtns();
}
function selDraw() {
  const v = selView, cv = $('selCv'); if (!v || !v.K) return;
  const { w: W, h: H } = v.K.E, x = cv.getContext('2d'); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  x.globalAlpha = 1; x.drawImage(v.K.cv, 0, 0);
  if (v.alpha) {
    // lo que se quita se ve oscuro y rojizo
    const o = x.getImageData(0, 0, W, H), d = o.data, same = v.aw === W && v.ah === H;
    for (let y = 0, p = 0; y < H; y++) { const r = same ? y * W : (y * v.ah / H | 0) * v.aw; for (let u = 0; u < W; u++, p += 4) { const a = 1 - v.alpha[r + (same ? u : u * v.aw / W | 0)] / 255; if (a > 0.02) { d[p] = d[p] * (1 - a * 0.6) + 72 * a; d[p + 1] *= 1 - a * 0.7; d[p + 2] *= 1 - a * 0.7; } } }
    x.putImageData(o, 0, 0);
  }
  const s = Math.max(W, H) / zoom.s, n = v.K.done.length, { r } = selDims(v.it), I = v.it.info, at = p => [(p[0] * I.w - r.x) * W / r.w, (p[1] * I.h - r.y) * H / r.h];
  marksOf(v.it, v.key).forEach((m, i) => selMark(x, m, m.pts.map(at), s, i < n, W / r.w * Math.max(I.w, I.h)));
}
const SELC = ['230,60,60', '40,200,110'];
function selMark(x, m, P, s, done, k) {
  x.lineCap = x.lineJoin = 'round'; x.globalAlpha = done ? 1 : 0.55;
  const line = (w, c) => { x.strokeStyle = c; x.lineWidth = w; x.beginPath(); P.forEach((p, i) => i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])); if (P.length === 1) x.lineTo(P[0][0] + 0.01, P[0][1]); x.stroke(); };
  if (m.t === 'pinta') { if (!done) line(m.r * k * 2, `rgba(${SELC[m.l]},.6)`); }   // ya hecho, se ve en la imagen
  else if (m.stroke) { line(s / 85, 'rgba(255,255,255,.9)'); line(s / 140, `rgb(${SELC[m.l]})`); }
  else { x.fillStyle = `rgb(${SELC[m.l]})`; x.strokeStyle = '#fff'; x.lineWidth = Math.max(1, s / 300); x.beginPath(); x.arc(P[0][0], P[0][1], s / 80, 0, 7); x.fill(); x.stroke(); }
  x.globalAlpha = 1;
}
// ---- acercar: dos dedos, los botones o Ctrl + rueda ----
const zoom = { s: 1, x: 0, y: 0 };   // x, y: cuánto se corre, en partes del escenario
function zoomSet(s, cx = 0.5, cy = 0.5, dx = 0, dy = 0) {
  s = Math.max(1, Math.min(8, s)); const px = (cx - zoom.x) / zoom.s, py = (cy - zoom.y) / zoom.s, keep = v => Math.min(0, Math.max(1 - s, v));
  zoom.s = s; zoom.x = keep(cx + dx - px * s); zoom.y = keep(cy + dy - py * s);
  $('selCv').style.transform = s === 1 ? '' : `translate(${zoom.x * 100}%,${zoom.y * 100}%) scale(${s})`;
  $('selOut').disabled = s === 1; $('selIn').disabled = s === 8;
}
const zoomBy = k => { zoomSet(zoom.s * k); selDraw(); };
$('selIn').addEventListener('click', () => zoomBy(1.6)); $('selOut').addEventListener('click', () => zoomBy(1 / 1.6));
$('selStage').addEventListener('wheel', e => {
  if (!e.ctrlKey && zoom.s === 1) return;
  e.preventDefault(); const b = $('selStage').getBoundingClientRect();
  if (e.ctrlKey) { zoomSet(zoom.s * Math.exp(-e.deltaY / 240), (e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height); selDraw(); }
  else zoomSet(zoom.s, 0.5, 0.5, -(e.shiftKey ? e.deltaY : e.deltaX) / b.width, -(e.shiftKey ? 0 : e.deltaY) / b.height);
}, { passive: false });
// ---- marcar: tocar, o arrastrar por encima. Con dos dedos se acerca y se mueve ----
let selDrag = null, pinch = null; const fingers = new Map();
const selPt = e => { const b = $('selCv').getBoundingClientRect(), { r } = selDims(selView.it), I = selView.it.info; return [(r.x + Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)) * r.w) / I.w, (r.y + Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) * r.h) / I.h]; };
const pinchOf = () => { const [a, b] = [...fingers.values()], r = $('selStage').getBoundingClientRect(); return { d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), x: ((a.x + b.x) / 2 - r.left) / r.width, y: ((a.y + b.y) / 2 - r.top) / r.height }; };
$('selCv').addEventListener('pointerdown', e => {
  if (busy || !selView || !selView.K || e.button > 0) return;
  e.preventDefault(); $('selCv').setPointerCapture(e.pointerId); fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size === 2) { selDrag = null; pinch = pinchOf(); selDraw(); }
  else if (fingers.size === 1 && !pinch) selDrag = { pts: [selPt(e)], x: e.clientX, y: e.clientY, far: 0, touch: e.pointerType !== 'mouse' };
});
$('selCv').addEventListener('pointermove', e => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && fingers.size === 2) { const n = pinchOf(); zoomSet(zoom.s * n.d / pinch.d, pinch.x, pinch.y, n.x - pinch.x, n.y - pinch.y); pinch = n; return; }
  const g = selDrag; if (!g || !selView) return;
  g.far = Math.max(g.far, Math.hypot(e.clientX - g.x, e.clientY - g.y));
  if (selWay === 'color' || g.far < (g.touch ? 12 : 6) || Math.hypot(e.clientX - (g.lx || g.x), e.clientY - (g.ly || g.y)) < 3) return;
  g.lx = e.clientX; g.ly = e.clientY; g.pts.push(selPt(e));
  // se ve el trazo mientras se pasa
  if (!g.raf) g.raf = requestAnimationFrame(() => { g.raf = 0; if (selDrag !== g || !selView) return; selDraw(); const { W, r } = selDims(selView.it), I = selView.it.info, k = W / r.w; selMark($('selCv').getContext('2d'), { t: selWay, l: selTool, r: +$('selBrush').value / 1000, stroke: true }, g.pts.map(p => [(p[0] * I.w - r.x) * k, (p[1] * I.h - r.y) * k]), Math.max(W, I.h * k) / zoom.s, false, k * Math.max(I.w, I.h)); });
});
// el pincel se ve del tamaño que tiene: bajo el mouse, o en el medio al cambiar el grosor
function brushAt(x, y) {
  const v = selView; if (selWay !== 'pinta' || !v || !v.K || busy) return show('selRing', false);
  const b = $('selStage').getBoundingClientRect(), { r } = selDims(v.it), d = $('selBrush').value / 1000 * 2 * Math.max(v.it.info.w, v.it.info.h) / r.w * 100 * zoom.s, o = $('selRing').style;
  o.width = d + '%'; o.left = (x == null ? 50 : (x - b.left) / b.width * 100) + '%'; o.top = (y == null ? 50 : (y - b.top) / b.height * 100) + '%'; show('selRing', true);
}
$('selStage').addEventListener('pointermove', e => { if (e.pointerType === 'mouse') brushAt(e.clientX, e.clientY); });
$('selStage').addEventListener('pointerleave', () => show('selRing', false));
$('selBrush').addEventListener('input', () => brushAt()); $('selBrush').addEventListener('change', () => show('selRing', false));
const fingerUp = e => { fingers.delete(e.pointerId); if (pinch) { if (!fingers.size) { pinch = null; selDraw(); } return true; } };
$('selCv').addEventListener('pointerup', e => {
  if (fingerUp(e)) return;
  const g = selDrag; selDrag = null; if (!g || !selView) return;
  const { it, key } = selView, stroke = g.pts.length > 1;
  it.sel = it.sel || { marks: {}, hist: [] };
  (it.sel.marks[key] = it.sel.marks[key] || []).push({ id: ++markId, b: markId, t: selWay, l: selTool, pts: stroke ? g.pts : [g.pts[0]], r: +$('selBrush').value / 1000, stroke });
  it.sel.hist.push(key); it.est = null;
  selDraw(); selRun(); render();
});
$('selCv').addEventListener('pointercancel', e => { selDrag = null; fingerUp(e); selDraw(); });
$('selTools').addEventListener('click', e => { const b = e.target.closest('.chip'); if (b) { selTool = +b.dataset.tool; renderSel(); } });
$('selWays').addEventListener('click', e => { const b = e.target.closest('.chip'); if (b) { selWay = b.dataset.way; renderSel(); aiNote(jobOf(sel)); if (selView && !marksOf(selView.it, selView.key).length) selRun(); } });
let selTolT = null;
$('selTol').addEventListener('input', () => {
  const v = selView, a = v && marksOf(v.it, v.key), m = a && a.at(-1); if (!m || m.t !== 'color') return;
  a[a.length - 1] = { ...m, id: ++markId, tol: +$('selTol').value }; clearTimeout(selTolT); selTolT = setTimeout(selRun, 40);
});
const selClose = () => { show('selBody', false); selView = null; render(); drawStage(); };
$('selToggle').addEventListener('click', () => { show('selBody', true); render(); goTo('selbox', 'nearest'); });
let selT_t = null;
$('selT').addEventListener('input', e => { const it = sel; if (!it) return; it.selKey = selGrid(it).at(+e.target.value); selLbl(it); clearTimeout(selT_t); selT_t = setTimeout(renderSel, 180); });
function selUndo() {
  const it = sel; if (busy || !it || !it.sel || !it.sel.hist.length) return;
  const key = it.sel.hist.pop(), a = it.sel.marks[key]; if (a) a.pop();
  it.est = null; if (selMulti(it)) it.selKey = key;
  if (selView && selView.key === key) selRun();
  render();
}
$('selUndo').addEventListener('click', selUndo);
document.addEventListener('keydown', e => { if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey && sel && selOpen() && selOn(sel) && !/^(input|textarea)$/i.test(e.target.tagName)) { e.preventDefault(); selUndo(); } });
$('selClear').addEventListener('click', () => { const it = sel; if (!it) return; it.sel = null; it.est = null; if (it.sc) it.sc.seen.clear(); selRun(); render(); });
$('selDone').addEventListener('click', () => { selClose(); if (!SMALL.matches) goTo('selbox', 'nearest'); });
const tOfGif = it => { const o = ctxOf(it).info.off || 0; return i => i + o; };
const tOfVideo = (a, fps) => i => (a + i / fps) * 1000;

// ---------- stickers de WhatsApp ----------
// WhatsApp pide: WebP de 512×512 exactos, fondo transparente, fijos ≤ 100 KB, animados ≤ 500 KB y ≤ 10 s,
// cuadros de al menos 8 ms, ícono del paquete PNG 96×96 ≤ 50 KB, de 3 a 30 stickers y sin mezclar fijos con animados.
const STK = { S: 512, still: 100 * KiB, anim: 500 * KiB, tray: 50 * KiB, secs: 10, min: 3, max: 30 };
let webpP = null;
const canWebp = () => webpP || (webpP = (async () => { try { const c = new OffscreenCanvas(2, 2); c.getContext('2d').fillRect(0, 0, 1, 1); return (await c.convertToBlob({ type: 'image/webp', quality: 0.8 })).type === 'image/webp'; } catch (e) { return false; } })());
const stkOpt = () => ({ bg: ['bg', 'anime'].includes($('stkBg').value) ? $('stkBg').value : 'no', border: +$('stkBorder').value, fit: $('stkFit').value, q: $('stkQual').value });
const STK_Q = { alta: { q0: 0.85, fps: 15, lossless: true }, media: { q0: 0.75, fps: 12 }, baja: { q0: 0.6, fps: 10 } };
const stkAnimated = it => it.kind === 'video' || (it.kind === 'gif' && it.info && it.info.n > 1);
// Zona con dibujo (sin lo transparente de los bordes): así lo recortado ocupa todo el sticker
function alphaBox(src, w, h, box) {
  const k = Math.min(1, 256 / Math.max(w, h)), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
  const c = new OffscreenCanvas(W, H), cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(src, 0, 0, W, H);
  const d = cx.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1, see = false;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const a = d[(y * W + x) * 4 + 3]; if (a < 250) see = true; if (a > 12) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
  if (box) { if (x1 < 0) return box; x0 = Math.min(x0, box.x0); y0 = Math.min(y0, box.y0); x1 = Math.max(x1, box.x1); y1 = Math.max(y1, box.y1); return { x0, y0, x1, y1, see: box.see || see, k }; }
  return x1 < 0 ? null : { x0, y0, x1, y1, see, k };
}
const boxRect = (b, w, h) => { if (!b || !b.see) return { x: 0, y: 0, w, h }; const m = 1 / b.k, x = Math.max(0, Math.floor(b.x0 * m) - 1), y = Math.max(0, Math.floor(b.y0 * m) - 1); return { x, y, w: Math.min(w, Math.ceil((b.x1 + 1) * m) + 1) - x, h: Math.min(h, Math.ceil((b.y1 + 1) * m) + 1) - y }; };
// Dibuja el sticker de 512×512: centrado, con espacio y el borde blanco (el contorno se hace "engordando" la silueta)
function stkComposer(o) {
  const S = STK.S, B = o.border, pad = B ? B + 3 : 4, box = S - pad * 2;
  const out = new OffscreenCanvas(S, S), ox = out.getContext('2d');
  const art = new OffscreenCanvas(S, S), ax = art.getContext('2d');
  const sil = new OffscreenCanvas(S, S), sx = sil.getContext('2d');
  const stamps = [];
  if (B) for (const [r, n] of [[B, 24], [B * 0.66, 16], [B * 0.33, 10]]) for (let i = 0; i < n; i++) stamps.push([r * Math.cos(i * 2 * Math.PI / n), r * Math.sin(i * 2 * Math.PI / n)]);
  return (src, r) => {
    ax.clearRect(0, 0, S, S); ax.imageSmoothingQuality = 'high';
    const k = o.fit === 'fill' ? Math.max(box / r.w, box / r.h) : Math.min(box / r.w, box / r.h);
    const dw = r.w * k, dh = r.h * k;
    ax.save();
    if (o.fit === 'fill') { ax.beginPath(); ax.rect(pad, pad, box, box); ax.clip(); }
    ax.drawImage(src, r.x, r.y, r.w, r.h, (S - dw) / 2, (S - dh) / 2, dw, dh);
    ax.restore();
    ox.clearRect(0, 0, S, S);
    if (B) {
      sx.globalCompositeOperation = 'copy'; sx.drawImage(art, 0, 0);
      sx.globalCompositeOperation = 'source-in'; sx.fillStyle = '#fff'; sx.fillRect(0, 0, S, S);
      for (const [dx, dy] of stamps) ox.drawImage(sil, dx, dy);
    }
    ox.drawImage(art, 0, 0);
    return out;
  };
}
// Partes de un WebP (RIFF): para armar el WebP animado con los cuadros que hace el navegador
function webpChunks(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), out = {};
  for (let p = 12; p + 8 <= u8.length;) { const id = String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3]), sz = dv.getUint32(p + 4, true), end = p + 8 + sz + (sz & 1); out[id] = u8.subarray(p, Math.min(end, u8.length)); p = end; }
  return out;
}
function riffChunk(id, data) {
  const pad = data.length & 1, c = new Uint8Array(8 + data.length + pad);
  for (let i = 0; i < 4; i++) c[i] = id.charCodeAt(i);
  new DataView(c.buffer).setUint32(4, data.length, true); c.set(data, 8);
  return c;
}
const u24 = (a, o, v) => { a[o] = v & 255; a[o + 1] = (v >> 8) & 255; a[o + 2] = (v >> 16) & 255; };
// frames: [{ bytes: Uint8Array (WebP de un cuadro), ms, x, y, w, h (solo si es una parte) }]
function muxAnimWebp(frames, W, H) {
  const vp8x = new Uint8Array(10); vp8x[0] = 0x12; u24(vp8x, 4, W - 1); u24(vp8x, 7, H - 1);   // animación + transparencia
  const parts = [riffChunk('VP8X', vp8x), riffChunk('ANIM', new Uint8Array(6))];               // fondo transparente, repetir siempre
  for (const f of frames) {
    const c = webpChunks(f.bytes), img = c['VP8 '] || c.VP8L, alph = c['VP8 '] ? c.ALPH : null;
    if (!img) throw new Error('webp');
    const hd = new Uint8Array(16); u24(hd, 0, (f.x || 0) / 2); u24(hd, 3, (f.y || 0) / 2); u24(hd, 6, (f.w || W) - 1); u24(hd, 9, (f.h || H) - 1); u24(hd, 12, Math.max(8, Math.round(f.ms))); hd[15] = 0x02;   // sin mezclar con el cuadro anterior
    const body = new Uint8Array(16 + (alph ? alph.length : 0) + img.length);
    body.set(hd, 0); if (alph) body.set(alph, 16); body.set(img, 16 + (alph ? alph.length : 0));
    parts.push(riffChunk('ANMF', body));
  }
  const size = 4 + parts.reduce((a, p) => a + p.length, 0), head = new Uint8Array(12);
  head.set([82, 73, 70, 70]); new DataView(head.buffer).setUint32(4, size, true); head.set([87, 69, 66, 80], 8);
  return new Blob([head, ...parts], { type: 'image/webp' });
}
const webpBytes = async (c, q) => new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: q })).arrayBuffer());
// Sticker fijo: la mejor calidad que entra en 100 KB (primero sin pérdida, que es lo ideal para dibujos)
async function stkStill(c, qs) {
  if (qs.lossless) { const b = await c.convertToBlob({ type: 'image/webp', quality: 1 }); if (b.size <= STK.still * 0.98) return { blob: b, q: 1 }; }
  let hi = await c.convertToBlob({ type: 'image/webp', quality: qs.q0 + 0.1 }); if (hi.size <= STK.still * 0.98) return { blob: hi, q: qs.q0 + 0.1 };
  let a = 0.1, b = qs.q0 + 0.1, best = null;
  for (let i = 0; i < 7; i++) { const m = (a + b) / 2, r = await c.convertToBlob({ type: 'image/webp', quality: m }); if (r.size <= STK.still * 0.98) { best = { blob: r, q: m }; a = m; } else b = m; }
  return best || { blob: await c.convertToBlob({ type: 'image/webp', quality: 0.05 }), q: 0.05 };
}
const trayPng = async c => { const t = new OffscreenCanvas(96, 96), x = t.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, 96, 96); return t.convertToBlob({ type: 'image/png' }); };
// Cuadros de un video para el sticker (como máximo 10 s)
async function stkVideoSrc(it, fps, onProg) {
  const X = ctxOf(it), secs = Math.min(X.dur, STK.secs);
  const k = Math.min(1, 640 / Math.max(X.w, X.h)), W = Math.max(2, Math.round(X.w * k)), H = Math.max(2, Math.round(X.h * k));
  const n = Math.max(2, Math.floor(secs * fps)), times = Array.from({ length: n }, (_, i) => Math.min(X.b - 0.01, X.a + i / fps));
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
  } catch (e) { frames.forEach(f => { try { f.close(); } catch (x) {} }); try { input.dispose(); } catch (x) {} throw e; }
  try { input.dispose(); } catch (e) {}
  const d = 1000 / fps;
  return { n: frames.length, dur: frames.map(() => d), w: W, h: H, alpha: false, total: d * frames.length, cut: X.dur > STK.secs + 0.05,
    draw: async (i, cx, w2, h2) => { cx.clearRect(0, 0, w2, h2); cx.drawImage(frames[i], 0, 0, w2, h2); },
    close: () => frames.forEach(f => { try { f.close(); } catch (e) {} }) };
}
async function runSticker(it) {
  const t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
  if (!await canWebp()) throw new Error(T('stkNoWebp'));
  const o = stkOpt(), qs = STK_Q[o.q] || STK_Q.media, X = ctxOf(it), compose = stkComposer(o), anim = stkAnimated(it);
  const name = nameOf(it) + T('sufSticker') + '.webp';
  let blob, note, tray;
  if (!anim) {
    phase(T('stkWorking'));
    let src = cropCanvas(it.kind === 'gif' ? await gifStill(it) : it.info.bmp, X), w = X.w, h = X.h;
    if (hasSel(it)) {
      const k = Math.min(1, 1024 / Math.max(w, h)); if (k < 1) { w = Math.round(w * k); h = Math.round(h * k); src = shrink(src, w, h); }
      const alpha = await selAlphaStill(it, src, w, h, phase);
      if (cancelled) throw new Error('cancelado');
      if (alpha) src = applyMask(src, w, h, alpha, null);
    } else if (o.bg !== 'no') {
      const ai = await loadAI();
      const k = Math.min(1, 1024 / Math.max(w, h)); if (k < 1) { w = Math.round(w * k); h = Math.round(h * k); src = shrink(src, w, h); }
      const mask = await ai.bgMask(src, w, h, p => { phase(p < 1 ? T('aiDownloading', { p: Math.round(p * 100) }) : T('aiWorking')); prog(it, p * 0.7, el(), '—'); }, o.bg);
      if (cancelled) throw new Error('cancelado');
      src = applyMask(src, w, h, mask, null);
    }
    const c = compose(src, boxRect(alphaBox(src, w, h), w, h));
    phase(T('stkEncoding')); prog(it, 0.8, el(), '—');
    const r = await stkStill(c, qs);
    blob = r.blob; tray = await trayPng(c);
    note = T('stkNoteStill', { s: fmt(blob.size), q: Math.round(r.q * 100), d: t(el()) });
  } else {
    let src;
    const vfps = stkFps();
    if (it.kind === 'video') { phase(T('readingFrames')); src = await stkVideoSrc(it, vfps, p => prog(it, p * 0.15, el(), '—')); }
    else src = gifSrcFromDecoder(X.info, X.crop);
    try {
      // más de 10 s: se corta justo ahí (el último cuadro dura lo que quede)
      let n = src.n, acc = 0, cut = src.cut;
      for (let i = 0; i < src.n; acc += src.dur[i++]) if (acc + src.dur[i] > STK.secs * 1000 + 1) { cut = true; n = i + (STK.secs * 1000 - acc >= 20 ? 1 : 0); src.dur[i] = STK.secs * 1000 - acc; break; }
      const useAI = hasSel(it) || o.bg !== 'no';
      if (hasSel(it)) src = await gifSrcSelected({ ...src, n }, it, p => prog(it, 0.15 + p * 0.45, el(), '—'), null, it.kind === 'gif' ? tOfGif(it) : tOfVideo(X.a, vfps));
      else if (o.bg !== 'no') { src = await gifSrcMasked({ ...src, n }, p => prog(it, 0.15 + p * 0.45, el(), '—'), o.bg, null); }
      // zona con dibujo de todos los cuadros juntos
      const W = src.w, H = src.h, cv = new OffscreenCanvas(W, H), cx = cv.getContext('2d');
      let bx = null; const probe = Math.max(1, Math.floor(n / 12)), th = [];
      for (let i = 0; i < n; i++) { await src.draw(i, cx, W, H); th.push(thumb(cv, 96)); if (i % probe === 0) bx = alphaBox(cv, W, H, bx); }
      const rect = boxRect(bx, W, H);
      // cuadros que se usan: si son muchos se juntan de a dos (un celular no tiene memoria para tantos)
      const maxN = phone ? 80 : 150;
      let step = Math.max(1, Math.ceil(n / maxN), Math.ceil(8 / (src.total / src.n)));
      // el mismo dibujo seguido es un solo cuadro que dura más: pesa menos y deja lugar para más calidad
      const pickF = s => { const a = []; for (let i = 0; i < n; i += s) { let ms = 0; for (let j = i; j < Math.min(n, i + s); j++) ms += src.dur[j]; const l = a[a.length - 1]; if (l && alike(th[l.i], th[i])) l.ms += ms; else a.push({ i, ms }); } return a; };
      const enc = async (list, q, onF) => { const out = []; for (let j = 0; j < list.length; j++) { if (cancelled) throw new Error('cancelado'); await src.draw(list[j].i, cx, W, H); out.push({ bytes: await webpBytes(compose(cv, rect), q), ms: list[j].ms }); onF && onF(j + 1, list.length); if (j % 4 === 3) await tick(); } return out; };
      const lim = STK.anim * 0.97, base = useAI ? 0.6 : 0.15;
      phase(T('stkEncoding'));
      let q = qs.q0, list = pickF(step), res = null, tries = 0;
      // primero se estima con unos cuadros de muestra; después se hace entero y, si se pasa, se ajusta
      for (;;) {
        const smp = list.filter((_, j) => j % Math.max(1, Math.floor(list.length / 8)) === 0).slice(0, 8);
        const fr = await enc(smp, q), est = fr.reduce((a, f) => a + f.bytes.length + 24, 0) / fr.length * list.length + 64;
        prog(it, base + 0.05 * Math.min(1, ++tries / 6), el(), String(tries));
        if (est <= lim * 0.92 || tries > 14) break;
        const nq = q * Math.sqrt(lim * 0.92 / est);
        if (nq >= 0.3) q = nq; else if (list.length > 6) { step *= 2; list = pickF(step); q = Math.min(qs.q0, Math.max(0.3, q * 1.15)); } else { q = Math.max(0.05, nq); if (q <= 0.05) break; }
      }
      for (let attempt = 0; attempt < 4; attempt++) {
        const fr = await enc(list, q, (j, N) => prog(it, Math.min(0.99, base + 0.1 + (0.9 - base) * j / N), el(), String(attempt + 1)));
        blob = muxAnimWebp(fr, STK.S, STK.S);
        if (blob.size <= STK.anim) break;
        const nq = q * Math.sqrt(lim / blob.size) * 0.95;
        if (nq >= 0.3 || list.length <= 6) q = Math.max(0.05, nq); else { step *= 2; list = pickF(step); }
      }
      await src.draw(0, cx, W, H); tray = await trayPng(compose(cv, rect));
      const secs = list.reduce((a, f) => a + f.ms, 0) / 1000;
      note = T('stkNoteAnim', { s: fmt(blob.size), n: list.length, fps: Math.round(list.length / secs), sec: dec(secs.toFixed(1)), q: Math.round(q * 100), d: t(el()) }) + (cut ? ' ' + T('stkCut') : '') + (blob.size > STK.anim ? ' ' + T('stkTooBig') : '');
    } finally { src.close && src.close(); }
  }
  if (cancelled) throw new Error('cancelado');
  const out = await finishOut(it, null, { buffer: blob }, name, 'image/webp');
  out.note = note; out.img = true;
  out.stk = { anim, tray, still: anim ? null : new Uint8Array(await blob.arrayBuffer()), ok: blob.size <= (anim ? STK.anim : STK.still) };
  return out;
}
// ---- el paquete ----
const stkDone = () => items.filter(x => x.st === 'done' && x.out && x.out.stk && x.out.stk.ok);
let stkTray = null;
const stkMeta = () => ({ name: ($('stkName').value.trim() || T('stkNameDef')).slice(0, 128), author: ($('stkAuthor').value.trim() || T('stkAuthorDef')).slice(0, 128) });
// Arma el paquete: si hay animados, los fijos se guardan como animados (WhatsApp no deja mezclar)
async function stkPack() {
  const list = stkDone().slice(0, STK.max), anim = list.some(x => x.out.stk.anim);
  const files = [];
  for (let i = 0; i < list.length; i++) {
    const s = await stillOf(list[i]);
    const b = anim && !s.anim ? muxAnimWebp([{ bytes: s.still, ms: 1000 }, { bytes: s.still, ms: 1000 }], STK.S, STK.S) : list[i].out.file;
    files.push({ name: String(i + 1).padStart(2, '0') + '.webp', blob: b });
  }
  const tItem = list.find(x => x.id === stkTray) || list[0];
  return { ...stkMeta(), anim, tray: tItem.out.stk.tray, files };
}
async function stkZip() {
  const p = await stkPack(), te = new TextEncoder(), u8 = async b => new Uint8Array(await b.arrayBuffer());
  const files = [{ name: 'title.txt', data: te.encode(p.name) }, { name: 'author.txt', data: te.encode(p.author) }, { name: 'tray.png', data: await u8(p.tray) }];
  for (const f of p.files) files.push({ name: f.name, data: await u8(f.blob) });
  const zip = makeZip(files);
  return new File([zip], p.name.replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 60) + '.wastickers', { type: 'application/octet-stream' });
}
async function stkShareFiles() {
  const p = await stkPack();
  return [new File([p.name], 'title.txt', { type: 'text/plain' }), new File([p.author], 'author.txt', { type: 'text/plain' }), new File([p.tray], 'tray.png', { type: 'image/png' }), ...p.files.map(f => new File([f.blob], f.name, { type: 'image/webp' }))];
}
// ---- el paquete se guarda en este navegador (así la próxima vez sigues donde quedaste) ----
const IDB = { db: null, open() { return this.db || (this.db = new Promise((res, rej) => { const r = indexedDB.open('compresor', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); },
  async get(k) { const db = await this.open(); return new Promise(res => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); },
  async set(k, v) { const db = await this.open(); return new Promise(res => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; }); } };
let stkSig = '', stkStash = [], stkLoaded = false, stkReady = false;
// un sticker ya hecho (guardado o de un .wastickers) como casilla del paquete
function stkItem(webp, tray, anim, name) {
  const file = new File([webp], name || 'sticker.webp', { type: 'image/webp' }), url = URL.createObjectURL(file);
  return { id: ++uid, file, kind: anim ? 'gif' : 'img', info: { w: 512, h: 512, n: 1, dur: [100], total: 100, fmt: 'WebP' }, trim: null, crop: null, st: 'done', est: null, err: '', thumb: url, restored: true,
    out: { size: file.size, file, name: file.name, type: 'image/webp', url, img: true, note: '', stk: { anim, tray, still: anim ? null : null, ok: true, fromPack: true } } };
}
async function stillOf(x) { const s = x.out.stk; if (!s.anim && !s.still) s.still = new Uint8Array(await x.out.file.arrayBuffer()); return s; }
async function stkPersist() {
  if (!stkReady) return;   // hasta recuperar lo guardado no se escribe nada: se perdería
  const list = stkDone(), sig = list.map(x => x.id).join(',') + '|' + stkTray;
  if (sig === stkSig) return; stkSig = sig;
  try { await IDB.set('pack', list.map(x => ({ webp: x.out.file, tray: x.out.stk.tray, anim: x.out.stk.anim, name: x.out.name, icon: x.id === stkTray }))); } catch (e) { console.warn(e); }
}
async function stkRestore() {
  if (stkLoaded) return; stkLoaded = true;
  let saved = null; try { saved = await IDB.get('pack'); } catch (e) {}
  const add = (saved || []).map(s => { const it = stkItem(s.webp, s.tray, s.anim, s.name); if (s.icon) stkTray = it.id; return it; });
  stkReady = true;
  if (goal === 'sticker') { items = add.concat(items); render(); } else stkStash = add.concat(stkStash);   // si ya se fue a otro modo, esperan apartados
}
async function trayFromWebp(blob) {
  const bmp = await createImageBitmap(blob), c = new OffscreenCanvas(96, 96), x = c.getContext('2d');
  x.drawImage(bmp, 0, 0, 96, 96); bmp.close();
  return c.convertToBlob({ type: 'image/png' });
}
// abrir un .wastickers que ya tienes: sus stickers quedan en las casillas y puedes sumar más
async function stkOpenPack(file) {
  try {
    const ents = await readZip(await file.arrayBuffer()), td = new TextDecoder();
    const title = ents.find(e => /^title\.txt$/i.test(e.name)), author = ents.find(e => /^author\.txt$/i.test(e.name));
    const webps = ents.filter(e => /\.webp$/i.test(e.name) && !/^tray/i.test(e.name)).sort((a, b) => a.name.localeCompare(b.name));
    const trayE = ents.find(e => /^tray/i.test(e.name) || (/\.png$/i.test(e.name)));
    if (!webps.length) throw new Error(T('stkPackEmpty'));
    const room = STK.max - stkDone().length, add = [];
    for (const e of webps.slice(0, room)) {
      const blob = new Blob([e.data], { type: 'image/webp' }), h = e.data, anim = String.fromCharCode(...h.subarray(8, 16)) === 'WEBPVP8X' && (h[20] & 2) !== 0;
      add.push(stkItem(blob, await trayFromWebp(blob), anim, e.name));
    }
    if (trayE && add[0]) { add[0].out.stk.tray = new Blob([trayE.data], { type: 'image/png' }); stkTray = add[0].id; }
    const had = stkDone().length;
    items = items.concat(add);
    if (title && (!had || !$('stkName').value.trim())) { $('stkName').value = td.decode(title.data).trim().slice(0, 128); store.set('stkName', $('stkName').value); }
    if (author && (!had || !$('stkAuthor').value.trim())) { $('stkAuthor').value = td.decode(author.data).trim().slice(0, 128); store.set('stkAuthor', $('stkAuthor').value); }
    render();
    toast(T('stkPackOpened', { n: add.length }));
  } catch (e) { console.error(e); toast(T('stkPackBad')); }
}
$('stkOpen').addEventListener('click', () => { if (!busy) $('stkOpenFile').click(); });
$('stkOpenFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) stkOpenPack(f); });
$('stkNew').addEventListener('click', () => {
  if (busy || !confirm(T('stkNewAsk'))) return;
  const gone = items.filter(x => x.st === 'done' && x.out && x.out.stk); gone.forEach(disposeItem);
  items = items.filter(x => !gone.includes(x)); if (gone.includes(sel)) sel = null;
  $('stkName').value = ''; store.set('stkName', ''); render();
});

// ---- casillas del paquete (modo Stickers) ----
function renderSlots() {
  const on = goal === 'sticker';
  show('slotbox', on);
  if (!on) return;
  const list = items.filter(x => x.st !== 'merged'), done = stkDone().length;
  const total = Math.min(STK.max, Math.max(STK.min, list.length + 1));
  const cells = [];
  list.slice(0, STK.max).forEach((it, i) => {
    const img = it.st === 'done' && it.out ? it.out.url : it.thumb;
    const tag = it.st === 'done' ? (it === sel ? T('slotEditing') : '') : it.st === 'work' ? T('slotWorking') : it.st === 'error' ? T('slotError') : it.st === 'read' ? T('reading') : T(it === sel ? 'slotEditing' : 'slotPending');
    cells.push(`<button class="slot full${it === sel ? ' cur' : ''}" data-id="${it.id}" ${busy ? 'disabled' : ''} aria-label="${esc(T('slotN', { i: i + 1 }) + ' · ' + it.file.name)}">${img ? `<img src="${esc(img)}" alt="" draggable="false">` : ''}<span class="num">${i + 1}</span>${tag ? `<span class="tag">${esc(tag)}</span>` : ''}</button>`);
  });
  for (let i = list.length; i < total; i++) {
    const next = i === list.length;
    cells.push(`<button class="slot${next ? ' next' : ''}" data-add="1" ${busy ? 'disabled' : ''} aria-label="${esc(next ? T('slotAdd') : T('slotN', { i: i + 1 }))}"><span class="plus">${next ? '+' : i + 1}</span>${next ? `<span>${esc(T('slotAdd'))}</span>` : ''}</button>`);
  }
  setHTML($('slots'), cells.join(''));
  show('stkNew', !!done && !busy);
  stkPersist();
  $('slotTitle').textContent = T('slotTitle');
  $('slotNote').textContent = !done ? T('slotNeed0') : done < STK.min ? T(STK.min - done === 1 ? 'slotNeed1' : 'slotNeed', { n: done, f: STK.min - done }) : T('slotEnough', { n: done });
}
$('slots').addEventListener('click', e => {
  const b = e.target.closest('.slot'); if (!b || busy) return;
  if (b.dataset.add) { $('file').multiple = false; $('file').click(); setTimeout(() => { $('file').multiple = true; }, 0); return; }
  const it = items.find(x => x.id === +b.dataset.id); if (!it) return;
  if (sel !== it) choose(it);
  goTo('fileSec', 'nearest');
});
$('stkDiscard').addEventListener('click', () => {
  const it = sel; if (!it || busy) return;
  items = items.filter(x => x !== it); disposeItem(it); hideResult(); choose(null);
  goTo('slotbox');
});

function renderPack() {
  const list = goal === 'sticker' ? stkDone() : [];
  show('stkPack', list.length >= STK.min && !busy);   // antes de tener los 3 no hay nada que pasar
  if (!list.length) return;
  if (!list.some(x => x.id === stkTray)) stkTray = list[0].id;
  const anim = list.some(x => x.out.stk.anim), still = list.some(x => !x.out.stk.anim), n = list.length;
  setHTML($('stkGrid'), list.slice(0, STK.max).map(x => `<button class="stk" data-id="${x.id}" aria-label="${esc(T('stkIconFor', { n: x.file.name }))}"><img src="${esc(x.out.url)}" alt="" draggable="false"></button>`).join(''));
  for (const b of $('stkGrid').children) b.setAttribute('aria-pressed', +b.dataset.id === stkTray);
  $('stkCount').textContent = T('stkCount', { n: Math.min(n, STK.max), t: T(anim ? 'stkKindAnim' : 'stkKindStill') });
  const warn = n > STK.max ? T('stkMax') : '';
  show('stkMix', anim && still);
  $('stkWarn').textContent = warn; show('stkWarn', !!warn);
  $('stkAdd').disabled = $('stkZip').disabled = n < STK.min;
  const can = !!navigator.canShare && /Android/i.test(UA);
  show('stkAdd', can); $('stkZip').className = can ? 'ghost' : 'go';
}
$('stkGrid').addEventListener('click', e => { const b = e.target.closest('.stk'); if (b) { stkTray = +b.dataset.id; renderPack(); stkPersist(); } });
['stkName', 'stkAuthor'].forEach(id => $(id).addEventListener('change', () => store.set(id, $(id).value)));
['stkName', 'stkAuthor'].forEach(id => { const v = store.get(id); if (v) $(id).value = v; });
$('stkZip').addEventListener('click', async () => {
  try { const f = await stkZip(), u = URL.createObjectURL(f), a = document.createElement('a'); a.href = u; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
  catch (e) { console.error(e); $('stkWarn').textContent = T('failed', { m: e.message || e }); $('stkWarn').classList.remove('hidden'); }
});
$('stkAdd').addEventListener('click', async () => {
  try {
    const files = await stkShareFiles(), m = stkMeta();
    if (!navigator.canShare({ files })) throw new Error(T('stkNoShare'));
    await navigator.share({ files, title: m.name, text: m.name });
  } catch (e) { if (e && e.name === 'AbortError') return; console.error(e); $('stkWarn').textContent = (e && e.message) || String(e); $('stkWarn').classList.remove('hidden'); }
});

// ---------- convertir ----------
const VFMT = {
  mp4: { ext: 'mp4', mime: 'video/mp4', make: s => new M.Mp4OutputFormat(s ? {} : { fastStart: 'in-memory' }), v: 'avc', a: 'aac' },
  mov: { ext: 'mov', mime: 'video/quicktime', make: s => new M.MovOutputFormat(s ? {} : { fastStart: 'in-memory' }), v: 'avc', a: 'aac' },
  mkv: { ext: 'mkv', mime: 'video/x-matroska', make: () => new M.MkvOutputFormat(), v: 'avc', a: 'aac' },
  webm: { ext: 'webm', mime: 'video/webm', make: () => new M.WebMOutputFormat(), v: 'vp9', a: 'opus' }
};
const AFMT = {
  mp3: { ext: 'mp3', mime: 'audio/mpeg', make: () => new M.Mp3OutputFormat(), codec: 'mp3', br: 192000 },
  m4a: { ext: 'm4a', mime: 'audio/mp4', make: s => new M.Mp4OutputFormat(s ? {} : { fastStart: 'in-memory' }), codec: 'aac', br: 192000 },
  wav: { ext: 'wav', mime: 'audio/wav', make: () => new M.WavOutputFormat(), codec: 'pcm-s16', br: 0 },
  ogg: { ext: 'ogg', mime: 'audio/ogg', make: () => new M.OggOutputFormat(), codec: 'opus', br: 160000 },
  flac: { ext: 'flac', mime: 'audio/flac', make: () => new M.FlacOutputFormat(), codec: 'flac', br: 0 }
};
const CODEC_LBL = { avc: 'H.264', vp9: 'VP9', hevc: 'HEVC', av1: 'AV1', vp8: 'VP8' };
const evenDown = n => Math.max(2, n - (n % 2));
// Nombre del resultado: el mismo nombre con la nueva extensión (si queda igual al original, se le agrega "convertido")
const convName = (it, ext, suf = '') => { const n = nameOf(it) + suf + '.' + ext; return usedName(it, n) ? outName(it, suf || T('sufConverted'), ext) : n; };
let mp3P = null;
const ensureMp3 = () => mp3P || (mp3P = (async () => {
  if (await M.canEncodeAudio('mp3')) return;
  await loadScript('lib/mp3-encoder.js');
  window.MediabunnyMp3Encoder.registerMp3Encoder();
})().catch(e => { mp3P = null; throw e; }));

// Audio: a qué formato y con cuánta calidad
function audioTarget(it) {
  if (jobOf(it) === 'acomp') { const a = it.info.atracks.find(x => x.dec); return { fk: a && a.codec === 'mp3' ? 'mp3' : 'm4a', lim: ({ alta: 128000, media: 96000, baja: 64000 })[QL()] }; }
  return { fk: goal === 'audio' ? opt.af : opt.cv[it.kind], lim: 0 };
}
function audioOutPlan(X, fk, lim) {
  const plan = new Map(), notes = [], A = AFMT[fk];
  const afx = $('afx').value, fx = X.spd !== 1 || afx !== 'none';
  const pick = X.info.atracks.find(a => a.dec) || null;   // los formatos de audio llevan una sola pista
  let rate = 0;
  for (const a of X.info.atracks) {
    if (a !== pick) { plan.set(a.id, { discard: true }); continue; }
    const pcm = (a.sr || 48000) * Math.min(2, a.ch || 2) * 16;
    // un MP3 cortado hay que codificarlo otra vez: con la misma calidad que traía
    const again = fk === 'mp3' && a.codec === 'mp3' && X.a > 0, br = again && a.br && !(lim && a.br > lim) ? 1000 * ([64, 96, 128, 160, 192, 256].find(k => k >= a.br / 1030) || 320) : lim || A.br;
    if (!fx && !again && a.codec === A.codec && (!lim || !a.br || a.br <= lim * 1.25)) { plan.set(a.id, {}); rate = a.br || A.br || pcm; notes.push(T('audioKept')); continue; }
    const o = { codec: A.codec, forceTranscode: true };
    if (A.br) o.bitrate = br;
    if ((a.ch || 2) > 2) o.numberOfChannels = 2;
    if (A.codec === 'opus') o.sampleRate = 48000;
    if (fx) o.fx = true;
    plan.set(a.id, o);
    rate = A.br ? br : A.codec === 'flac' ? pcm * 0.6 : pcm;
    notes.push(A.br ? `${fk.toUpperCase()} ${Math.round(br / 1000)} kbps` : `${fk.toUpperCase()} (${T('lossless')})`);
  }
  if (afx !== 'none' && pick) notes.push(T(afx === 'clean' ? 'afxNoteClean' : 'afxNoteNorm'));
  return { plan, rate: rate / 8, kept: pick ? 1 : 0, note: [...new Set(notes)].join(', ') };
}

// Video a otro formato: si el códec cabe en el nuevo formato se copia tal cual (rápido y sin perder nada)
function convPlan(it) {
  const F = VFMT[opt.cv.video], f = F.make(false), vOK = f.getSupportedVideoCodecs(), aOK = f.getSupportedAudioCodecs();
  return { F, copyV: vOK.includes(it.info.vcodec), copyA: it.info.atracks.every(a => aOK.includes(a.codec)), dropA: it.info.atracks.some(a => !aOK.includes(a.codec) && !a.dec), aOK };
}
async function runConv(it, sink) {
  const X = ctxOf(it), t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
  const { F, copyV, aOK } = convPlan(it), name = convName(it, F.ext), caps = await CAPS;
  let aEnc = null;
  try { aEnc = await M.canEncodeAudio(F.a) ? F.a : await M.getFirstEncodableAudioCodec(aOK); } catch (e) {}
  let vEnc = F.v;
  if (!copyV) { try { if (!await M.canEncodeVideo(F.v)) vEnc = await M.getFirstEncodableVideoCodec(F.make(false).getSupportedVideoCodecs()); } catch (e) {} if (!vEnc) throw new Error(T('cantConvert')); }
  for (let tries = 0; ; tries++) {
    const hw = vEnc === 'avc' && caps.avcHw && !BAD.has('avc-hw') ? 'prefer-hardware' : 'no-preference';
    phase(copyV ? T('convCopy') : T('convEncode', { c: CODEC_LBL[vEnc] || vEnc }));
    const s = await openSink(sink, name, F.mime);
    const target = s ? new M.StreamTarget(s.w, { chunked: true }) : new M.BufferTarget();
    const input = mkInput(it.file), output = new M.Output({ format: F.make(s), target });
    const video = vt => {
      if (copyV) return {};
      const o = { codec: vEnc, bitrate: M.QUALITY_HIGH, forceTranscode: true, keyFrameInterval: 5, hardwareAcceleration: hw };
      if (vt.displayWidth % 2 || vt.displayHeight % 2) { o.width = evenDown(vt.displayWidth); o.height = evenDown(vt.displayHeight); o.fit = 'fill'; }
      return o;
    };
    const audio = at => {
      const a = it.info.atracks.find(x => x.id === at.id);
      if (aOK.includes(at.codec)) return {};
      if (!a || !a.dec || !aEnc) return { discard: true };
      return { codec: aEnc, bitrate: 192000, forceTranscode: true, ...(aEnc === 'opus' ? { sampleRate: 48000 } : {}), ...((a.ch || 2) > 2 ? { numberOfChannels: 2 } : {}) };
    };
    try {
      conv = await M.Conversion.init({ input, output, ...trimOpt(X), video, audio });
      if (!conv.isValid) throw new Error(T('cantConvert') + ' (' + conv.discardedTracks.map(d => d.reason).join(', ') + ')');
      conv.onProgress = (p, done) => { const e = el(); prog(it, p, e, done && e > 1 ? dec((done / e).toFixed(1)) + '×' : '—'); };
      await conv.execute();
    } catch (e) {
      if (s) { try { await s.w.abort?.(); } catch (x) {} if (sink.handle) try { await s.fh.remove(); } catch (x) {} else try { await sink.dir.removeEntry(name); } catch (x) {} }
      if (!copyV && hw === 'prefer-hardware' && isEncoderError(e) && tries < 1) { BAD.add('avc-hw'); continue; }
      throw e;
    } finally { conv = null; try { input.dispose(); } catch (e) {} }
    if (cancelled) throw new Error('cancelado');
    const out = await finishOut(it, s, target, name, F.mime);
    out.note = [copyV ? T('convNoteCopy', { f: F.ext.toUpperCase() }) : T('convNoteEnc', { f: F.ext.toUpperCase(), c: CODEC_LBL[vEnc] || vEnc }), it.info.subs ? T('subsLost') : '', T('tookTime', { d: t(el()) })].filter(Boolean).join('. ') + '.';
    out.cmp = !copyV;
    return out;
  }
}
// GIF a video (MP4 o WebM): pesa mucho menos y se ve igual
async function runGifVideo(it, sink) {
  const t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
  const info = ctxOf(it).info, F = VFMT[opt.cv.gif], W = evenDown(info.w), H = evenDown(info.h), name = convName(it, F.ext);
  let codec = F.v;
  try { if (!await M.canEncodeVideo(codec, { width: W, height: H })) codec = await M.getFirstEncodableVideoCodec(F.make(false).getSupportedVideoCodecs(), { width: W, height: H }); } catch (e) {}
  if (!codec) throw new Error(T('cantConvert'));
  const loops = info.total < 3000 ? Math.min(10, Math.ceil(3000 / info.total)) : 1;   // un GIF muy corto se repite para que dure al menos 3 s
  phase(T('convEncode', { c: CODEC_LBL[codec] || codec }));
  const s = await openSink(sink, name, F.mime);
  const target = s ? new M.StreamTarget(s.w, { chunked: true }) : new M.BufferTarget();
  const output = new M.Output({ format: F.make(s), target });
  const cv = new OffscreenCanvas(W, H), cx = cv.getContext('2d');
  const src = new M.CanvasSource(cv, { codec, bitrate: M.QUALITY_HIGH, keyFrameInterval: 2 });
  output.addVideoTrack(src);
  try {
    await output.start();
    let ts = 0; const N = info.n * loops;
    for (let r = 0, k = 0; r < loops; r++) for (let i = 0; i < info.n; i++, k++) {
      if (cancelled) throw new Error('cancelado');
      const { image } = await info.dec.decode({ frameIndex: i });
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H); cx.drawImage(image, 0, 0, W, H); image.close();
      const d = Math.max(0.02, info.dur[i] / 1000);
      await src.add(ts, d); ts += d;
      if (k % 4 === 0) prog(it, k / N, el(), '—');
    }
    src.close();
    await output.finalize();
  } catch (e) {
    try { await output.cancel(); } catch (x) {}
    if (s) { try { await s.w.abort?.(); } catch (x) {} }
    throw e;
  }
  const out = await finishOut(it, s, target, name, F.mime);
  out.note = T('gifVideoNote', { f: F.ext.toUpperCase(), w: W, h: H, d: t(el()) }) + (loops > 1 ? ' ' + T('gifLooped', { n: loops }) : '');
  out.cmp = false;
  return out;
}

// ---------- imágenes: guardar en cualquier formato ----------
const flatten = c => { const o = new OffscreenCanvas(c.width, c.height), x = o.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, o.width, o.height); x.drawImage(c, 0, 0); return o; };
function rotateCanvas(c, deg) {
  deg = ((deg % 360) + 360) % 360; if (!deg) return c;
  const sw = deg % 180 !== 0, o = new OffscreenCanvas(sw ? c.height : c.width, sw ? c.width : c.height), x = o.getContext('2d');
  x.translate(o.width / 2, o.height / 2); x.rotate(deg * Math.PI / 180); x.drawImage(c, -c.width / 2, -c.height / 2);
  return o;
}
function makeBmp(c) {
  const d = flatten(c).getContext('2d').getImageData(0, 0, c.width, c.height), w = d.width, h = d.height, px = d.data;
  const row = (w * 3 + 3) & ~3, size = 54 + row * h, buf = new ArrayBuffer(size), v = new DataView(buf), u = new Uint8Array(buf);
  v.setUint16(0, 0x4d42, true); v.setUint32(2, size, true); v.setUint32(10, 54, true); v.setUint32(14, 40, true);
  v.setInt32(18, w, true); v.setInt32(22, h, true); v.setUint16(26, 1, true); v.setUint16(28, 24, true); v.setUint32(34, row * h, true); v.setInt32(38, 2835, true); v.setInt32(42, 2835, true);
  for (let y = 0; y < h; y++) { let o = 54 + (h - 1 - y) * row, p = y * w * 4; for (let x = 0; x < w; x++, p += 4) { u[o++] = px[p + 2]; u[o++] = px[p + 1]; u[o++] = px[p]; } }
  return new Blob([buf], { type: 'image/bmp' });
}
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
async function makeIco(c) {
  const pngs = [];
  for (const s of ICO_SIZES) {
    // se achica por pasos para que el ícono pequeño no quede pixelado
    let src = c; while (Math.max(src.width, src.height) > s * 2) { const h2 = new OffscreenCanvas(Math.max(1, Math.round(src.width / 2)), Math.max(1, Math.round(src.height / 2))), hx = h2.getContext('2d'); hx.imageSmoothingQuality = 'high'; hx.drawImage(src, 0, 0, h2.width, h2.height); src = h2; }
    const o = new OffscreenCanvas(s, s), x = o.getContext('2d'), k = Math.min(s / src.width, s / src.height), w = src.width * k, h = src.height * k;
    x.imageSmoothingQuality = 'high'; x.drawImage(src, (s - w) / 2, (s - h) / 2, w, h);
    pngs.push(new Uint8Array(await (await o.convertToBlob({ type: 'image/png' })).arrayBuffer()));
  }
  const n = ICO_SIZES.length, head = new DataView(new ArrayBuffer(6 + 16 * n));
  head.setUint16(2, 1, true); head.setUint16(4, n, true);
  let off = 6 + 16 * n;
  ICO_SIZES.forEach((s, i) => { const e = 6 + i * 16; head.setUint8(e, s & 255); head.setUint8(e + 1, s & 255); head.setUint16(e + 4, 1, true); head.setUint16(e + 6, 32, true); head.setUint32(e + 8, pngs[i].length, true); head.setUint32(e + 12, off, true); off += pngs[i].length; });
  return new Blob([head.buffer, ...pngs], { type: 'image/x-icon' });
}
// PDF sencillo: una página por imagen, del mismo tamaño que la imagen (el lado largo mide lo que una hoja A4)
async function pdfPage(c) {
  const jpg = new Uint8Array(await (await flatten(c).convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer());
  const k = 842 / Math.max(c.width, c.height);
  return { jpg, w: c.width, h: c.height, pw: +(c.width * k).toFixed(2), ph: +(c.height * k).toFixed(2) };
}
function makePdf(pages) {
  const enc = new TextEncoder(), parts = [], offs = []; let len = 0;
  const push = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (id, body) => { offs[id] = len; push(id + ' 0 obj\n'); body(); push('\nendobj\n'); };
  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  const n = pages.length, total = 3 + n * 3;
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Kids [${pages.map((_, i) => (3 + i * 3) + ' 0 R').join(' ')}] /Count ${n} >>`));
  pages.forEach((p, i) => {
    const pid = 3 + i * 3, cs = `q ${p.pw} 0 0 ${p.ph} 0 0 cm /Im0 Do Q`;
    obj(pid, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.pw} ${p.ph}] /Resources << /XObject << /Im0 ${pid + 2} 0 R >> >> /Contents ${pid + 1} 0 R >>`));
    obj(pid + 1, () => push(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
    obj(pid + 2, () => { push(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpg.length} >>\nstream\n`); push(p.jpg); push('\nendstream'); });
  });
  const xref = len;
  push(`xref\n0 ${total}\n0000000000 65535 f \n` + offs.slice(1, total).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
const IMG_MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', bmp: 'image/bmp', ico: 'image/x-icon', pdf: 'application/pdf' };
async function encodeImage(c, k, alpha) {
  if (k === 'jpg') return flatten(c).convertToBlob({ type: 'image/jpeg', quality: 0.92 });
  if (k === 'png') return c.convertToBlob({ type: 'image/png' });
  if (k === 'webp') return c.convertToBlob({ type: 'image/webp', quality: 0.9 });
  if (k === 'avif') return toAvif(c, 60, alpha);
  if (k === 'bmp') return makeBmp(c);
  if (k === 'ico') return makeIco(c);
  if (k === 'pdf') return makePdf([await pdfPage(c)]);
  // GIF de un solo cuadro
  const src = { n: 1, dur: [100], w: c.width, h: c.height, alpha, total: 100, draw: async (i, cx, w2, h2) => { cx.clearRect(0, 0, w2, h2); cx.drawImage(c, 0, 0, w2, h2); } };
  return new Blob([(await gifEncode(src, { scale: 1, step: 1, colors: 256, tol: 0 }, [0])).bytes], { type: 'image/gif' });
}
// Al recortar o girar una imagen se guarda en su mismo formato (HEIC, TIFF y otros raros pasan a JPG, o PNG si tienen transparencia)
const cmpFmt = it => { const v = $('imgFmt').value; return v !== 'same' ? v : keepFmt(it, ['jpg', 'png', 'webp', 'avif'], it.info.alpha ? 'webp' : 'jpg').replace('jpg', 'jpeg'); };
const editFmt = it => keepFmt(it, ['jpg', 'png', 'webp', 'avif', 'bmp'], it.info.alpha ? 'png' : 'jpg');
// de un GIF, el cuadro elegido (o el primero)
async function gifStill(it) {
  const { image } = await it.info.dec.decode({ frameIndex: gifAt(it, ctxOf(it).a) });
  const c = new OffscreenCanvas(it.info.w, it.info.h); c.getContext('2d').drawImage(image, 0, 0); image.close();
  return c;
}
async function runPdf(list, sink) {
  const t0 = performance.now(), el = () => (performance.now() - t0) / 1000, pages = [];
  phase(T('pdfWorking'));
  for (let i = 0; i < list.length; i++) {
    if (cancelled) throw new Error('cancelado');
    pages.push(await pdfPage(cropCanvas(list[i].info.bmp, ctxOf(list[i]))));
    prog(list[0], (i + 1) / list.length * 0.95, el(), '—');
  }
  const out = await writeOut(list[0], sink, makePdf(pages), T('pdfName') + '.pdf', 'application/pdf');
  out.note = T('pdfNote', { n: pages.length, d: t(el()) });
  return out;
}

// ---------- ajustes guardados, favoritos e historial ----------
const CTL = ['res', 'vfmt', 'fps', 'mute', 'gmax', 'speed', 'afx', 'bgModel', 'bgFill', 'bgColor', 'upScale', 'imgFmt', 'imgMax', 'frMode', 'frEvery', 'frFmt', 'notify', 'pdfOne', 'stkBg', 'stkBorder', 'stkFit', 'stkQual'];
// el modo se guarda en los favoritos; al abrir la página se empieza en el inicio (o en el modo de la dirección)
const snap = () => ({ goal, opt: JSON.parse(JSON.stringify(opt)), ctl: Object.fromEntries(CTL.map(id => [id, $(id).type === 'checkbox' ? $(id).checked : $(id).value])) });
function applySnap(sn) {
  if (!sn) return;
  if (sn.opt) { const { act, cv, ...rest } = sn.opt; Object.assign(opt, rest); opt.cv = { ...CV0, ...(cv || {}) }; }
  if (sn.ctl && sn.ctl.vfmt && !(sn.opt && sn.opt.vf)) opt.vf = { c: sn.ctl.vfmt, e: 'same' };   // guardado antes de la 5.3
  for (const [id, v] of Object.entries(sn.ctl || {})) {
    const e = $(id); if (!e) continue;
    if (e.type === 'checkbox') e.checked = !!v && (id !== 'notify' || (!!window.Notification && Notification.permission === 'granted'));
    else if (e.tagName !== 'SELECT' || [...e.options].some(o => o.value === String(v))) e.value = v;
  }
}
let saveT = null;
function saveSettings() { clearTimeout(saveT); saveT = setTimeout(() => store.set('ajustes', snap()), 200); }
// los favoritos viven en el panel: un toque pone las opciones y va al modo
function renderFavs() {
  const f = store.get('favoritos') || [];
  show('mine', f.length > 0);
  setHTML($('favs'), f.map((x, i) => `<div class="fav"><button class="nv" data-fav="${i}">${ICON[x.s && x.s.goal] ? icon(x.s.goal) : ''}<span>${esc(x.name)}</span></button><button class="x" data-fdel="${i}" aria-label="${esc(T('delFav', { n: x.name }))}">${XICON}</button></div>`).join(''));
}
const favForm = on => { show('favForm', on); show('favSave', !on); $('favRow').querySelector('.i').classList.toggle('hidden', on); };
$('favSave').addEventListener('click', () => { favForm(true); $('favName').value = ''; $('favName').focus(); });
const favOk = () => {
  const n = $('favName').value.trim(); if (!n) return;
  const f = (store.get('favoritos') || []).filter(x => x.name !== n); f.push({ name: n, s: snap() }); store.set('favoritos', f.slice(-12));
  favForm(false); renderFavs(); toast(T('favDone', { n }));
};
$('favOk').addEventListener('click', favOk);
$('favName').addEventListener('keydown', e => { if (e.key === 'Enter') favOk(); if (e.key === 'Escape') favForm(false); });
$('favs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (busy) return toast(T('busyNow'));
  const f = store.get('favoritos') || [];
  if (b.dataset.fav != null) { const x = f[+b.dataset.fav]; if (x) { applySnap(x.s); if (x.s.goal && GOALS[x.s.goal]) nav(x.s.goal); else closeMenu(); render(); redraw(); } }
  else if (b.dataset.fdel != null) { f.splice(+b.dataset.fdel, 1); store.set('favoritos', f); renderFavs(); }
});
function addHist(n, j, a, b) { const h = store.get('historial') || []; h.unshift({ n, j, a, b, d: Date.now() }); store.set('historial', h.slice(0, 40)); renderHist(); }
function renderHist() {
  const h = store.get('historial') || [], now = new Date(), L = window.LANG === 'es' ? 'es' : 'en';
  const hour = new Intl.DateTimeFormat(L, { timeStyle: 'short' }), day = new Intl.DateTimeFormat(L, { day: 'numeric', month: 'short' });
  show('histFoot', h.length > 0);
  setHTML($('hist'), h.length ? h.map(x => { const d = new Date(x.d); return `<li title="${esc(T('job_' + x.j))}">${icon(JOB_GOAL[x.j] || 'compress')}<span class="hn">${esc(x.n)}</span><span class="hm">${fmt(x.a)} → <b>${fmt(x.b)}</b></span><span class="hd">${esc((d.toDateString() === now.toDateString() ? hour : day).format(d))}</span></li>`; }).join('') : `<li class="none">${esc(T('histNone'))}</li>`);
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
if (!window.Notification) show('notifyBox', false);
async function notifyDone(title, body, secs) {
  if (document.hidden) document.title = '✓ ' + pageTitle();
  if (!$('notify').checked || !window.Notification || Notification.permission !== 'granted' || (!document.hidden && secs < 20)) return;
  try { const r = await navigator.serviceWorker?.getRegistration(); if (r) { await r.showNotification(title, { body, icon: 'icon-192.png', tag: 'compresor' }); return; } } catch (e) {}
  try { new Notification(title, { body, icon: 'icon-192.png' }); } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = pageTitle(); });

// ---------- archivos compartidos desde otra app (Android: Compartir → Kuma) ----------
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
// la dirección puede traer el modo (…/#comprimir)
const goal0 = goalOf(location.hash);
if (goal0) setGoal(goal0); else render();
}
