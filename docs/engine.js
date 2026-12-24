// Motor de audio: reproducir, grabar, efectos, metrónomo y mezcla final.
import { peaks, toFloat, toInt16, chirp, peakOf } from './dsp.js';
import { getAudio, saveAudio, songEnd, clipEnd, uid } from './store.js';

export const gainOf = db => db <= -48 ? 0 : 10 ** (db / 20);
let ctx, worker, seq = 0;
const jobs = new Map();
const call = (op, m, transfer = []) => new Promise((res, rej) => {
  if (!worker) {
    worker = new Worker(new URL('./dsp-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { const j = jobs.get(data.id); jobs.delete(data.id); data.error ? j?.rej(Error(data.error)) : j?.res(data.r); };
    worker.onerror = e => { for (const j of jobs.values()) j.rej(Error(e.message || 'worker')); jobs.clear(); worker = null; };
  }
  const id = ++seq; jobs.set(id, { res, rej }); worker.postMessage({ id, op, ...m }, transfer);
});

const session = t => { try { if (navigator.audioSession) navigator.audioSession.type = t; } catch { /* solo Safari */ } };
/** Llamar siempre dentro de un toque: iOS no deja sonar nada si no. */
export function wake() {
  if (!ctx) { session('playback'); ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }); }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  return ctx;
}
const running = async () => {
  if (ctx.state === 'running') return;
  await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 1500))]);
  if (ctx.state !== 'running') throw Error('El audio del dispositivo no arrancó. Toca de nuevo.');
};

// ---------- audio guardado → buffers listos para sonar ----------
const raw = new Map(), done = new Map();
export function loadRaw(id) {
  if (!raw.has(id)) {
    const p = getAudio(id).then(a => { if (!a) throw Error('Falta una grabación'); const chs = a.chs.map(b => toFloat(new Int16Array(b))); return { sr: a.sr, chs, peaks: peaks(chs[0]), dur: chs[0].length / a.sr }; });
    p.catch(() => raw.delete(id)); raw.set(id, p);
  }
  return raw.get(id);
}
export function forget() { raw.clear(); done.clear(); }
const keyOf = (id, fx) => `${id}|${fx.denoise}|${fx.pitch}`;
export const isReady = (id, fx) => done.get(keyOf(id, fx))?.ok;
export function prepare(id, fx) {
  const k = keyOf(id, fx); if (done.has(k)) return done.get(k).p;
  const e = { ok: false };
  e.p = (async () => {
    const r = await loadRaw(id); let chs = r.chs;
    if (fx.denoise || fx.pitch) chs = await call('process', { chs, sr: r.sr, dn: fx.denoise / 100, pitch: fx.pitch });
    const b = new AudioBuffer({ length: chs[0].length, numberOfChannels: chs.length, sampleRate: r.sr });
    chs.forEach((c, i) => b.copyToChannel(c, i)); e.ok = true; return b;
  })();
  e.p.catch(() => done.delete(k)); done.set(k, e);
  return e.p;
}
export async function prepareAll(p) {
  const want = new Map(); for (const t of p.tracks) for (const c of t.clips) want.set(keyOf(c.audioId, t.fx), [c.audioId, t.fx]);
  for (const k of done.keys()) if (!want.has(k)) done.delete(k);
  const out = new Map(); await Promise.all([...want].map(async ([k, [id, fx]]) => out.set(k, await prepare(id, fx))));
  return out;
}

