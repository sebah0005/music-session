import * as db from './store.js';
import * as au from './engine.js';
import { wav, readWav, zip, unzip } from './files.js';
import { toInt16 } from './dsp.js';
const { uid, clipEnd, songEnd, COLORS, FX0 } = db;

const $ = (q, e = document) => e.querySelector(q), $$ = (q, e = document) => [...e.querySelectorAll(q)], app = $('#app');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const I = Object.fromEntries(Object.entries({
  back: '<path d="M15 5l-7 7 7 7"/>', undo: '<path d="M8 5L4 9l4 4M4 9h10a6 6 0 010 12h-3"/>', redo: '<path d="M16 5l4 4-4 4M20 9H10a6 6 0 000 12h3"/>',
  more: '<circle class="f" cx="5" cy="12" r="2"/><circle class="f" cx="12" cy="12" r="2"/><circle class="f" cx="19" cy="12" r="2"/>', plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  file: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', out: '<path d="M12 15V4M7 9l5-5 5 5M5 20h14"/>', magnet: '<path d="M6 4v8a6 6 0 0012 0V4h-4v8a2 2 0 01-4 0V4zM6 8h4M14 8h4"/>',
  play: '<path class="f" d="M7 4l13 8-13 8z"/>', pause: '<path class="f" d="M6 4h4v16H6zM14 4h4v16h-4z"/>', prev: '<path d="M15 6l-6 6 6 6M6 5v14"/>', next: '<path d="M9 6l6 6-6 6M18 5v14"/>', start: '<path class="f" d="M19 5v14L8 12z"/><path d="M6 5v14"/>',
  metro: '<path d="M9 3h6l4 18H5zM12 15l6-9M7 15h10"/>', mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>', note: '<path d="M6 3h9l4 4v14H6zM9 11h7M9 15h7M9 7h3"/>',
  cut: '<circle cx="6" cy="7" r="3"/><circle cx="6" cy="17" r="3"/><path d="M8.500 8.500L20 17M8.500 15.500L20 7"/>', dup: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>', del: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>', mix: '<path d="M6 4v16M12 4v16M18 4v16"/><circle class="f" cx="6" cy="15" r="3"/><circle class="f" cx="12" cy="8" r="3"/><circle class="f" cx="18" cy="13" r="3"/>', vol: '<path d="M4 9v6h4l5 4V5L8 9zM17 9a4 4 0 010 6M19.500 6a8 8 0 010 12"/>', chev: '<path d="M7 10l5 5 5-5"/>', fade: '<path d="M3 19L10 6h4l7 13z"/>',
}).map(([k, v]) => [k, `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${v}</svg>`]));
const btn = (act, icon, label, extra = '') => `<button class="ic" data-a="${act}" aria-label="${label}" title="${label}" ${extra}>${I[icon]}</button>`;
const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem('ms.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('ms.' + k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } } };
const S = { p: null, track: null, clip: null, pos: 0, pps: ls.get('zoom', 40), panel: null, tab: 'fx', note: 0, rec: null, busy: false, undo: [], redo: [], raw: new Map(), monitor: false, mics: [] };

// ---------- avisos y diálogos ----------
let toastT;
function toast(msg, act, fn) { const t = $('#toast'); t.innerHTML = `<span>${esc(msg)}</span>${act ? `<button>${act}</button>` : ''}`; if (act) $('button', t).onclick = () => { t.className = ''; fn(); }; t.className = 'on'; clearTimeout(toastT); toastT = setTimeout(() => t.className = '', act ? 6500 : 4200); }
const dlg = $('#dlg'); let dlgDone = null;
dlg.addEventListener('close', () => { const d = dlgDone; dlgDone = null; d?.(null); });
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
function ask(html, { ok, bad, list } = {}) {
  return new Promise(res => {
    dlg.innerHTML = `<form>${html}${list ? `<div class="list">${list.map(([v, l, i, b]) => `<button type="button" class="btn ${b ? 'bad' : ''}" value="${v}">${I[i] || ''}${esc(l)}</button>`).join('')}</div>` : ''}<div class="act"><button type="button" class="btn" value="">${ok ? 'Cancelar' : 'Cerrar'}</button>${ok ? `<button class="btn ${bad ? 'bad' : 'main'}">${ok}</button>` : ''}</div></form>`;
    const end = v => { dlgDone = null; dlg.close(); res(v); }, f = $('form', dlg);
    f.onsubmit = e => { e.preventDefault(); end(Object.fromEntries($$('[name]', f).map(x => [x.name, x.value]))); };
    $$('button[type=button]', f).forEach(b => b.onclick = () => end(b.value || null));
    dlgDone = res; dlg.showModal(); const i = $('input', f); if (i) { i.focus(); i.select(); }
  });
}
const fail = e => { console.error(e); toast(e?.name === 'QuotaExceededError' ? 'No queda espacio en el dispositivo. Guarda una copia y borra proyectos viejos.' : e?.message && /^[A-ZÁÉÍÓÚ].*\.$/.test(e.message) ? e.message : 'Algo falló. Inténtalo de nuevo.'); };

// ---------- guardar archivos ----------
const dlp = window.claude?.use?.('downloads').catch(() => null);
const inClaude = !!window.claude || window.top !== window;
async function saveFile(blob, name) {
  const dl = dlp && await Promise.race([dlp, new Promise(r => setTimeout(r, 8000))]);
  if (dl) { try { await dl.save({ filename: name, data: blob }); toast('Archivo guardado'); } catch (e) { if (e.code !== 'declined') toast(e.code === 'host_unavailable' ? 'Aquí no se pueden guardar archivos. Abre la app en el navegador.' : 'No se pudo guardar el archivo.'); } return; }
  if (inClaude) return toast('Aquí no se pueden guardar archivos. Abre la página en el navegador.');
  const f = new File([blob], name, { type: blob.type });
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [f] })) {
    // Preparar el archivo tarda más de lo que dura el permiso del toque: se pide otro.
    if (!await ask(`<h2>Tu archivo está listo</h2><p>${esc(name)}</p>`, { ok: 'Guardar o enviar' })) return;
    try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const safe = s => s.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Music Session';
async function backup(id) {
  toast('Preparando la copia…'); const p = id === S.p?.id ? S.p : await db.getProject(id), files = [{ name: 'proyecto.json', data: new TextEncoder().encode(JSON.stringify(p, null, 1)) }];
  for (const a of new Set(p.tracks.flatMap(t => t.clips.map(c => c.audioId)))) { const r = await db.getAudio(a); if (r) files.push({ name: `audio/${a}.wav`, data: wav(r.chs.map(b => new Int16Array(b)), r.sr) }); }
  await saveFile(zip(files), `${safe(p.name)} (copia).zip`);
}
async function restore(file) {
  let z, p; try { z = await unzip(new Uint8Array(await file.arrayBuffer())); p = db.migrate(JSON.parse(new TextDecoder().decode(z['proyecto.json']))); if (!Array.isArray(p.tracks)) throw 0; } catch { return toast('Ese archivo no es una copia de Music Session.'); }
  p.id = uid(); const ids = {};
  for (const t of p.tracks) for (const c of t.clips) if (!ids[c.audioId]) { const f = z[`audio/${c.audioId}.wav`]; if (!f) continue; const w = readWav(f); ids[c.audioId] = uid(); await db.saveAudio({ id: ids[c.audioId], projectId: p.id, sr: w.sr, chs: w.chs.map(x => x.buffer) }); }
  for (const t of p.tracks) t.clips = t.clips.filter(c => ids[c.audioId]).map(c => ({ ...c, audioId: ids[c.audioId] }));
  p.updated = Date.now(); await db.saveProject(p); toast(`«${p.name}» restaurado`); home();
}
const pick = (accept, multiple) => new Promise(r => { const i = $('#pick'); i.accept = accept; i.multiple = multiple; i.value = ''; i.onchange = () => r([...i.files]); i.click(); });

// ---------- inicio ----------
const mmss = s => { s = Math.max(0, s); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
const ago = t => { const d = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5); return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : d < 30 ? `hace ${d} días` : new Date(t).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' }); };
const reel = x => `<g transform="translate(${x} 104)"><circle r="21" fill="#f8f1ec"/><circle r="13" fill="#1a1118"/>${[0, 60, 120, 180, 240, 300].map(a => `<rect x="-2.500" y="-21" width="5" height="9" fill="#1a1118" transform="rotate(${a})"/>`).join('')}</g>`;
const tape = c => `<svg class="k" viewBox="0 0 320 204" aria-hidden="true"><rect width="320" height="204" rx="15" fill="#2c2029"/><path d="M15 0h290a15 15 0 0115 15v3a15 15 0 00-15-15H15A15 15 0 000 18v-3A15 15 0 0115 0z" fill="#6b5763"/><rect x="22" y="16" width="276" height="134" rx="9" fill="${c}"/><path d="M22 118h276v23a9 9 0 01-9 9H31a9 9 0 01-9-9z" fill="#1a1118" opacity=".22"/><rect x="34" y="23" width="252" height="32" rx="4" fill="#fffaf5"/><path d="M40 49h240" stroke="#1a1118" stroke-opacity=".25"/><rect x="70" y="72" width="180" height="64" rx="32" fill="#1a1118"/><rect x="130" y="86" width="60" height="36" rx="4" fill="#4b3a45"/><path d="M130 86h26l-14 36h-12z" fill="#7a6470"/>${reel(106)}${reel(214)}<path d="M66 204l9-37h170l9 37z" fill="#1a1118"/><g fill="#8d7784"><circle cx="100" cy="187" r="5"/><circle cx="220" cy="187" r="5"/><circle cx="11" cy="11" r="3.500"/><circle cx="309" cy="11" r="3.500"/><circle cx="11" cy="193" r="3.500"/><circle cx="309" cy="193" r="3.500"/></g></svg>`;
async function home() {
  await leave(); $('#toast').className = ''; const ps = await db.listProjects(), ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
  app.innerHTML = `<div class="home"><header class="hero"><h1>Music<br>Session</h1><div><button class="btn main" data-a="new">${I.plus}Nuevo proyecto</button><button class="btn" data-a="restore">${I.file}Abrir copia</button></div></header>
  ${ps.length ? `<section class="tapes ${ps.length > 1 ? 'many' : ''}" aria-label="Proyectos">${ps.map(p => `<article class="tape" data-id="${esc(p.id)}"><button class="open" data-a="open" aria-label="Abrir ${esc(p.name)}">${tape(COLORS.includes(p.color) ? p.color : COLORS[0])}<b><span>${esc(p.name)}</span></b></button><div class="m"><span>${p.tracks.length} ${p.tracks.length === 1 ? 'pista' : 'pistas'} · ${mmss(songEnd(p))} · ${Number(p.bpm)} bpm<br>${ago(p.updated)}</span>${btn('tapeMenu', 'more', `Opciones de ${esc(p.name)}`)}</div></article>`).join('')}</section>`
    : `<section class="first tape"><button class="open" data-a="new" aria-label="Crear tu primer proyecto">${tape('#ffc145')}<b><span>Tu primera canción</span></b></button><p>Ponle nombre, elige el tempo y graba la primera pista. Todo se queda guardado en este dispositivo.</p></section>`}
  ${db.volatile ? '<p class="hint"><b>Este navegador no deja guardar.</b> Lo que grabes se pierde al cerrar. Sal del modo privado o usa otro navegador.</p>' : !inClaude && ios && !navigator.standalone ? '<p class="hint"><b>Instálala para no perder nada.</b> En Safari toca Compartir y luego «Añadir a pantalla de inicio». Sin instalar, iOS puede borrar los proyectos tras unos días sin abrirla.</p>' : inClaude && ps.length ? '<p class="hint"><b>Guarda copias de lo importante.</b> Los proyectos viven solo en este navegador y podría borrarlos si limpias sus datos o pasas días sin entrar. La copia está en ⋯.</p>' : ''}</div>`;
}
async function create() {
  const f = await ask(`<h2>Nuevo proyecto</h2><label for="f-n">Nombre</label><input class="tx" id="f-n" name="name" maxlength="60" autocomplete="off" value="Canción ${(await db.listProjects()).length + 1}"><label for="f-b">Tempo (bpm)</label><input class="tx" id="f-b" name="bpm" type="number" inputmode="numeric" min="30" max="260" value="100"><label for="f-c">Compás</label><select id="f-c" name="beats">${[2, 3, 4, 6].map(n => `<option value="${n}" ${n === 4 ? 'selected' : ''}>${n}/${n === 6 ? 8 : 4}</option>`).join('')}</select>`, { ok: 'Crear' });
  if (!f) return; const p = db.newProject(f.name.trim() || 'Sin nombre', clamp(Math.round(+f.bpm) || 100, 30, 260), +f.beats); await db.saveProject(p); navigator.storage?.persist?.().catch?.(() => {}); open(p.id);
}
async function tapeMenu(id) {
  const p = await db.getProject(id), a = await ask(`<h2>${esc(p.name)}</h2>`, { list: [['ren', 'Cambiar nombre', 'note'], ['bak', 'Guardar copia', 'out'], ['del', 'Eliminar proyecto', 'del', 1]] });
  if (a === 'ren') { const f = await ask(`<h2>Cambiar nombre</h2><label for="f-n">Nombre</label><input class="tx" id="f-n" name="name" maxlength="60" value="${esc(p.name)}">`, { ok: 'Guardar' }); if (f?.name.trim()) { p.name = f.name.trim(); await db.saveProject(p); home(); } }
  if (a === 'bak') await backup(id);
  if (a === 'del' && await ask(`<h2>¿Eliminar «${esc(p.name)}»?</h2><p>Se borran sus pistas, grabaciones y letras. No se puede deshacer.</p>`, { ok: 'Eliminar', bad: 1 })) { await db.deleteProject(id); home(); }
}

// ---------- abrir, guardar, deshacer ----------
async function open(id) {
  const p = await db.getProject(id); if (!p) return home();
  db.cleanAudio(p).catch(() => {}); Object.assign(S, { p, track: p.tracks[0]?.id || null, clip: null, pos: 0, panel: null, note: 0, undo: [], redo: [], raw: new Map() }); au.forget(); ls.set('open', id); editor();
}
async function leave() { if (S.rec) await stopRec(); if (!S.p) return; au.stop(); au.closeMic(); await flush(); S.p = null; ls.set('open', null); }
let saveT; const flush = async () => { clearTimeout(saveT); if (S.p && S.dirty) { S.dirty = false; try { await db.saveProject(S.p); } catch (e) { S.dirty = true; fail(e); } } };
const save = () => { S.p.updated = Date.now(); S.dirty = true; clearTimeout(saveT); saveT = setTimeout(flush, 350); };
const snap = () => { const { notes, ...r } = S.p; return JSON.stringify(r); };
const mark = () => { S.undo.push(snap()); if (S.undo.length > 80) S.undo.shift(); S.redo = []; };
const T = () => S.p.tracks.find(t => t.id === S.track), C = () => { for (const t of S.p.tracks) { const c = t.clips.find(c => c.id === S.clip); if (c) return [t, c]; } return []; };
/** Todo cambio pasa por aquí: guarda para deshacer, aplica, dibuja y, si suena, lo actualiza. */
function edit(fn) { if (S.rec || S.busy) return false; mark(); if (fn() === false) { S.undo.pop(); return false; } after(); return true; }
function after() { save(); draw(); replay(); }
function travel(a, b) { if (S.rec || !a.length) return; b.push(snap()); S.p = { ...JSON.parse(a.pop()), notes: S.p.notes }; if (!T()) S.track = S.p.tracks[0]?.id || null; if (!C()[1]) S.clip = null; after(); panel(); }
let replayT; function replay() { clearTimeout(replayT); if (au.isPlaying() && !S.rec) replayT = setTimeout(async () => { if (au.isPlaying() && !S.rec) { S.pos = au.position(); await play(); } }, 90); }

// ---------- editor ----------
const HW = () => matchMedia('(min-width:760px)').matches ? 210 : 116;
const spb = () => 60 / S.p.bpm, grid = () => { const b = spb(); return b * S.pps > 110 ? b / 4 : b * S.pps > 55 ? b / 2 : b * S.pps < 9 ? b * S.p.beats : b; };
const snapT = t => Math.max(0, S.p.snap ? Math.round(t / grid()) * grid() : t);
const X = t => t * S.pps, len = () => Math.max(songEnd(S.p) + 40, 90, S.pos + 30);
function editor() {
  app.innerHTML = `<div class="ed"><header class="top"></header><div class="bar" role="toolbar" aria-label="Edición"></div><div class="stage"><div class="tl" tabindex="-1"><div class="in"><div class="ruler"><div class="clock"><b></b><small></small></div><div class="marks" data-a="none"></div></div><div class="lanes"></div><div class="ph"></div></div></div></div><div class="scrub">${btn('prevBar', 'prev', 'Un compás atrás')}<div class="sb" role="slider" tabindex="0" aria-label="Punto de la canción" aria-valuemin="0"><canvas></canvas><div class="sv"></div><div class="sh"><span></span></div></div>${btn('nextBar', 'next', 'Un compás adelante')}</div><footer class="trans"></footer></div>`;
  const tl = $('.tl'); tl.addEventListener('scroll', () => { if (!S.raf) { S.raf = 1; requestAnimationFrame(() => { S.raf = 0; if (S.p) { waves(); marks(); view(); } }); } }, { passive: true });
  gestures(tl); scrubber(); draw(); loadWaves();
}
function draw() {
  if (!S.p || !$('.ed')) return; const p = S.p, [, clip] = C(), foc = document.activeElement?.id;
  $('.top').innerHTML = `${btn('home', 'back', 'Volver a proyectos')}<h1><button data-a="rename">${esc(p.name)}</button></h1><button class="bpm" data-a="p:tempo" aria-label="Tempo ${p.bpm}">${p.bpm} <small>bpm</small></button>${btn('undo', 'undo', 'Deshacer', S.undo.length ? '' : 'disabled')}${btn('redo', 'redo', 'Rehacer', S.redo.length ? '' : 'disabled')}${btn('menu', 'more', 'Exportar y más')}`;
  const chip = (a, i, l, x = '') => `<button class="chip" data-a="${a}" ${x}>${I[i]}${l}</button>`;
  $('.bar').innerHTML = clip ? chip('split', 'cut', 'Dividir') + chip('dup', 'dup', 'Duplicar') + chip('del', 'del', 'Eliminar').replace('class="chip', 'class="chip bad') + chip('p:clip', 'fade', 'Ajustar') + chip('unsel', 'x', 'Listo')
    : chip('add', 'plus', 'Pista') + chip('p:mixer', 'mix', 'Mezcla', `aria-pressed="${S.panel === 'mixer'}"`) + chip('import', 'file', '<span class="lg">Importar</span>', 'aria-label="Importar audio"') + chip('snap', 'magnet', '<span class="lg">Imán</span>', `aria-label="Imán: ajustar a la cuadrícula" ` + `aria-pressed="${p.snap}"`) + '<i></i>' + `<button class="chip" data-a="zout" aria-label="Alejar">${I.minus}</button><button class="chip" data-a="zin" aria-label="Acercar">${I.plus}</button>`;
  const inn = $('.in'); inn.style.width = `calc(var(--hw) + ${X(len())}px)`; inn.style.setProperty('--beat', X(spb()) >= 7 ? X(spb()) + 'px' : '100000px'); inn.style.setProperty('--bar', X(spb() * p.beats) + 'px');
  $('.lanes').innerHTML = p.tracks.map(t => { const f = fxNames(t.fx); return `<section class="lane ${t.id === S.track ? 'sel' : ''} ${t.mute || (!t.solo && p.tracks.some(x => x.solo)) ? 'off' : ''}" data-t="${t.id}" style="--c:${COLORS.includes(t.color) ? t.color : COLORS[0]}"><div class="th"><button class="n" data-a="track" aria-label="${esc(t.name)}: mezcla y efectos"><span>${esc(t.name)}</span><em title="Se graba aquí"></em></button><div class="fxs">${f.length ? esc(f.join(', ')) : 'Sin efectos'}</div><div class="ms"><button class="mu" data-a="mute" aria-pressed="${t.mute}" aria-label="Silenciar ${esc(t.name)}"><s>M</s></button><button class="so" data-a="solo" aria-pressed="${t.solo}" aria-label="Solo ${esc(t.name)}"><s>S</s></button><input type="range" class="mv" id="v-${t.id}" data-k="db" data-t="${t.id}" min="-48" max="30" step=".5" value="${t.db}" style="--v:${(t.db + 48) / .78}%" aria-label="Volumen de ${esc(t.name)}"></div><div class="vu"><i></i></div></div><div class="area">${t.clips.map(c => `<div class="clip ${c.id === S.clip ? 'sel' : ''} ${X(c.dur) < 70 ? 'tiny' : ''}" role="button" aria-label="Clip de ${esc(t.name)} en ${mmss(c.start)}" data-c="${c.id}" style="left:${X(c.start)}px;width:${Math.max(3, X(c.dur))}px"><canvas></canvas><div class="g a"></div><div class="g z"></div></div>`).join('')}</div></section>`; }).join('');
  $('.stage .empty')?.remove();
  if (!p.tracks.length && !S.rec) $('.stage').insertAdjacentHTML('beforeend', `<div class="empty"><h2>Graba tu primera pista</h2><p>Toca el botón rojo y toca o canta después de la cuenta. También puedes traer un audio que ya tengas.</p><div><button class="btn main" data-a="add">${I.plus}Añadir pista</button><button class="btn" data-a="import">${I.file}Importar audio</button></div></div>`);
  trans(); marks(); waves(); mini(); head(); waiting(); if (foc?.startsWith('v-')) document.getElementById(foc)?.focus();
}
function trans() {
  const on = au.isPlaying() && !S.rec; document.querySelector('.ed').classList.toggle('rec', !!S.rec);
  $('.trans').innerHTML = btn('zero', 'start', 'Ir al principio') + `<button class="ic play" data-a="play" aria-label="${on ? 'Pausar' : 'Reproducir'}">${I[on ? 'pause' : 'play']}</button><button class="recb" data-a="rec" aria-label="${S.rec ? 'Detener grabación' : 'Grabar'}"></button>` + btn('metro', 'metro', 'Metrónomo', `aria-pressed="${S.p.metro}"`) + btn('p:mic', 'mic', 'Micrófono y escucha', `aria-pressed="${S.panel === 'mic'}"`) + btn('p:notes', 'note', 'Letras', `aria-pressed="${S.panel === 'notes'}"`);
}
function marks() {
  const tl = $('.tl'), m = $('.marks'); if (!m) return; const bar = spb() * S.p.beats; let k = 1; while (X(bar) * k < 46) k *= 2;
  let h = ''; for (let i = Math.floor(tl.scrollLeft / X(bar) / k) * k; X(i * bar) < tl.scrollLeft + tl.clientWidth; i += k) h += `<span style="left:${X(i * bar)}px">${i + 1}</span>`; m.innerHTML = h;
}
function head() { const p = !S.scrub && (S.rec || au.isPlaying()) ? au.position() : S.pos; S.pos = p; $('.ph').style.transform = `translateX(${HW() + X(Math.max(0, p)) - 1}px)`; const q = Math.max(0, p); const b = Math.floor(q / spb() + 1e-6), txt = `${Math.floor(q / 60)}:${(Math.floor(q * 10 + 1e-6) / 10 % 60).toFixed(1).padStart(4, '0')}`; $('.clock b').textContent = txt; $('.clock small').textContent = `Compás ${Math.floor(b / S.p.beats) + 1}.${b % S.p.beats + 1}`; const r = $('.recp b'); if (r) r.textContent = p < 0 ? 'Prepárate' : txt;
  if (!S.scrub && q > S.tot) mini(); const h = $('.sh'), sb = $('.sb'); h.style.left = Math.min(100, q / S.tot * 100) + '%'; $('span', h).textContent = `${mmss(q)} · ${$('.clock small').textContent}`; sb.setAttribute('aria-valuemax', Math.round(S.tot)); sb.setAttribute('aria-valuenow', Math.round(q)); sb.setAttribute('aria-valuetext', $('span', h).textContent); }
// ---------- barra de la canción entera ----------
/** Dibuja todas las pistas en pequeño. Al grabar crece por tramos para no saltar a cada instante. */
function mini() {
  const cv = $('.sb canvas'); if (!cv) return; const p = S.p, bar = spb() * p.beats, w = cv.clientWidth, h = cv.clientHeight, d = Math.min(2, devicePixelRatio || 1); S.tot = Math.max(songEnd(p), bar * 4, S.rec || S.pos > songEnd(p) ? Math.ceil((S.pos + .01) / (bar * 4)) * bar * 4 : 0);
  cv.width = w * d; cv.height = h * d; const g = cv.getContext('2d'); g.scale(d, d); const n = Math.max(1, p.tracks.length), rh = Math.min(9, h / n);
  p.tracks.forEach((t, i) => { g.fillStyle = COLORS.includes(t.color) ? t.color : COLORS[0]; g.globalAlpha = t.mute ? .3 : 1; for (const c of t.clips) g.fillRect(c.start / S.tot * w, (h - rh * n) / 2 + i * rh, Math.max(2, c.dur / S.tot * w - 1), Math.max(1.5, rh - 1.5)); }); view();
}
/** Marco que indica qué trozo se ve en el plano grande. */
function view() { const tl = $('.tl'), v = $('.sv'); if (!v || !S.tot) return; const a = Math.min(1, tl.scrollLeft / S.pps / S.tot), b = Math.min(1, (tl.scrollLeft + tl.clientWidth - HW()) / S.pps / S.tot); v.style.left = a * 100 + '%'; v.style.width = Math.max(0, b - a) * 100 + '%'; }
function showPos(center) { const tl = $('.tl'), v = tl.clientWidth - HW(), x = X(S.pos); if (center || x < tl.scrollLeft + 12 || x > tl.scrollLeft + v - 24) { if (parseFloat($('.in').offsetWidth) < HW() + x + v) $('.in').style.width = `calc(var(--hw) + ${x + v}px)`; tl.scrollLeft = Math.max(0, x - v / 2); } }
const dropAt = was => { S.scrub = false; if (was) { au.stop(); play(); } head(); };
function scrubber() {
  const sb = $('.sb'); let was = false;
  const at = e => { const r = sb.getBoundingClientRect(); S.pos = Math.min(S.tot, snapT(clamp((e.clientX - r.left) / r.width, 0, 1) * S.tot)); head(); showPos(true); };
  sb.addEventListener('pointerdown', e => { if (e.button || S.busy) return; if (S.rec) return toast('Detén la grabación para hacer eso.'); was = au.isPlaying(); S.scrub = true; $('#toast').className = ''; sb.classList.add('on'); sb.setPointerCapture(e.pointerId); at(e); });
  sb.addEventListener('pointermove', e => { if (S.scrub && sb.classList.contains('on')) at(e); });
  const up = () => { if (!sb.classList.contains('on')) return; sb.classList.remove('on'); dropAt(was); }; sb.addEventListener('pointerup', up); sb.addEventListener('pointercancel', up);
}
const jump = (n, unit) => { if (S.rec || S.busy) return; const u = unit === 'bar' ? spb() * S.p.beats : spb(), k = S.pos / u; const was = au.isPlaying(); S.pos = Math.max(0, (n > 0 ? Math.floor(k + 1e-6) + 1 : Math.ceil(k - (was ? .25 : 1e-6)) - 1) * u); if (S.pos > S.tot) mini(); dropAt(was); showPos(); };
function wave(cv, pk, sr, off, dur, w, h, v = 1) { // dibuja solo el trozo visible
  const tl = $('.tl'), left = parseFloat(cv.parentNode.style.left), a = Math.max(0, tl.scrollLeft - left - 200), b = Math.min(w, tl.scrollLeft + tl.clientWidth - left + 200); if (b <= a) { cv.width = 0; return; }
  const d = Math.min(2, devicePixelRatio || 1), n = Math.ceil(b - a); cv.width = n * d; cv.height = h * d; cv.style.left = a + 'px'; cv.style.width = n + 'px';
  const g = cv.getContext('2d'); g.scale(d, d); g.fillStyle = '#1a1118'; const per = sr / 256 / S.pps, m = h / 2;
  for (let x = 0; x < n; x += 2) { const i = Math.floor(((a + x) / S.pps + off) * sr / 256), j = Math.max(i + 1, Math.floor(i + per * 2)); let lo = 0, hi = 0; for (let k = i; k < j && k * 2 + 1 < pk.length; k++) { if (pk[k * 2] < lo) lo = pk[k * 2]; if (pk[k * 2 + 1] > hi) hi = pk[k * 2 + 1]; } const s = q => Math.sign(q) * Math.min(1, Math.abs(q) * v) ** .7 * (m - 5); g.fillRect(x, m - s(hi), 1.4, Math.max(1.4, s(hi) - s(lo))); }
}
function waves() { for (const el of $$('.clip[data-c]')) { const c = find(el.dataset.c); const r = c && S.raw.get(c.audioId); if (r) wave($('canvas', el), r.peaks, r.sr, c.offset, c.dur, X(c.dur), el.clientHeight, au.gainOf(c.db || 0)); } }
const find = id => { for (const t of S.p.tracks) for (const c of t.clips) if (c.id === id) return c; };
async function loadWaves() { const p = S.p; for (const t of p.tracks) for (const c of t.clips) if (!S.raw.has(c.audioId)) try { S.raw.set(c.audioId, await au.loadRaw(c.audioId)); if (S.p?.id !== p.id) return; waves(); } catch (e) { fail(e); } ready(); }
function waiting() { for (const t of S.p.tracks) for (const c of t.clips) { const need = (t.fx.pitch || t.fx.denoise) && !au.isReady(c.audioId, t.fx); $(`[data-c="${c.id}"]`)?.classList.toggle('wait', !!need); } }
let readyN = 0; async function ready() { const n = ++readyN; waiting(); try { await au.prepareAll(S.p); } catch (e) { if (S.p) fail(e); } if (n === readyN && S.p) waiting(); }

let loopOn = false;
function loop() {
  if (loopOn) return; loopOn = true; const f = () => {
    if (!S.p) { loopOn = false; return; } const on = au.isPlaying();
    if (on) {
      head(); const tl = $('.tl'), x = X(Math.max(0, S.pos)), v = tl.clientWidth - HW();
      if (!S.touch && !S.scrub && (x > tl.scrollLeft + v * .88 || x < tl.scrollLeft)) tl.scrollLeft = Math.max(0, x - v * .12);
      const m = S.rec ? au.micLevel() : 0; for (const l of $$('.lane')) { const v = l.dataset.t === S.rec?.id ? m : au.meter(l.dataset.t), i = $('.vu i', l); i.style.transform = `scaleY(${Math.min(1, v ** .6)})`; i.classList.toggle('hot', v > 1.4 || (S.rec && v > .97)); }
      if (S.rec) { live(); const b = $('.recp i'); if (b) b.style.clipPath = `inset(0 ${100 - 100 * Math.min(1, m ** .5)}% 0 0)`; }
    }
    const lv = $('.lvl i'); if (lv && au.micOpen()) lv.style.clipPath = `inset(0 ${100 - 100 * Math.min(1, au.micLevel() ** .5)}% 0 0)`;
    if (on || (lv && au.micOpen())) requestAnimationFrame(f); else { loopOn = false; $$('.vu i').forEach(i => i.style.transform = 'scaleY(0)'); }
  }; requestAnimationFrame(f);
}
async function play() {
  if (S.pos >= songEnd(S.p) - .02 || S.pos < 0) S.pos = 0;
  if (!songEnd(S.p) && !S.p.metro) return toast('Todavía no hay nada que sonar.');
  try { const wait = setTimeout(() => toast('Procesando efectos…'), 500), ok = await au.start(S.p, S.pos, { onEnd: () => { S.pos = 0; if (S.p) { trans(); head(); $('.tl').scrollLeft = 0; } } }); clearTimeout(wait); if (ok && S.p) { trans(); waiting(); loop(); } } catch (e) { fail(e); }
}
const pause = () => { S.pos = Math.max(0, au.position()); au.stop(); trans(); head(); };
function seek(t) { S.pos = Math.max(0, t); if (au.isPlaying()) { au.stop(); replayT && clearTimeout(replayT); play(); } head(); }

// ---------- grabar ----------
const micId = () => ls.get('mic', ''), latKey = () => micId() || 'auto', lat = () => ls.get('lat', {})[latKey()] ?? au.guessLatency();
const setLat = v => ls.set('lat', { ...ls.get('lat', {}), [latKey()]: v });
const micError = e => toast({ NotAllowedError: inClaude ? 'El micrófono no está permitido aquí. Abre la página en Safari o Chrome y acepta el permiso.' : 'Falta el permiso del micrófono. Actívalo en los ajustes del navegador para esta página.', NotFoundError: 'No encuentro ningún micrófono conectado.', NotReadableError: 'Otra app está usando el micrófono. Ciérrala e inténtalo de nuevo.', NotSupportedError: 'Este navegador no deja usar el micrófono.' }[e.name] || e.message || 'No se pudo abrir el micrófono.');
const openMic = async () => { const i = await au.openMic(micId(), S.monitor, () => { toast('Se desconectó el micrófono.'); if (S.rec) stopRec(); else { au.closeMic(); if (S.panel === 'mic') panel(); } }); S.mics = await au.listMics(); S.mic = i; return i; };
async function rec() {
  if (S.rec) return stopRec(); if (S.busy) return; S.busy = true; au.wake(); if (au.isPlaying()) pause(); let lock;
  try {
    await openMic();
    if (!T()) { mark(); const t = db.newTrack(S.p.tracks.length + 1); S.p.tracks.push(t); S.track = t.id; save(); }
    S.clip = null; const from = Math.max(0, S.pos), r = { id: S.track, from, peaks: [], lat: lat() };
    if (!await au.start(S.p, from, { rec: r.id })) throw Error('No se pudo empezar.');
    S.rec = r; r.lock = await Promise.race([navigator.wakeLock?.request('screen').catch(() => null), new Promise(q => setTimeout(q, 200))]);
    au.onLive((d, t) => { for (let i = 0; i < d.data.length; i += 256) { let a = 0, b = 0; for (let j = i; j < i + 256; j++) { const v = d.data[j]; if (v < a) a = v; if (v > b) b = v; } if (t - r.lat >= 0) r.peaks.push(a, b); } });
    draw(); $(`[data-t="${r.id}"] .area`).insertAdjacentHTML('beforeend', `<div class="clip live" style="left:${X(from)}px;width:0"><canvas></canvas></div>`); $('.stage').insertAdjacentHTML('beforeend', '<div class="recp"><b>Prepárate</b><div class="lvl"><i></i></div></div>'); $(`[data-t="${r.id}"]`).scrollIntoView({ block: 'nearest' }); loop();
  } catch (e) { au.stop(); S.rec = null; if (S.panel !== 'mic') au.closeMic(); draw(); micError(e); } finally { S.busy = false; }
}
function live() {
  const r = S.rec, el = $('.clip.live'); if (!el) return; const d = S.pos - r.from; let c = $('.count');
  if (d < 0) { if (!c) { $('.stage').insertAdjacentHTML('beforeend', '<div class="count" aria-hidden="true"></div>'); c = $('.count'); } const n = String((S.p.beats - Math.ceil(-d / spb() - 1e-3) % S.p.beats) % S.p.beats + 1); if (c.textContent !== n) c.textContent = n; return; }
  c?.remove(); el.style.width = X(d) + 'px'; const n = performance.now(); if (n - (r.at || 0) > 90) { r.at = n; wave($('canvas', el), r.peaks, r.sr || (r.sr = au.wake().sampleRate), 0, d, X(d), el.clientHeight); if (S.pos > len() - 15) $('.in').style.width = `calc(var(--hw) + ${X(S.pos + 60)}px)`; }
}
async function stopRec() {
  const r = S.rec; if (!r || r.done) return; r.done = true; S.busy = true;
  try {
    const c = await au.finishTake(S.p.id, r.from, r.lat); S.rec = null;
    if (c) { mark(); const t = S.p.tracks.find(t => t.id === r.id), hit = db.carve(t, c.start, clipEnd(c)); c.db = t.takeDb || 0; // si ya se niveló la pista, la toma nueva entra igual de fuerte
      t.clips.push(c); S.raw.set(c.audioId, await au.loadRaw(c.audioId)); save(); await flush(); S.pos = r.from; if (hit) toast('La toma nueva reemplazó lo que había debajo', 'Deshacer', () => travel(S.undo, S.redo)); else { let k = 0; for (const v of S.raw.get(c.audioId).peaks) k = Math.max(k, Math.abs(v)); if (k * au.gainOf(c.db) < .22) toast('La toma quedó bajita', 'Subir volumen', () => A.auto()); } }
    else { toast('La toma fue muy corta y no se guardó.'); S.pos = r.from; }
  } catch (e) { fail(e); } finally { S.rec = null; S.busy = false; au.stop(); if (S.panel !== 'mic') au.closeMic(); r.lock?.release?.(); $('.count')?.remove(); $('.recp')?.remove(); if (S.p) { draw(); $('.tl').scrollLeft = Math.max(0, X(S.pos) - 60); ready(); } }
}
async function importTo(t) {
  if (S.rec) return; const fs = await pick('audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac,.aif,.aiff,.caf', !t); if (!fs.length) return; toast('Importando…'); const got = [];
  for (const f of fs) try { got.push([f.name.replace(/\.\w+$/, '').slice(0, 40), await au.importFile(f, S.p.id)]); } catch { toast(`No pude leer «${f.name}».`); }
  if (got.length && edit(() => { for (const [name, c] of got) { let x = t && S.p.tracks.find(q => q.id === t.id); if (!x) { x = db.newTrack(S.p.tracks.length + 1); x.name = name; S.p.tracks.push(x); } c.start = Math.max(0, S.pos); x.clips.push(c); S.track = x.id; } })) { await loadWaves(); toast(got.length === 1 ? 'Audio importado' : `${got.length} audios importados`); }
}

// ---------- gestos en la línea de tiempo ----------
function gestures(tl) {
  let d = null, pinch = null;
  const time = e => (e.clientX - tl.getBoundingClientRect().left - HW() + tl.scrollLeft) / S.pps;
  tl.addEventListener('pointerdown', e => {
    S.touch = true; if (S.rec || S.busy || e.button) return; const el = e.target.closest('.clip[data-c]');
    if (e.target.closest('.marks')) { d = { k: 'seek', x: e.clientX, was: au.isPlaying() }; const mine = d; S.scrub = true; $('.ruler').setPointerCapture(e.pointerId); S.pos = snapT(time(e)); head();
      const edge = () => { if (d !== mine) return; const r = tl.getBoundingClientRect(), n = d.x > r.right - 30 ? 7 : d.x < r.left + HW() + 14 && tl.scrollLeft > 0 ? -7 : 0; if (n && d.go) { tl.scrollLeft += n; S.pos = snapT(time({ clientX: d.x })); head(); } requestAnimationFrame(edge); }; requestAnimationFrame(edge); return; }
    if (!el || (el.dataset.c !== S.clip && e.pointerType !== 'mouse')) return;
    if (el.dataset.c !== S.clip) { S.clip = el.dataset.c; S.track = el.closest('.lane').dataset.t; draw(); }
    const [t, c] = C(), n = $(`[data-c="${c.id}"]`), g = e.target.closest('.g') || (el !== n && document.elementFromPoint(e.clientX, e.clientY)?.closest('.g'));
    d = { k: g ? (g.classList.contains('a') ? 'l' : 'r') : 'm', x: e.clientX, y: e.clientY, c, o: { ...c }, t, n, moved: false, max: S.raw.get(c.audioId)?.dur || c.offset + c.dur, sx: tl.scrollLeft }; $('.in').setPointerCapture(e.pointerId);
  });
  const move = e => {
    if (!d) return; if (d.k === 'seek') { if (Math.abs(e.clientX - d.x) > 2) d.go = true; d.x = e.clientX; S.pos = snapT(time(e)); head(); return; }
    const dx = e.clientX - d.x + tl.scrollLeft - d.sx, dt = dx / S.pps, { c, o } = d; if (!d.moved && Math.hypot(dx, d.k === 'm' ? e.clientY - d.y : 0) < 5) return;
    if (!d.moved) { mark(); d.moved = true; }
    if (d.k === 'm') {
      c.start = snapT(o.start + dt); const lane = document.elementsFromPoint(Math.max(e.clientX, tl.getBoundingClientRect().left + 4), e.clientY).find(x => x.classList?.contains('lane')), t = lane && S.p.tracks.find(t => t.id === lane.dataset.t);
      if (t && t !== d.t) { d.t.clips = d.t.clips.filter(x => x !== c); t.clips.push(c); d.t = t; S.track = t.id; $('.area', lane).append(d.n); $$('.lane').forEach(l => l.classList.toggle('sel', l === lane)); }
      const r = tl.getBoundingClientRect(); if (e.clientX > r.right - 34) tl.scrollLeft += 9; else if (e.clientX < r.left + HW() + 26) tl.scrollLeft -= 9;
    }
    if (d.k === 'l') { const s = clamp(snapT(o.start + dt), Math.max(0, o.start - o.offset), clipEnd(o) - .05); c.start = s; c.offset = o.offset + s - o.start; c.dur = clipEnd(o) - s; }
    if (d.k === 'r') c.dur = clamp(snapT(clipEnd(o) + dt), o.start + .05, o.start + d.max - o.offset) - o.start;
    d.n.style.left = X(c.start) + 'px'; d.n.style.width = X(c.dur) + 'px'; waves();
  };
  const up = () => { S.touch = false; const q = d; d = null; if (!q) return; if (q.k === 'seek') return dropAt(q.was); if (q.moved) { const { c } = q; c.fadeIn = Math.min(c.fadeIn, c.dur / 2); c.fadeOut = Math.min(c.fadeOut, c.dur / 2); S.quiet = Date.now(); after(); ready(); } };
  tl.addEventListener('pointermove', move); tl.addEventListener('pointerup', up); tl.addEventListener('pointercancel', up);
  tl.addEventListener('click', e => {
    if (S.rec || S.busy || Date.now() - (S.quiet || 0) < 80 || e.target.closest('.th,.ruler')) return; const el = e.target.closest('.clip[data-c]'), lane = e.target.closest('.lane');
    if (el) { if (el.dataset.c !== S.clip) { S.clip = el.dataset.c; S.track = lane.dataset.t; seek(snapT(time(e))); draw(); panel(); } else if (!e.target.closest('.g')) { S.pos = Math.max(0, time(e)); seek(S.pos); } return; }
    S.clip = null; if (lane) S.track = lane.dataset.t; seek(snapT(time(e))); draw(); panel();
  });
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  tl.addEventListener('touchstart', e => { if (e.touches.length === 2 && !d?.moved) { if (d?.k === 'seek') dropAt(d.was); d = null; pinch = { d: dist(e.touches), z: S.pps }; e.preventDefault(); } }, { passive: false });
  tl.addEventListener('touchmove', e => { if (pinch && e.touches.length === 2) { e.preventDefault(); zoom(pinch.z * dist(e.touches) / pinch.d, (e.touches[0].clientX + e.touches[1].clientX) / 2); } }, { passive: false });
  tl.addEventListener('touchend', () => { pinch = null; }); tl.addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom(S.pps * Math.exp(-e.deltaY / 200), e.clientX); } }, { passive: false });
}
function zoom(z, cx) {
  const tl = $('.tl'), r = tl.getBoundingClientRect(), x = cx === undefined ? clamp(X(S.pos) - tl.scrollLeft, 0, r.width - HW()) : cx - r.left - HW(), t = (tl.scrollLeft + x) / S.pps; S.pps = clamp(z, 4, 400); ls.set('zoom', S.pps);
  if (S.rec) { const l = $('.clip.live'); draw(); $(`[data-t="${S.rec.id}"] .area`).append(l); l.style.left = X(S.rec.from) + 'px'; } else draw(); tl.scrollLeft = Math.max(0, t * S.pps - x);
}

