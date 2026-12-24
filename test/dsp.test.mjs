import test from 'node:test'; import assert from 'node:assert/strict';
import { pitchShift, denoise, chirp, findLatency, fft } from '../docs/dsp.js';
import { wav, readWav, zip, unzip } from '../docs/files.js';
const sr = 48000, sine = (f, s) => Float32Array.from({ length: s * sr }, (_, i) => .5 * Math.sin(2 * Math.PI * f * i / sr));
const freq = (x) => { const N = 32768, re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < N; i++) re[i] = x[20000 + i] * (.5 - .5 * Math.cos(2 * Math.PI * i / N)); fft(N)(re, im); let b = 0, m = 0, tot = 0; for (let k = 1; k < N / 2; k++) { const v = re[k] ** 2 + im[k] ** 2; tot += v; if (v > m) { m = v; b = k; } } let near = 0; for (let k = b - 4; k <= b + 4; k++) near += re[k] ** 2 + im[k] ** 2; return { f: b * sr / N, pure: near / tot }; };
const rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] ** 2; return Math.sqrt(s / (b - a)); };
for (const st of [-24, -12, -5, 3, 12, 24]) test(`tono ${st}`, () => {
  const x = sine(220, 2), [y] = pitchShift([x], st, sr), r = freq(y);
  assert.equal(y.length, x.length); assert.ok(Math.abs(r.f / (220 * 2 ** (st / 12)) - 1) < .015, r.f); assert.ok(r.pure > .97, 'pureza ' + r.pure);
  const g = rms(y, 20000, 70000) / rms(x, 20000, 70000); assert.ok(g > .9 && g < 1.1, 'nivel ' + g);
});
test('el tono no mueve los ataques', () => {
  const x = new Float32Array(sr * 3); for (const t of [.5, 1, 1.5, 2]) for (let i = 0; i < 20000; i++) x[t * sr + i] += Math.exp(-i / 5000) * Math.sin(2 * Math.PI * 196 * i / sr) * .6;
  const [y] = pitchShift([x], -12, sr);
  for (const t of [.5, 1, 1.5, 2]) { const pre = rms(y, (t - .1) * sr, (t - .04) * sr), post = rms(y, (t + .02) * sr, (t + .08) * sr); assert.ok(post > pre * 5, `${t}: ${pre} ${post}`); }
});
test('estéreo: conserva la relación entre canales', () => { const x = sine(330, 2), [l, r] = pitchShift([x, x.map(v => v * .5)], 5, sr); for (let i = 30000; i < 30100; i++) assert.ok(Math.abs(l[i] * .5 - r[i]) < 1e-4); });
test('quita ruido de fondo y respeta la nota', () => {
  let s = 1; const rnd = () => ((s = s * 16807 % 2147483647) / 2147483647 - .5) * .06;
  const x = new Float32Array(sr * 4).map((_, i) => rnd() + (i > sr * 2 ? .4 * Math.sin(2 * Math.PI * 440 * i / sr) : 0)), [y] = denoise([x], 1);
  const drop = 20 * Math.log10(rms(y, sr * .5, sr * 1.5) / rms(x, sr * .5, sr * 1.5)); assert.ok(drop < -15, drop + ' dB');
  assert.ok(Math.abs(rms(y, sr * 2.5, sr * 3.5) / .2828 - 1) < .06);
});
test('mide la latencia, y dice que no si no hay chasquidos', () => {
  const rec = new Float32Array(sr * 4).map(() => (Math.random() - .5) * .01), c = chirp(sr), times = [.5, 1.1, 1.7, 2.3, 2.9], lat = .137;
  assert.equal(findLatency(rec, sr, times), null);
  for (const t of times) c.forEach((v, i) => rec[Math.round((t + lat) * sr) + i] += v * .1);
  assert.ok(Math.abs(findLatency(rec, sr, times) - lat) < .0005);
});
test('wav y zip van y vuelven', async () => {
  const a = Int16Array.from([1, -2, 32767, -32768]), w = wav([a, a], 48000), z = await unzip(new Uint8Array(await zip([{ name: 'año.wav', data: w }, { name: 'p.json', data: new TextEncoder().encode('{}') }]).arrayBuffer()));
  const r = readWav(z['año.wav']); assert.deepEqual([...r.chs[1]], [...a]); assert.equal(r.sr, 48000); assert.equal(new TextDecoder().decode(z['p.json']), '{}');
});
test('al quitar ruido no baja el volumen de lo que suena', () => {
  let s = 1; const rnd = () => ((s = s * 16807 % 2147483647) / 2147483647 - .5) * .08;
  const x = new Float32Array(sr * 6).map((_, i) => rnd() + (i > sr && Math.floor(i / sr * 2) % 2 ? .05 * Math.sin(2 * Math.PI * 300 * i / sr) : 0)), [y] = denoise([x], .7), g = rms(y, sr * 2.6, sr * 2.9) / rms(x, sr * 2.6, sr * 2.9); assert.ok(g > .85, g);
});