// ---------- efectos ----------
const irs = new Map();
const REV = { sala: { t: [.3, 1.4], pre: .006, damp: 5500, er: 9 }, hall: { t: [1.2, 5], pre: .025, damp: 4200, er: 6 }, placa: { t: [.7, 3.2], pre: .002, damp: 9000, er: 0 }, catedral: { t: [3, 8], pre: .045, damp: 2800, er: 5 } };
function impulse(c, type, size) {
  const k = `${type}|${size}|${c.sampleRate}`; if (irs.has(k)) return irs.get(k);
  const s = REV[type] || REV.sala, sr = c.sampleRate, rt = s.t[0] + (s.t[1] - s.t[0]) * size / 100, n = Math.ceil(sr * (rt + s.pre)), b = c.createBuffer(2, n, sr);
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 1073741823.5 - 1;
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch), p = Math.round(s.pre * sr); let lp = 0;
    for (let i = p; i < n; i++) {
      const t = (i - p) / sr, env = 10 ** (-3 * t / rt), cut = 700 + (s.damp - 700) * Math.exp(-2.2 * t / rt), a = 1 - Math.exp(-2 * Math.PI * cut / sr);
      lp += a * (rnd() - lp); d[i] = lp * env * Math.min(1, t / .004) / Math.sqrt(a);
    }
    for (let e = 0; e < s.er; e++) d[Math.min(n - 1, p + Math.round(sr * (.004 + .006 * e + .003 * Math.abs(rnd()))))] += 2.2 * rnd() * .8 ** e;
  }
  irs.set(k, b); if (irs.size > 12) irs.delete(irs.keys().next().value);
  return b;
}
function curve(type, a) {
  const n = 2049, o = new Float32Array(n), k = 1 + a * (type === 'fuzz' ? 60 : type === 'overdrive' ? 26 : 9);
  for (let i = 0; i < n; i++) {
    const x = i / 1024 - 1;
    o[i] = type === 'fuzz' ? Math.max(-.75, Math.min(.9, x * k)) : type === 'overdrive' ? (x >= 0 ? Math.tanh(k * x) : Math.tanh(k * x * .7)) * .9 : Math.tanh(k * x) / Math.tanh(k);
  }
  return o;
}
let hissN;
const noise = c => { if (hissN?.sampleRate !== c.sampleRate) { hissN = c.createBuffer(1, c.sampleRate * 3, c.sampleRate); const d = hissN.getChannelData(0); let l = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; d[i] = w - l * .6; l = w; } } return hissN; };
const beatOf = { '1/4': 1, '1/8.': .75, '1/8': .5, '1/16': .25 };
const sig = f => [f.lowcut > 0, f.highcut > 0, !!(f.low || f.mid || f.high), f.comp > 0, f.drive > 0, f.tape > 0, f.echo > 0, f.reverb > 0].join();
export const echoSec = (p, f) => 60 / p.bpm * (beatOf[f.echoTime] || .5);

