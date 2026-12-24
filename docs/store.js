// Proyectos y audio en IndexedDB. Si el navegador no lo permite, en memoria (y se avisa).
export let volatile = false;
let dbp;
const mem = { projects: new Map(), audio: new Map() };
const open = () => dbp ??= new Promise(res => {
  let r; const fail = () => { volatile = true; res(null); };
  try { r = indexedDB.open('music-session', 1); } catch { return fail(); }
  r.onupgradeneeded = () => { r.result.createObjectStore('projects', { keyPath: 'id' }); r.result.createObjectStore('audio', { keyPath: 'id' }).createIndex('projectId', 'projectId'); };
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; r.result.onclose = () => { dbp = null; }; res(r.result); };
  r.onerror = fail;
});
const run = async (store, mode, fn) => {
  const db = await open(); if (!db) return null;
  return new Promise((res, rej) => { const t = db.transaction(store, mode), q = fn(t.objectStore(store)); t.oncomplete = () => res(q?.result); t.onerror = t.onabort = () => rej(t.error || Error('db')); });
};
const all = async s => { const r = await run(s, 'readonly', o => o.getAll()); return volatile ? [...mem[s].values()] : r; };
const get = async (s, id) => { const r = await run(s, 'readonly', o => o.get(id)); return volatile ? mem[s].get(id) : r; };
const put = async (s, v) => { await run(s, 'readwrite', o => o.put(v)); if (volatile) mem[s].set(v.id, v); };
const del = async (s, id) => { await run(s, 'readwrite', o => o.delete(id)); if (volatile) mem[s].delete(id); };
const audioIds = async pid => { await open(); return volatile ? [...mem.audio.values()].filter(a => a.projectId === pid).map(a => a.id) : run('audio', 'readonly', o => o.index('projectId').getAllKeys(pid)); };

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const listProjects = async () => (await all('projects')).map(migrate).sort((a, b) => b.updated - a.updated);
export const getProject = async id => { const p = await get('projects', id); return p && migrate(structuredClone(p)); };
export const saveProject = p => put('projects', structuredClone(p));
export const getAudio = id => get('audio', id);
export const saveAudio = a => put('audio', a);
export async function deleteProject(id) { for (const a of await audioIds(id)) await del('audio', a); await del('projects', id); }
/** Borra las grabaciones que ya no usa ningún clip. Solo al abrir, cuando no queda nada que deshacer. */
export async function cleanAudio(p) {
  const used = new Set(p.tracks.flatMap(t => t.clips.map(c => c.audioId)));
  for (const id of await audioIds(p.id)) if (!used.has(id)) await del('audio', id);
}

export const COLORS = ['#ff7a59', '#ffc145', '#d5e04c', '#4fd1a5', '#4cc3e8', '#8aa4ff', '#c78bff', '#ff8fc0'];
export const FX0 = { pitch: 0, denoise: 0, lowcut: 0, highcut: 0, low: 0, mid: 0, high: 0, comp: 0, driveType: 'calida', drive: 0, tape: 0, echo: 0, echoTime: '1/8.', echoFb: 35, reverbType: 'sala', reverb: 0, reverbSize: 45 };
export const newTrack = n => ({ id: uid(), name: `Pista ${n}`, color: COLORS[(n - 1) % COLORS.length], db: 0, pan: 0, mute: false, solo: false, fx: { ...FX0 }, clips: [] });
export const newProject = (name, bpm = 100, beats = 4) => ({
  v: 1, id: uid(), name, bpm, beats, color: COLORS[Math.random() * COLORS.length | 0], created: Date.now(), updated: Date.now(),
  metro: true, metroDb: -6, masterDb: 0, countIn: 1, hearOthers: true, snap: true, tracks: [], notes: [{ id: uid(), title: 'Letra', text: '' }],
});
function migrate(p) { const d = newProject(p.name); for (const k in d) if (!(k in p)) p[k] = d[k]; for (const t of p.tracks) t.fx = { ...FX0, ...t.fx }; return p; }
export { migrate };
export const clipEnd = c => c.start + c.dur;
export const songEnd = p => p.tracks.reduce((m, t) => t.clips.reduce((n, c) => Math.max(n, clipEnd(c)), m), 0);

/** Deja libre [a, b] en la pista: recorta, parte o quita lo que hubiera. Devuelve si tocó algo. */
export function carve(track, a, b) {
  let hit = false; const out = [];
  for (const c of track.clips) {
    if (clipEnd(c) <= a + .01 || c.start >= b - .01) { out.push(c); continue; }
    hit = true;
    if (c.start < a - .02) out.push({ ...c, dur: a - c.start, fadeOut: 0 });
    if (clipEnd(c) > b + .02) out.push({ ...c, id: uid(), start: b, offset: c.offset + b - c.start, dur: clipEnd(c) - b, fadeIn: 0 });
  }
  track.clips = out; return hit;
}
export function splitClip(track, id, at) {
  const c = track.clips.find(x => x.id === id);
  if (!c || at < c.start + .03 || at > clipEnd(c) - .03) return null;
  const n = { ...c, id: uid(), start: at, offset: c.offset + at - c.start, dur: clipEnd(c) - at, fadeIn: 0 };
  c.dur = at - c.start; c.fadeOut = 0; c.fadeIn = Math.min(c.fadeIn, c.dur); n.fadeOut = Math.min(n.fadeOut, n.dur);
  track.clips.push(n); return n;
}