// ---------- paneles ----------
const pct = v => v ? `${v} %` : 'No', dB = v => `${v > 0 ? '+' : ''}${String(v).replace('.', ',')} dB`;
const st = v => v ? `${v > 0 ? '+' : '−'}${Math.abs(v)} ${Math.abs(v) === 1 ? 'semitono' : 'semitonos'}` : 'Original';
const PRE = {
  'Limpio': {}, 'Guitarra → bajo': { pitch: -12, lowcut: 5, highcut: 48, low: 4, mid: -2, comp: 45, drive: 8 }, 'Voz cálida': { lowcut: 20, low: 1, mid: 1, high: 3, comp: 45, reverb: 22, reverbType: 'placa', reverbSize: 35 }, 'Acústica brillante': { lowcut: 18, low: -2, mid: -2, high: 4, comp: 25, reverb: 18 },
  'Casete': { tape: 70, high: -2, low: 1 }, 'Radio vieja': { lowcut: 95, highcut: 52, mid: 6, drive: 22, driveType: 'overdrive', tape: 25 }, 'Quitar ventilador': { denoise: 70, lowcut: 24 }, 'Catedral': { reverb: 60, reverbType: 'catedral', reverbSize: 50, lowcut: 14 }, 'Guitarra sucia': { drive: 60, driveType: 'overdrive', lowcut: 18, highcut: 30, mid: 3 },
};
const fxNames = f => [f.pitch && `${f.pitch > 0 ? '+' : '−'}${Math.abs(f.pitch)} st`, f.denoise && 'Sin ruido', f.tape && 'Casete', f.drive && 'Distorsión', f.echo && 'Eco', f.reverb && 'Reverb', (f.low || f.mid || f.high || f.lowcut || f.highcut) && 'EQ', f.comp && 'Compresor'].filter(Boolean);
const SL = { // [etiqueta, mín, máx, paso, formato]
  'fx.denoise': ['Reducir ruido de fondo', 0, 100, 1, pct], 'fx.lowcut': ['Quitar graves molestos', 0, 100, 1, v => v ? `bajo ${Math.round(20 + v * 3.8)} Hz` : 'No'], 'fx.highcut': ['Quitar soplido agudo', 0, 100, 1, v => v ? `sobre ${(18 * (500 / 18000) ** (v / 100)).toFixed(1).replace('.', ',')} kHz` : 'No'],
  'fx.low': ['Graves', -12, 12, 1, dB], 'fx.mid': ['Medios', -12, 12, 1, dB], 'fx.high': ['Agudos', -12, 12, 1, dB], 'fx.comp': ['Emparejar volumen (compresor)', 0, 100, 1, pct], 'fx.drive': ['Cantidad', 0, 100, 1, pct], 'fx.tape': ['Sonido de cinta', 0, 100, 1, pct],
  'fx.echo': ['Cantidad', 0, 100, 1, pct], 'fx.echoFb': ['Repeticiones', 0, 90, 1, v => `${v} %`], 'fx.reverb': ['Cantidad', 0, 100, 1, pct], 'fx.reverbSize': ['Tamaño', 0, 100, 1, v => `${v} %`],
  masterDb: ['Volumen general', -24, 24, .5, dB], db: ['Volumen', -48, 30, .5, v => v <= -48 ? 'Silencio' : dB(v)], pan: ['Izquierda / derecha', -100, 100, 5, v => v ? `${Math.abs(v)} % ${v < 0 ? 'izquierda' : 'derecha'}` : 'Centro'],
  'clip.db': ['Volumen del clip', -24, 36, .5, dB], 'clip.fadeIn': ['Entrada suave', 0, 8, .05, v => `${v.toFixed(2).replace('.', ',')} s`], 'clip.fadeOut': ['Salida suave', 0, 8, .05, v => `${v.toFixed(2).replace('.', ',')} s`], metroDb: ['Volumen del metrónomo', -36, 6, 1, dB], lat: ['Compensación', 0, 500, 1, v => `${v} ms`],
};
const root = (k, t) => t ? S.p.tracks.find(x => x.id === t) : k === 'metroDb' || k === 'masterDb' ? S.p : k.startsWith('clip.') ? C()[1] : k.startsWith('fx.') ? T().fx : T(), leaf = k => k.split('.').pop(), val = k => k === 'lat' ? Math.round(lat() * 1000) : root(k)[leaf(k)];
const fill = i => i.style.setProperty('--v', (i.value - i.min) / (i.max - i.min) * 100 + '%');
const slide = (k, max) => { const [l, a, b, s, f] = SL[k], v = val(k), id = 's-' + k.replace('.', '-'); return `<div class="row"><label for="${id}">${l}</label><output for="${id}">${f(v)}</output><input type="range" id="${id}" data-k="${k}" min="${a}" max="${max ?? b}" step="${s}" value="${v}" style="--v:${(v - a) / ((max ?? b) - a) * 100}%"></div>`; };
const choose = (k, o) => `<div class="seg">${o.map(([v, l]) => `<button data-a="set" data-k="${k}" data-v="${v}" aria-pressed="${String(k in S.p ? S.p[k] : T().fx[k]) === String(v)}">${l}</button>`).join('')}</div>`;
const sw = (a, l, on) => `<div class="row"><span>${l}</span><button class="sw" role="switch" data-a="${a}" aria-checked="${on}" aria-label="${l}"></button></div>`;
const PANELS = {
  track() {
    const t = T(); if (!t) return null; return [t.name, `<div class="volb">${slide('db')}<button class="chip" data-a="auto">${I.vol}Volumen automático</button></div><div class="seg"><button data-a="tab" data-v="fx" aria-pressed="${S.tab === 'fx'}">Efectos</button><button data-a="tab" data-v="mix" aria-pressed="${S.tab === 'mix'}">Ajustes de pista</button></div>` + (S.tab === 'mix'
      ? slide('pan') + `<h3>Color</h3><div class="cols">${COLORS.map((c, i) => `<button data-a="color" data-v="${c}" style="--k:${c}" aria-label="Color ${i + 1}" aria-pressed="${t.color === c}"></button>`).join('')}</div><h3><label for="tname">Nombre</label></h3><input class="tx" id="tname" maxlength="40" value="${esc(t.name)}" autocomplete="off"><h3>Pista</h3><div class="wrap"><button class="chip" data-a="importHere">${I.file}Importar aquí</button><button class="chip" data-a="tdup">${I.dup}Duplicar</button><button class="chip" data-a="tup">Subir</button><button class="chip" data-a="tdown">Bajar</button><button class="chip" data-a="stem">${I.out}Exportar pista</button><button class="chip bad" data-a="tdel">${I.del}Eliminar</button></div>`
      : `<div class="pres" role="group" aria-label="Sonidos listos">${Object.entries(PRE).map(([n, f]) => `<button class="chip" data-a="preset" data-v="${n}" aria-pressed="${same(t.fx, { ...FX0, ...f })}">${n}</button>`).join('')}</div>${rack(t.fx)}`)];
  },
  mixer() {
    return ['Mezcla', slide('masterDb') + '<p>Sube o baja toda la canción a la vez. Los picos se suavizan solos para que no sature.</p>' + (S.p.tracks.length ? S.p.tracks.map(t => `<section class="mt" data-t="${t.id}" style="--c:${COLORS.includes(t.color) ? t.color : COLORS[0]}"><div class="ms"><button class="nm" data-a="mopen">${esc(t.name)}</button><output>${SL.db[4](t.db)}</output><button class="mu" data-a="mute" aria-pressed="${t.mute}" aria-label="Silenciar ${esc(t.name)}"><s>M</s></button><button class="so" data-a="solo" aria-pressed="${t.solo}" aria-label="Solo ${esc(t.name)}"><s>S</s></button></div><input type="range" id="m-${t.id}" data-k="db" data-t="${t.id}" min="-48" max="30" step=".5" value="${t.db}" style="--v:${(t.db + 48) / .78}%" aria-label="Volumen de ${esc(t.name)}"></section>`).join('') + `<div class="wrap"><button class="chip" data-a="autoAll">${I.vol}Nivelar todas las pistas</button></div>` : '<p>Aquí verás el volumen de cada pista cuando añadas la primera.</p>')];
  },
  mic() {
    const o = au.micOpen(), id = micId(), known = S.mics.some(m => m.deviceId === id);
    return ['Micrófono y escucha', `${o ? `<label for="micsel"><h3>Micrófono</h3></label><select id="micsel"><option value="">Automático (el del sistema)</option>${S.mics.filter(m => m.deviceId !== 'default').map((m, i) => `<option value="${esc(m.deviceId)}" ${m.deviceId === id ? 'selected' : ''}>${esc(m.label || `Micrófono ${i + 1}`)}</option>`).join('')}</select><div class="lvl" aria-hidden="true"><i></i></div><p>${S.mic?.label ? `En uso: ${esc(S.mic.label)}. ` : ''}${id && !known ? 'El que elegiste no está conectado. ' : ''}Con audífonos Bluetooth conviene grabar con el micrófono del dispositivo: suena mejor.</p>` : `<p style="margin:6px 0 12px">Actívalo para elegir entre el micrófono del dispositivo y el de tus audífonos, y ver el nivel.</p><button class="btn main" data-a="micOn">${I.mic}Activar micrófono</button>`}
      <h3>Mientras grabo</h3>${sw('hear', 'Escuchar las otras pistas', S.p.hearOthers)}${sw('metro', 'Metrónomo', S.p.metro)}${sw('monitor', 'Escucharme (solo con audífonos)', S.monitor)}<h3>Compases de entrada</h3>${choose('countIn', [[0, 'Ninguno'], [1, '1'], [2, '2']])}${slide('metroDb')}
      <h3>Sincronía</h3><p>Si lo que grabas queda tarde o adelantado frente a las otras pistas, calibra: acerca el micrófono al altavoz o al audífono, con volumen alto.</p>${slide('lat')}<div class="wrap"><button class="chip" data-a="calib">Calibrar</button>${latKey() in ls.get('lat', {}) ? '<button class="chip" data-a="latAuto">Volver a automático</button>' : ''}</div>`];
  },
  tempo() { const p = S.p; return ['Tempo', `<div class="step"><button data-a="bpm" data-v="-1" aria-label="Bajar tempo">−</button><b>${p.bpm}<small>bpm</small></b><button data-a="bpm" data-v="1" aria-label="Subir tempo">+</button></div><input type="range" id="bpmr" aria-label="Tempo" min="30" max="260" value="${p.bpm}" style="--v:${(p.bpm - 30) / 2.3}%"><div class="wrap"><button class="chip" data-a="tap" style="flex:1;min-height:60px;justify-content:center">Marca el ritmo tocando aquí</button></div><h3>Compás</h3>${choose('beats', [[2, '2/4'], [3, '3/4'], [4, '4/4'], [6, '6/8']])}${sw('metro', 'Metrónomo', p.metro)}${slide('metroDb')}${songEnd(p) ? '<p>Cambiar el tempo mueve la cuadrícula y el metrónomo. Lo que ya grabaste no se acelera ni se frena.</p>' : ''}`]; },
  clip() { const [t, c] = C(); if (!c) return null; const m = Math.max(.05, Math.floor(Math.min(8, c.dur / 2) * 20) / 20); return [`Clip de ${t.name}`, slide('clip.db') + slide('clip.fadeIn', m) + slide('clip.fadeOut', m) + '<p>Para recortar, arrastra los bordes blancos del clip. Nada se borra: puedes volver a estirarlo.</p>']; },
  notes() { const n = S.p.notes[S.note] || S.p.notes[0]; return ['Letras y notas', `<div class="note-t"><input class="tx" id="nt" value="${esc(n.title)}" maxlength="40" aria-label="Título de la hoja" autocomplete="off">${btn('nsize', 'plus', 'Cambiar tamaño de letra').replace(I.plus, '<b>Aa</b>')}${S.p.notes.length > 1 ? btn('ndel', 'del', 'Eliminar hoja') : ''}</div><textarea id="nx" placeholder="Escribe aquí la letra, los acordes, ideas…" aria-label="Texto" spellcheck="false">${esc(n.text)}</textarea>`, `<div class="tabs">${S.p.notes.map((x, i) => `<button class="chip" style="background:${i === S.note ? '' : 'var(--bg)'}" data-a="note" data-v="${i}" aria-pressed="${i === S.note}">${esc(x.title || 'Sin título')}</button>`).join('')}<button class="chip" style="background:var(--bg)" data-a="nadd">${I.plus}Hoja</button></div>`]; },
};
// Cada efecto: [nombre, encendido, valores al encender, resumen, controles]
const FXG = {
  pitch: ['Tono', f => f.pitch, { pitch: -12 }, f => st(f.pitch), f => `<div class="step"><button data-a="pitch" data-v="-1" aria-label="Bajar un semitono">−</button><b>${f.pitch > 0 ? '+' : f.pitch < 0 ? '−' : ''}${Math.abs(f.pitch)}<small>semitonos</small></b><button data-a="pitch" data-v="1" aria-label="Subir un semitono">+</button></div><div class="wrap"><button class="chip" data-a="pitch" data-v="-12">Octava abajo</button><button class="chip" data-a="pitch" data-v="12">Octava arriba</button></div>`],
  reverb: ['Reverb', f => f.reverb, { reverb: 30 }, f => `${{ sala: 'Sala', placa: 'Placa', hall: 'Hall', catedral: 'Catedral' }[f.reverbType]}, ${f.reverb} %`, () => choose('reverbType', [['sala', 'Sala'], ['placa', 'Placa'], ['hall', 'Hall'], ['catedral', 'Catedral']]) + slide('fx.reverb') + slide('fx.reverbSize')],
  clean: ['Quitar ruido', f => f.denoise || f.lowcut || f.highcut, { denoise: 60, lowcut: 20 }, f => [f.denoise && `fondo ${f.denoise} %`, f.lowcut && 'graves', f.highcut && 'soplido'].filter(Boolean).join(', '), () => slide('fx.denoise') + slide('fx.lowcut') + slide('fx.highcut')],
  eq: ['Ecualizador', f => f.low || f.mid || f.high, { low: 2, high: 3 }, f => [f.low, f.mid, f.high].map(v => (v > 0 ? '+' : '') + v).join(' / '), () => slide('fx.low') + slide('fx.mid') + slide('fx.high')],
  comp: ['Compresor', f => f.comp, { comp: 40 }, f => `${f.comp} %`, () => slide('fx.comp')],
  tape: ['Casete', f => f.tape, { tape: 60 }, f => `${f.tape} %`, () => slide('fx.tape')],
  drive: ['Distorsión', f => f.drive, { drive: 35 }, f => `${{ calida: 'Cálida', overdrive: 'Overdrive', fuzz: 'Fuzz' }[f.driveType]}, ${f.drive} %`, () => choose('driveType', [['calida', 'Cálida'], ['overdrive', 'Overdrive'], ['fuzz', 'Fuzz']]) + slide('fx.drive')],
  echo: ['Eco', f => f.echo, { echo: 30 }, f => `${f.echoTime.replace('.', ' punt.')}, ${f.echo} %`, () => choose('echoTime', [['1/4', '1/4'], ['1/8.', '1/8 punt.'], ['1/8', '1/8'], ['1/16', '1/16']]) + slide('fx.echo') + slide('fx.echoFb')],
};
const FXK = { pitch: ['pitch'], reverb: ['reverb'], clean: ['denoise', 'lowcut', 'highcut'], eq: ['low', 'mid', 'high'], comp: ['comp'], tape: ['tape'], drive: ['drive'], echo: ['echo'] };
S.open = new Set(['pitch']);
const rack = f => Object.entries(FXG).map(([k, [n, on, , sum, body]]) => { const o = S.open.has(k), y = !!on(f); return `<section class="fx ${y ? 'on' : ''}" data-g="${k}"><div class="fh"><button data-a="fxo" data-v="${k}" aria-expanded="${o}">${I.chev}<span>${n}<small>${y ? esc(sum(f)) : 'Apagado'}</small></span></button><button class="sw" role="switch" data-a="fxt" data-v="${k}" aria-checked="${y}" aria-label="${n}"></button></div>${o ? `<div class="fb">${body(f)}</div>` : ''}</section>`; }).join('');
const same = (a, b) => Object.keys(FX0).every(k => a[k] === b[k]);
function panel(name = S.panel) {
  const old = $('.panel'), keep = old && S.panel === name ? $('.pb', old).scrollTop : 0; if (S.panel === 'mic' && name !== 'mic' && !S.rec) au.closeMic();
  S.panel = name; old?.remove(); const r = name && PANELS[name](); if (!r) S.panel = null;
  else { const wide = matchMedia('(min-width:760px)').matches, el = document.createElement('aside'); el.className = 'panel ' + name; el.style.setProperty('--nf', ls.get('nf', 18) + 'px'); if (name === 'track') el.style.setProperty('--c', T().color); el.innerHTML = `<header><h2>${esc(r[0])}</h2>${btn('close', 'x', 'Cerrar')}</header>${r[2] || ''}<div class="pb">${r[1]}</div>`; $(wide ? '.ed' : '.stage').append(el); $('.pb', el).scrollTop = keep; }
  trans(); if (name === 'mic') loop(); requestAnimationFrame(() => { if (S.p) { waves(); marks(); mini(); head(); } });
}
addEventListener('resize', () => { if (!S.p || !$('.ed')) return; const f = document.activeElement?.matches('textarea,input'); if (!f) panel(); mini(); head(); waves(); marks(); });