function buildFx(c, p, fx) {
  const nodes = [], ups = [], stops = [], add = n => (nodes.push(n), n);
  const input = add(c.createGain()); let last = input;
  const link = n => { last.connect(n); last = n; };
  const bq = (type, f, q) => { const n = add(c.createBiquadFilter()); n.type = type; n.frequency.value = f; if (q) n.Q.value = q; return n; };
  const set = (param, v) => { param.setTargetAtTime ? param.setTargetAtTime(v, c.currentTime, .02) : 0; };
  const reg = fn => { fn(fx, (q, v) => { q.value = v; }); ups.push(f => fn(f, set)); };
  const cap = c.sampleRate / 2 - 200;
  if (fx.lowcut) { const a = bq('highpass', 80, .54), b = bq('highpass', 80, 1.31); link(a); link(b); reg((f, s) => { s(a.frequency, 20 + f.lowcut * 3.8); s(b.frequency, 20 + f.lowcut * 3.8); }); }
  if (fx.low || fx.mid || fx.high) { const a = bq('lowshelf', 180), b = bq('peaking', 1100, .7), d = bq('highshelf', 4500); link(a); link(b); link(d); reg((f, s) => { s(a.gain, f.low); s(b.gain, f.mid); s(d.gain, f.high); }); }
  if (fx.comp) { const n = add(c.createDynamicsCompressor()); n.knee.value = 14; n.attack.value = .006; n.release.value = .18; link(n); reg((f, s) => { s(n.threshold, -8 - f.comp * .3); s(n.ratio, 1.5 + f.comp * .065); }); }
  if (fx.drive) {
    const g = add(c.createGain()), w = add(c.createWaveShaper()), o = add(c.createGain()), dc = bq('highpass', 25), lp = bq('lowpass', 9000); w.oversample = '4x'; g.gain.value = 1; link(w); link(dc); link(lp); link(o);
    let was = ''; reg((f, s) => { const k = f.driveType + f.drive; if (k !== was) { was = k; w.curve = curve(f.driveType, f.drive / 100); } s(o.gain, 1 - f.drive / 100 * (f.driveType === 'calida' ? .45 : .68)); s(lp.frequency, Math.min(cap, f.driveType === 'calida' ? 16000 : f.driveType === 'fuzz' ? 5200 : 7000)); });
  }
  if (fx.tape) {
    const hp = bq('highpass', 40), lp = bq('lowpass', 12000), w = add(c.createWaveShaper()), dl = add(c.createDelay(.05)), out = add(c.createGain()); dl.delayTime.value = .006; w.oversample = '2x'; w.curve = curve('calida', .22);
    link(hp); link(w); link(dl); link(lp); link(out);
    const lfo = (f, depth) => { const o = add(c.createOscillator()), g = add(c.createGain()); o.frequency.value = f; o.connect(g); g.connect(dl.delayTime); o.start(); stops.push(o); reg((q, s) => s(g.gain, depth * q.tape / 100)); };
    lfo(.55, .0026); lfo(6.3, .00016);
    const h = add(c.createBufferSource()), hg = add(c.createGain()), hf = bq('highpass', 1200); h.buffer = noise(c); h.loop = true; h.connect(hf); hf.connect(hg); hg.connect(out); h.start(); stops.push(h);
    reg((f, s) => { s(hp.frequency, 40 + f.tape * 1.6); s(lp.frequency, 13000 - f.tape * 92); s(hg.gain, .011 * (f.tape / 100) ** 1.5); s(out.gain, 1 - f.tape * .0015); });
  }
  if (fx.highcut) { const a = bq('lowpass', 8000, .54), b = bq('lowpass', 8000, 1.31); link(a); link(b); reg((f, s) => { const h = Math.min(cap, 18000 * (500 / 18000) ** (f.highcut / 100)); s(a.frequency, h); s(b.frequency, h); }); }
  if (fx.echo) {
    const o = add(c.createGain()), d = add(c.createDelay(3)), fb = add(c.createGain()), wet = add(c.createGain()), lp = bq('lowpass', 3800); last.connect(o); last.connect(d); d.connect(lp); lp.connect(fb); fb.connect(d); lp.connect(wet); wet.connect(o); last = o;
    reg((f, s) => { s(d.delayTime, echoSec(p, f)); s(fb.gain, f.echoFb / 100 * .9); s(wet.gain, f.echo / 100 * .9); });
  }
  if (fx.reverb) {
    const o = add(c.createGain()), dry = add(c.createGain()), v = add(c.createConvolver()), wet = add(c.createGain()), hp = bq('highpass', 160); last.connect(dry); dry.connect(o); last.connect(hp); hp.connect(v); v.connect(wet); wet.connect(o); last = o;
    let was = ''; reg((f, s) => { const k = f.reverbType + f.reverbSize; if (k !== was) { was = k; v.buffer = impulse(c, f.reverbType, f.reverbSize); } s(wet.gain, (f.reverb / 100) ** 1.3 * 1.5); s(dry.gain, 1 - f.reverb / 100 * .35); });
  }
  return { input, output: last, sig: sig(fx), update: f => ups.forEach(u => u(f)), dispose() { stops.forEach(s => { try { s.stop(); } catch { /* ya parado */ } }); nodes.forEach(n => n.disconnect()); } };
}

function buildTrack(c, p, t, dest) {
  const pan = c.createStereoPanner(), g = c.createGain(), inp = c.createGain(); let fx = buildFx(c, p, t.fx);
  inp.connect(fx.input); fx.output.connect(pan); pan.connect(g); g.connect(dest); pan.pan.value = t.pan / 100;
  return { input: inp, gain: g, pan, setFx(f, pr) { if (sig(f) === fx.sig) return fx.update(f); const n = buildFx(c, pr, f); inp.disconnect(); inp.connect(n.input); n.output.connect(pan); fx.dispose(); fx = n; }, dispose() { fx.dispose(); inp.disconnect(); pan.disconnect(); g.disconnect(); } };
}
/** El compresor y la cinta retrasan 6 ms cada uno: esas pistas se lanzan antes para que todas suenen a la vez. */
const lag = f => (f.comp ? .006 : 0) + (f.tape ? .006 : 0);
const audible = (p, t) => !t.mute && (t.solo || !p.tracks.some(x => x.solo));

function playClip(c, dest, clip, buf, from, t0) {
  const end = clipEnd(clip); if (end <= from + .001) return null;
  const skip = Math.max(0, from - clip.start), at = t0 + Math.max(0, clip.start - from), dur = clip.dur - skip;
  const s = c.createBufferSource(), g = c.createGain(); s.buffer = buf; s.connect(g); g.connect(dest);
  const v = gainOf(clip.db || 0), fi = Math.min(clip.dur / 2, Math.max(.004, clip.fadeIn || 0)), fo = Math.min(clip.dur / 2, Math.max(.004, clip.fadeOut || 0));
  const lvl = x => v * Math.max(0, Math.min(1, x / fi, (clip.dur - x) / fo));
  g.gain.setValueAtTime(0, at); if (skip) g.gain.linearRampToValueAtTime(lvl(skip + .004), at + .004);
  if (skip < fi) g.gain.linearRampToValueAtTime(v, at + fi - skip);
  if (skip < clip.dur - fo) g.gain.setValueAtTime(v, Math.max(at + .004, at + clip.dur - fo - skip));
  g.gain.linearRampToValueAtTime(0, at + dur);
  s.start(at, clip.offset + skip, dur); return s;
}
// Última red: por mucho que se suba el volumen, redondea los picos en vez de cortarlos.
const safety = Float32Array.from({ length: 4097 }, (_, i) => { const x = i / 2048 - 1, a = Math.abs(x); return Math.sign(x) * (a < .8 ? a : .8 + .17 * Math.tanh((a - .8) / .17)); });
function master(c, dest) { const inp = c.createGain(), l = c.createDynamicsCompressor(), o = c.createGain(); l.threshold.value = -3; l.knee.value = 0; l.ratio.value = 20; l.attack.value = .002; l.release.value = .12; o.gain.value = .84; const w = c.createWaveShaper(); w.curve = safety; inp.connect(l); l.connect(o); o.connect(w); w.connect(dest); return { input: inp, out: o }; }

// ---------- transporte ----------
let play = null, gen = 0;
export const isPlaying = () => !!play;
export const position = () => play ? Math.max(play.from - (play.lead || 0), play.from + ctx.currentTime - play.t0) : 0;

function click(at, accent, dest) {
  const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.value = accent ? 1760 : 1175; g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(accent ? 1 : .65, at + .001); g.gain.exponentialRampToValueAtTime(.001, at + .055);
  o.connect(g); g.connect(dest); o.start(at); o.stop(at + .06);
}
function metronome(p, s) {
  const spb = 60 / p.bpm; 
  let n = s.lead ? -Math.round(s.lead / spb) : Math.ceil(s.from / spb - 1e-6); // la entrada se cuenta desde el punto de grabación
  const tick = () => {
    for (;;) {
      const lead = s.lead && n < 0, beat = lead ? n : s.lead ? Math.ceil(s.from / spb - 1e-6) + n : n;
      const at = lead ? s.t0 + n * spb : s.t0 + beat * spb - s.from; if (at > ctx.currentTime + .18) break;
      if (at >= ctx.currentTime - .005) click(Math.max(at, ctx.currentTime), ((beat % p.beats) + p.beats) % p.beats === 0, lead ? s.countBus : s.metro);
      n++;
    }
  };
  tick(); s.timer = setInterval(tick, 40);
}