const volSync = me => { const t = me.dataset.t || S.track, v = +me.value; for (const i of $$('input[data-k=db]')) if (i !== me && (i.dataset.t || S.track) === t) { i.value = v; fill(i); const o = $('output', i.closest('.row,.mt') || i); if (o) o.textContent = SL.db[4](v); } };
const rackSync = () => { const f = T().fx; for (const e of $$('.fx')) { const g = FXG[e.dataset.g], y = !!g[1](f); e.classList.toggle('on', y); $('small', e).textContent = y ? g[3](f) : 'Apagado'; $('.sw', e).setAttribute('aria-checked', y); } };
app.addEventListener('input', e => {
  const i = e.target; if (!S.p) return; if (i.type === 'range') fill(i);
  if (i.id === 'nx') { S.p.notes[S.note].text = i.value; return save(); } if (i.id === 'nt') { S.p.notes[S.note].title = i.value; return save(); }
  if (i.id === 'bpmr') { if (S.rec) return; if (!S.g) { mark(); S.g = 1; } S.p.bpm = +i.value; $('.panel .step b').firstChild.data = i.value; return; }
  if (i.id === 'tname') { if (S.rec) return; if (!S.g) { mark(); S.g = 1; } T().name = i.value; $('.panel h2').textContent = i.value; $('.lane.sel .n span').textContent = i.value; return save(); }
  const k = i.dataset.k; if (!k) return; const v = +i.value; const out = $('output', i.closest('.row,.mt') || i); if (out) out.textContent = SL[k][4](v); if (k === 'lat') return setLat(v / 1000);
  if (S.rec && k !== 'metroDb') return; if (!S.g) { mark(); S.g = 1; } if (k === 'fx.denoise') return; root(k, i.dataset.t)[leaf(k)] = v; if (k === 'db') volSync(i); if (k.startsWith('fx.')) rackSync(); if (k.startsWith('clip.')) waves(); else au.refresh(S.p); save();
});
app.addEventListener('change', async e => {
  const i = e.target; if (!S.p) return;
  if (i.id === 'micsel') { ls.set('mic', i.value); au.closeMic(); try { await openMic(); } catch (x) { micError(x); } return panel(); }
  if (i.id === 'nt') return panel(); if (!S.g) return; S.g = 0; const k = i.dataset.k; if (k === 'fx.denoise') { T().fx.denoise = +i.value; rackSync(); ready(); }
  save(); draw(); if (k === 'fx.denoise' || k?.startsWith('clip.') || i.id === 'bpmr') replay();
});
app.addEventListener('dblclick', e => { const k = e.target.dataset?.k; if (e.target.type === 'range' && k && k !== 'lat' && !S.rec) { edit(() => { root(k, e.target.dataset.t)[leaf(k)] = k.startsWith('fx.') ? FX0[leaf(k)] : 0; }); panel(); ready(); } });