export async function start(p, from, { rec = null, onEnd } = {}) {
  wake(); stop(); const g = ++gen;
  if (rec && !mic) throw Error('micrófono');
  const [bufs] = await Promise.all([prepareAll(p), running()]); if (g !== gen) return false;
  const s = { p, from, rec, tracks: new Map(), sources: [], lead: rec && p.countIn ? p.countIn * p.beats * 60 / p.bpm : 0 };
  s.bus = ctx.createGain(); const m = master(ctx, s.bus); s.music = ctx.createGain(); s.music.gain.value = gainOf(p.masterDb); s.music.connect(m.input); s.bus.connect(ctx.destination);
  s.metro = ctx.createGain(); s.metro.gain.value = p.metro ? gainOf(p.metroDb) : 0; s.metro.connect(m.input);
  s.countBus = ctx.createGain(); s.countBus.gain.value = gainOf(p.metroDb); s.countBus.connect(m.input);
  for (const t of p.tracks) {
    const n = buildTrack(ctx, p, t, s.music); n.meter = ctx.createAnalyser(); n.meter.fftSize = 1024; n.gain.connect(n.meter); s.tracks.set(t.id, n); n.gain.gain.value = level(s, p, t);
  }
  s.t0 = ctx.currentTime + .12 + s.lead; play = s;
  for (const t of p.tracks) if (t.id !== rec) for (const c of t.clips) { const x = playClip(ctx, s.tracks.get(t.id).input, c, bufs.get(keyOf(c.audioId, t.fx)), from, s.t0 - lag(t.fx)); if (x) s.sources.push(x); }
  if (rec) { mic.take = { chunks: [], t0: s.t0 }; if (mic.monitor) mic.gain.connect(s.tracks.get(rec).input); }
  metronome(p, s);
  if (!rec) { const left = songEnd(p) - from + tailOf(p); s.endTimer = setTimeout(() => { if (play === s) { stop(); onEnd?.(); } }, (left + .15) * 1000); }
  return true;
}
const level = (s, p, t) => (s.rec ? (t.id === s.rec ? !t.mute : p.hearOthers && audible(p, t)) : audible(p, t)) ? gainOf(t.db) : 0;
export function stop() {
  gen++; const s = play; if (!s) return; play = null; clearInterval(s.timer); clearTimeout(s.endTimer);
  const t = ctx.currentTime; s.bus.gain.setValueAtTime(1, t); s.bus.gain.linearRampToValueAtTime(0, t + .025);
  if (mic?.monitor) try { mic.gain.disconnect(); mic.gain.connect(mic.sink); } catch { /* nada */ }
  setTimeout(() => { s.sources.forEach(x => { try { x.stop(); } catch { /* ya */ } }); s.tracks.forEach(x => x.dispose()); s.bus.disconnect(); }, 60);
}
/** Volumen, paneo, silencio y efectos mientras suena. */
export function refresh(p) {
  const s = play; if (!s) return; const t = ctx.currentTime;
  s.metro.gain.setTargetAtTime(p.metro ? gainOf(p.metroDb) : 0, t, .01); s.countBus.gain.setTargetAtTime(gainOf(p.metroDb), t, .01); s.music.gain.setTargetAtTime(gainOf(p.masterDb), t, .015);
  for (const x of p.tracks) { const n = s.tracks.get(x.id); if (!n) continue; n.gain.gain.setTargetAtTime(level(s, p, x), t, .015); n.pan.pan.setTargetAtTime(x.pan / 100, t, .015); n.setFx(x.fx, p); }
}
const mbuf = new Float32Array(1024);
export function meter(id) { const a = play?.tracks.get(id)?.meter; if (!a) return 0; a.getFloatTimeDomainData(mbuf); let m = 0; for (const v of mbuf) { const q = Math.abs(v); if (q > m) m = q; } return m; }
const tailOf = p => p.tracks.reduce((m, t) => Math.max(m, t.fx.reverb ? 2.5 : 0, t.fx.echo ? 2 : 0), .2);

// ---------- micrófono ----------
let mic = null;
export const micOpen = () => !!mic;
export const micLevel = () => { if (!mic) return 0; const v = mic.peak; mic.peak *= .8; return v; };
export const listMics = async () => (await navigator.mediaDevices?.enumerateDevices?.() || []).filter(d => d.kind === 'audioinput' && d.deviceId);
export async function openMic(deviceId, monitor = false, onLost) {
  wake(); if (mic && mic.want === (deviceId || '')) { mic.monitor = monitor; return mic.info; }
  closeMic();
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(Error('sin micrófono'), { name: 'NotSupportedError' });
  session('play-and-record');
  const base = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }; let stream;
  try {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { ...base, deviceId: { exact: deviceId } } : base }); }
    catch (e) { if (!deviceId || !['OverconstrainedError', 'NotFoundError'].includes(e.name)) throw e; stream = await navigator.mediaDevices.getUserMedia({ audio: base }); }
  } catch (e) { session('playback'); throw e; }
  await running(); if (!ctx.worklet) ctx.worklet = ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url)).catch(e => { ctx.worklet = null; throw e; });
  try { await ctx.worklet; } catch (e) { stream.getTracks().forEach(t => t.stop()); throw e; }
  const src = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'recorder', { channelCount: 1, channelCountMode: 'explicit' }), sink = ctx.createGain(), gain = ctx.createGain();
  sink.gain.value = 0; sink.connect(ctx.destination); src.connect(node); node.connect(sink); src.connect(gain); gain.connect(sink);
  const track = stream.getAudioTracks()[0], m = { stream, src, node, sink, gain, peak: 0, take: null, monitor, want: deviceId || '', info: { label: track.label, deviceId: track.getSettings?.().deviceId || deviceId || '' } };
  node.port.onmessage = ({ data }) => { let q = 0; for (const v of data.data) { const a = Math.abs(v); if (a > q) q = a; } m.peak = Math.max(m.peak, q); if (m.take) { m.take.chunks.push(data); m.take.live?.(data); } };
  track.onended = () => { if (mic === m) { onLost?.(); } };
  mic = m; return m.info;
}
export function closeMic() { const m = mic; if (!m) return; mic = null; m.stream.getTracks().forEach(t => { t.onended = null; t.stop(); }); m.node.port.onmessage = null; for (const n of [m.src, m.node, m.gain, m.sink]) n.disconnect(); session('playback'); }
export const onLive = fn => { if (mic?.take) mic.take.live = d => fn(d, (d.frame / ctx.sampleRate) - mic.take.t0); };
/** Retraso de ida y vuelta estimado cuando no se ha calibrado. */
export const guessLatency = () => Math.min(.4, (ctx?.baseLatency || .006) + (ctx?.outputLatency || .02) + .018);

const join = (chunks, a, n) => { const o = new Float32Array(Math.max(0, n)); for (const c of chunks) { const at = c.frame - a, s = Math.max(0, -at), e = Math.min(c.data.length, n - at); if (e > s) o.set(c.data.subarray(s, e), at + s); } return o; };
/** Corta la toma en su sitio, descontando el retraso, y la guarda. Devuelve el clip o null. */
export async function finishTake(projectId, from, latency) {
  const take = mic?.take; if (!take) return null; const endT = ctx.currentTime; stop();
  await new Promise(r => setTimeout(r, latency * 1000 + 70)); if (mic) mic.take = null; // espera lo último que venía en camino
  const sr = ctx.sampleRate, t0 = Math.round((take.t0 + latency) * sr), last = take.chunks.at(-1); if (!last) return null;
  const n = Math.min(last.frame + last.data.length - t0, Math.round((endT - take.t0) * sr)); if (n < sr * .15) return null;
  const pre = Math.max(0, Math.min(Math.round(.5 * sr), t0 - take.chunks[0].frame)); // medio segundo de margen por si entraste antes
  const f = join(take.chunks, t0 - pre, n + pre), id = uid();
  raw.set(id, Promise.resolve({ sr, chs: [f], peaks: peaks(f), dur: f.length / sr }));
  await saveAudio({ id, projectId, sr, chs: [toInt16(f).buffer] });
  return { id: uid(), audioId: id, start: from, offset: pre / sr, dur: n / sr, db: 0, fadeIn: 0, fadeOut: 0 };
}
export async function calibrate() {
  wake(); stop(); await running(); const m = mic, sr = ctx.sampleRate, c = chirp(sr), b = ctx.createBuffer(1, c.length, sr); b.copyToChannel(c, 0);
  const t0 = ctx.currentTime + .4, times = [0, .6, 1.2, 1.8, 2.4]; m.take = { chunks: [], t0 };
  const l = master(ctx, ctx.destination); // por el mismo camino que la música: su limitador también retrasa
  for (const t of times) { const s = ctx.createBufferSource(); s.buffer = b; s.connect(l.input); s.start(t0 + t); }
  await new Promise(r => setTimeout(r, 3600)); const a = Math.round((t0 - .1) * sr), rec = join(m.take.chunks, a, Math.round(3.1 * sr)); m.take = null;
  return call('latency', { rec, sr, times: times.map(t => t + .1) });
}