// ---------- acciones ----------
let taps = [];
/** Ajusta el volumen de las pistas midiendo cómo suenan de verdad, ya con sus efectos. */
async function autoVol(ids) {
  if (S.rec || S.busy) return; const w = setTimeout(() => toast('Midiendo el volumen…'), 400), id = S.p.id, got = [];
  try { for (const t of ids) { const r = await au.autoLevel(S.p, t); if (S.p?.id !== id) return; if (r) got.push([t, r]); } } finally { clearTimeout(w); }
  if (!got.length) return toast('No hay sonido que subir en esta pista.');
  edit(() => { for (const [i, r] of got) { const t = S.p.tracks.find(x => x.id === i); if (!t) continue; t.db = r.db; t.takeDb = r.clips[t.clips.at(-1)?.id] ?? 0; for (const c of t.clips) if (c.id in r.clips) c.db = r.clips[c.id]; } }); panel(); toast(ids.length > 1 ? 'Pistas niveladas' : 'Volumen ajustado', 'Deshacer', () => travel(S.undo, S.redo));
}
const setBpm = v => { edit(() => { S.p.bpm = clamp(Math.round(v), 30, 260); }); panel(); };
const swapT = n => { edit(() => { const a = S.p.tracks, i = a.indexOf(T()), j = i + n; if (j < 0 || j >= a.length) return false; [a[i], a[j]] = [a[j], a[i]]; }); };
async function exportMix(only, kind) {
  if (!songEnd(only ? { tracks: [T()] } : S.p)) return toast('Todavía no hay nada que exportar.'); if (au.isPlaying()) pause(); toast('Mezclando…');
  try { const m = await au.mixdown(S.p, only), name = safe(only ? `${S.p.name} - ${T().name}` : S.p.name); if (kind === 'mp3') return await saveFile(await au.mp3(m), name + '.mp3'); const w = wav(m.chs.map(toInt16), m.sr); await saveFile(inClaude ? zip([{ name: name + '.wav', data: w }]) : new Blob([w], { type: 'audio/wav' }), name + (inClaude ? ' (wav).zip' : '.wav')); } catch (e) { fail(e); }
}
const A = {
  none() {}, new: create, open: b => open(b.closest('[data-id]').dataset.id), tapeMenu: b => tapeMenu(b.closest('[data-id]').dataset.id), async restore() { const [f] = await pick('.zip,application/zip', false); if (f) await restore(f); }, home,
  undo: () => travel(S.undo, S.redo), redo: () => travel(S.redo, S.undo), close: () => panel(null), play: () => S.rec ? stopRec() : au.isPlaying() ? pause() : play(), rec,
  zero() { if (S.rec) return; seek(0); $('.tl').scrollLeft = 0; }, metro() { S.p.metro = !S.p.metro; save(); au.refresh(S.p); trans(); if (['tempo', 'mic'].includes(S.panel)) panel(); }, hear() { S.p.hearOthers = !S.p.hearOthers; save(); au.refresh(S.p); panel(); },
  async monitor() { S.monitor = !S.monitor; if (S.monitor && au.micOpen()) await openMic(); else if (au.micOpen()) await openMic(); panel(); }, async micOn() { au.wake(); try { await openMic(); } catch (e) { micError(e); } panel(); },
  add() { edit(() => { const t = db.newTrack(S.p.tracks.length + 1); S.p.tracks.push(t); S.track = t.id; S.clip = null; }); $('.lane.sel')?.scrollIntoView({ block: 'nearest' }); if (S.panel === 'track') panel(); }, import: () => importTo(null), importHere: () => importTo(T()),
  snap() { S.p.snap = !S.p.snap; save(); draw(); }, zin: () => zoom(S.pps * 1.5), zout: () => zoom(S.pps / 1.5), unsel() { S.clip = null; if (S.panel === 'clip') panel(null); draw(); },
  split() { const [t, c] = C(); if (!t) return; const at = Math.max(0, S.pos); let n; edit(() => { n = db.splitClip(t, c.id, at); if (!n) return false; S.clip = n.id; }); if (!n) toast('Pon la línea blanca sobre el clip, donde quieras cortarlo.'); else draw(); },
  dup() { const [t, c] = C(); if (!t) return; edit(() => { const n = { ...c, id: uid(), start: snapT(clipEnd(c) - .001) >= clipEnd(c) - .02 ? Math.max(clipEnd(c), snapT(clipEnd(c))) : clipEnd(c) }; t.clips.push(n); S.clip = n.id; }); },
  del() { const [t, c] = C(); if (!t) return; edit(() => { t.clips = t.clips.filter(x => x !== c); S.clip = null; }); if (S.panel === 'clip') panel(null); },
  track(b) { const id = b.closest('.lane').dataset.t; if (S.track === id && S.panel === 'track') return panel(null); S.track = id; S.clip = null; if (S.rec) return; draw(); panel('track'); }, mute(b) { const t = S.p.tracks.find(t => t.id === b.closest('[data-t]').dataset.t); live1(() => t.mute = !t.mute); if (S.panel === 'mixer') panel(); }, solo(b) { const t = S.p.tracks.find(t => t.id === b.closest('[data-t]').dataset.t); live1(() => t.solo = !t.solo); if (S.panel === 'mixer') panel(); },
  prevBar: () => jump(-1, 'bar'), nextBar: () => jump(1, 'bar'),
  fxo(b) { const k = b.dataset.v; S.open.has(k) ? S.open.delete(k) : S.open.add(k); panel(); $(`.fx[data-g="${k}"]`)?.scrollIntoView({ block: 'nearest' }); $(`.fx[data-g="${k}"] button`)?.focus({ preventScroll: true }); },
  fxt(b) { const k = b.dataset.v, g = FXG[k], t = T(); live1(() => { t.mem ??= {}; if (g[1](t.fx)) { t.mem[k] = Object.fromEntries(FXK[k].map(x => [x, t.fx[x]])); for (const x of FXK[k]) t.fx[x] = 0; } else { Object.assign(t.fx, t.mem[k] || g[2]); S.open.add(k); } }, k === 'pitch' || k === 'clean'); panel(); },
  mopen(b) { S.track = b.closest('[data-t]').dataset.t; S.clip = null; draw(); panel('track'); },
  auto: () => autoVol([S.track]), autoAll: () => autoVol(S.p.tracks.map(t => t.id)),
  tab(b) { S.tab = b.dataset.v; panel(); $('.pb').scrollTop = 0; }, color(b) { live1(() => T().color = b.dataset.v); panel(); }, preset(b) { live1(() => { T().fx = { ...FX0, ...PRE[b.dataset.v] }; }, 1); panel(); }, pitch(b) { live1(() => { T().fx.pitch = clamp(T().fx.pitch + +b.dataset.v, -24, 24); }, 1); panel(); },
  set(b) { const { k, v } = b.dataset; if (k in S.p) { if (k === 'beats') edit(() => { S.p.beats = +v; }); else { S.p[k] = +v; save(); } } else live1(() => { T().fx[k] = v; }); panel(); },
  tdup() { edit(() => { const t = T(), n = { ...structuredClone(t), id: uid(), name: `${t.name} 2`.slice(0, 40) }; n.clips.forEach(c => c.id = uid()); S.p.tracks.splice(S.p.tracks.indexOf(t) + 1, 0, n); S.track = n.id; }); panel(); }, tup: () => swapT(-1), tdown: () => swapT(1), tdel() { const n = T().name; if (edit(() => { S.p.tracks = S.p.tracks.filter(t => t !== T()); S.track = S.p.tracks[0]?.id || null; S.clip = null; })) { panel(null); toast(`«${n}» eliminada`, 'Deshacer', () => travel(S.undo, S.redo)); } },
  async stem() { const k = await ask('<h2>Exportar esta pista</h2><p>Con sus efectos, desde el principio de la canción.</p>', { list: [['mp3', 'MP3', 'out'], ['wav', 'WAV, sin pérdida', 'out']] }); if (k) exportMix(S.track, k); },
  bpm: b => setBpm(S.p.bpm + +b.dataset.v), tap() { const n = performance.now(); if (n - taps.at(-1) > 2200) taps = []; taps.push(n); taps = taps.slice(-8); if (taps.length > 2) setBpm(60000 * (taps.length - 1) / (n - taps[0])); },
  note(b) { S.note = +b.dataset.v; panel(); }, nadd() { S.p.notes.push({ id: uid(), title: `Hoja ${S.p.notes.length + 1}`, text: '' }); S.note = S.p.notes.length - 1; save(); panel(); }, nsize() { const o = [16, 18, 22, 28], v = o[(o.indexOf(ls.get('nf', 18)) + 1) % 4]; ls.set('nf', v); $('.panel').style.setProperty('--nf', v + 'px'); },
  async ndel() { const n = S.p.notes[S.note]; if (n.text.trim() && !await ask(`<h2>¿Eliminar «${esc(n.title)}»?</h2><p>El texto no se puede recuperar.</p>`, { ok: 'Eliminar', bad: 1 })) return; S.p.notes.splice(S.note, 1); S.note = 0; save(); panel(); },
  async calib() { if (S.rec || S.busy) return; S.busy = true; try { au.wake(); if (au.isPlaying()) pause(); await openMic(); panel(); toast('Escuchando cinco chasquidos…'); const v = await au.calibrate(); if (v === null) toast('No escuché bien los chasquidos. Sube el volumen y acerca el micrófono.'); else { setLat(v); toast(`Listo: ${Math.round(v * 1000)} ms compensados`); } } catch (e) { micError(e); } finally { S.busy = false; panel(); } }, latAuto() { const l = ls.get('lat', {}); delete l[latKey()]; ls.set('lat', l); panel(); },
  async rename() { const f = await ask(`<h2>Proyecto</h2><label for="f-n">Nombre</label><input class="tx" id="f-n" name="name" maxlength="60" value="${esc(S.p.name)}">`, { ok: 'Guardar' }); if (f?.name.trim()) edit(() => { S.p.name = f.name.trim(); }); },
  async menu() { if (S.rec) return; const a = await ask(`<h2>${esc(S.p.name)}</h2>`, { list: [['mp3', 'Exportar canción en MP3', 'out'], ['wav', 'Exportar canción en WAV', 'out'], ['bak', 'Guardar copia del proyecto', 'file']] }); if (a === 'bak') await backup(S.p.id); else if (a) await exportMix(null, a); },
};
/** Cambios que se oyen sin cortar la reproducción (salvo tono y limpieza, que se procesan antes). */
function live1(fn, heavy) { if (S.rec) return; mark(); fn(); save(); draw(); au.refresh(S.p); if (heavy) { ready(); replay(); } }
const FREE = ['rec', 'play', 'metro', 'hear', 'close', 'p:notes', 'p:mic', 'note', 'nadd', 'nsize', 'zin', 'zout', 'monitor', 'home'];
app.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]'); if (!b || b.disabled) return; const a = b.dataset.a; if (S.rec && !FREE.includes(a)) return toast('Detén la grabación para hacer eso.');
  try { if (a.startsWith('p:')) { const n = a.slice(2); if (S.panel === n) return panel(null); if (n === 'mic' && ls.get('micok') && !S.rec) { au.wake(); try { await openMic(); } catch { /* se ofrece el botón */ } } panel(n); } else await A[a]?.(b); if (au.micOpen()) ls.set('micok', 1); } catch (x) { fail(x); }
});
addEventListener('keydown', e => {
  if (!S.p || dlg.open || e.target.matches?.('input:not([type=range]),textarea,select')) return; const k = e.key.toLowerCase(), m = e.ctrlKey || e.metaKey;
  if (/^arrow(left|right)$/.test(k) && !m && !e.target.matches?.('input')) { e.preventDefault(); return jump(k === 'arrowright' ? 1 : -1, e.shiftKey ? 'bar' : 'beat'); }
  const a = m && k === 'z' ? (e.shiftKey ? 'redo' : 'undo') : m ? null : k === ' ' ? 'play' : k === 'r' ? 'rec' : k === 'm' ? 'metro' : k === 'home' ? 'zero' : S.clip && (k === 'delete' || k === 'backspace') ? 'del' : S.clip && k === 's' ? 'split' : k === 'escape' ? 'close' : null;
  if (a) { e.preventDefault(); if (e.repeat && a !== 'undo') return; if (!S.rec || FREE.includes(a)) A[a](); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (S.rec) stopRec().then(() => toast('La grabación se detuvo al salir de la app. La toma está guardada.')); flush(); } });
addEventListener('pagehide', flush); addEventListener('unhandledrejection', e => console.error(e.reason));

const last = ls.get('open', null); if (last) open(last).catch(home); else home();
if (!inClaude && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  document.head.insertAdjacentHTML('beforeend', '<link rel="manifest" href="manifest.json"><link rel="apple-touch-icon" href="icon-180.png">'); navigator.serviceWorker?.register('sw.js').catch(() => {});
}