// ---------- importar y exportar ----------
export async function importFile(file, projectId) {
  wake(); const b = await ctx.decodeAudioData(await file.arrayBuffer()); const chs = [b.getChannelData(0)];
  if (b.numberOfChannels > 1) { const r = b.getChannelData(1); let same = true; for (let i = 0; i < r.length; i += 97) if (Math.abs(r[i] - chs[0][i]) > 1e-4) { same = false; break; } if (!same) chs.push(r); }
  const id = uid(); await saveAudio({ id, projectId, sr: b.sampleRate, chs: chs.map(c => toInt16(c).buffer) });
  return { id: uid(), audioId: id, start: 0, offset: 0, dur: b.duration, db: 0, fadeIn: 0, fadeOut: 0 };
}
export async function mixdown(p, only = null) {
  const q = only ? { ...p, tracks: p.tracks.filter(t => t.id === only).map(t => ({ ...t, mute: false, solo: false })) } : p;
  const bufs = await prepareAllKeep(q), sr = 44100, end = songEnd(q) + tailOf(q), c = new OfflineAudioContext(2, Math.ceil(end * sr), sr), m = master(c, c.destination), mus = c.createGain(); mus.gain.value = gainOf(p.masterDb); mus.connect(m.input);
  for (const t of q.tracks) if (audible(q, t)) { const n = buildTrack(c, q, t, mus); n.gain.gain.value = gainOf(t.db); for (const k of t.clips) playClip(c, n.input, k, bufs.get(keyOf(k.audioId, t.fx)), 0, .012 - lag(t.fx)); }
  const b = await c.startRendering(); return { sr, chs: [b.getChannelData(0), b.getChannelData(1)] };
}
async function prepareAllKeep(p) { const o = new Map(); for (const t of p.tracks) for (const c of t.clips) o.set(keyOf(c.audioId, t.fx), await prepare(c.audioId, t.fx)); return o; }
/** Volumen automático: sube cada grabación antes de los efectos y luego la pista ya procesada, hasta un nivel fuerte sin saturar. */
export async function autoLevel(p, id) {
  const q = structuredClone(p), t = q.tracks.find(x => x.id === id), goal = -4, dbOf = v => 20 * Math.log10(v), half = v => Math.round(v * 2) / 2, bufs = await prepareAllKeep({ tracks: [t] }), top = {};
  if (!t.clips.length) return null;
  for (const c of t.clips) { const b = bufs.get(keyOf(c.audioId, t.fx)), sr = b.sampleRate, chs = Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i)); top[c.audioId] = Math.max(top[c.audioId] || 0, peakOf(chs, Math.round(c.offset * sr), Math.min(b.length, Math.round((c.offset + c.dur) * sr)))); }
  if (!Object.values(top).some(v => v > .0015)) return null;
  for (const c of t.clips) if (top[c.audioId] > .0015) c.db = half(Math.max(-24, Math.min(36, goal - dbOf(top[c.audioId]))));
  const sr = 44100, o = new OfflineAudioContext(2, Math.ceil((songEnd({ tracks: [t] }) + .1) * sr), sr), n = buildTrack(o, q, { ...t, pan: 0 }, o.destination);
  for (const c of t.clips) playClip(o, n.input, c, bufs.get(keyOf(c.audioId, t.fx)), 0, .012 - lag(t.fx));
  const r = await o.startRendering(), pk = peakOf([r.getChannelData(0), r.getChannelData(1)]);
  return { db: pk > .0005 ? half(Math.max(-12, Math.min(30, goal - dbOf(pk)))) : t.db, clips: Object.fromEntries(t.clips.map(c => [c.id, c.db])) };
}
export const mp3 = ({ sr, chs }) => call('mp3', { sr, chs });
