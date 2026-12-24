// Procesado de audio puro (sin navegador): se usa en el worker y en las pruebas.

const ffts = new Map();
export function fft(n) {
  if (ffts.has(n)) return ffts.get(n);
  const bits = Math.log2(n), rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  const run = (re, im, inv) => {
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size <<= 1) {
      const h = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) for (let j = 0, k = 0; j < h; j++, k += step) {
        const c = cos[k], s = inv ? sin[k] : -sin[k], a = i + j, b = a + h;
        const tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
    if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  };
  ffts.set(n, run);
  return run;
}
const hann = n => Float64Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / n));

/** Estira en el tiempo (ratio 2 = el doble de largo) con vocoder de fase y fase bloqueada por picos.
 *  Todos los canales comparten las mismas rotaciones, así la imagen estéreo no se mueve. */
export function stretch(chs, ratio, sr) {
  const N = sr < 32000 ? 2048 : 4096, H = N / 4, half = N / 2 + 1, F = fft(N), w = hann(N);
  const len = chs[0].length, outLen = Math.max(1, Math.round(len * ratio)), C = chs.length;
  const out = chs.map(() => new Float32Array(outLen));
  const mk = () => chs.map(() => [new Float64Array(N), new Float64Array(N)]);
  const X = mk(), P = mk();
  const load = (dst, at) => {
    for (let c = 0; c < C; c++) {
      const [re, im] = dst[c], s = chs[c];
      for (let i = 0; i < N; i++) { const p = at + i; re[i] = p >= 0 && p < len ? s[p] * w[i] : 0; im[i] = 0; }
      F(re, im, false);
    }
  };
  const xr = new Float64Array(half), xi = new Float64Array(half), pr = new Float64Array(half), pi = new Float64Array(half);
  const yr = new Float64Array(half), yi = new Float64Array(half), mag = new Float64Array(half);
  const sum = (src, r, i) => { r.fill(0); i.fill(0); for (const [a, b] of src) for (let k = 0; k < half; k++) { r[k] += a[k]; i[k] += b[k]; } };
  const frames = Math.ceil((outLen + N) / H);
  for (let f = 0; f <= frames; f++) {
    const at = Math.round(f * H / ratio) - N / 2;
    load(X, at); sum(X, xr, xi);
    let first = f === 0;
    if (!first) {
      load(P, at - H); sum(P, pr, pi);
      let flux = 0, tot = 1e-9;
      for (let k = 0; k < half; k++) { mag[k] = Math.hypot(xr[k], xi[k]); const m = Math.hypot(pr[k], pi[k]); tot += m; if (mag[k] > m) flux += mag[k] - m; }
      first = flux / tot > 1.6; // ataque fuerte: se copia la fase original para no emborronarlo
    }
    if (first) { yr.set(xr); yi.set(xi); }
    else {
      const peaks = [];
      for (let k = 2; k < half - 2; k++) if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1] && mag[k] > mag[k - 2] && mag[k] >= mag[k + 2]) peaks.push(k);
      if (!peaks.length) peaks.push(1);
      let from = 0;
      for (let q = 0; q < peaks.length; q++) {
        const p = peaks[q];
        let to = half;
        if (q + 1 < peaks.length) { to = p + 1; let m = mag[p]; for (let k = p + 1; k < peaks[q + 1]; k++) if (mag[k] < m) { m = mag[k]; to = k; } }
        // rotación = fase de salida anterior − fase de entrada un salto antes
        let ur = yr[p] * pr[p] + yi[p] * pi[p], ui = yi[p] * pr[p] - yr[p] * pi[p];
        const m = Math.hypot(ur, ui);
        if (m > 1e-20) { ur /= m; ui /= m; } else { ur = 1; ui = 0; }
        for (let k = from; k < to; k++) {
          yr[k] = xr[k] * ur - xi[k] * ui; yi[k] = xr[k] * ui + xi[k] * ur;
          for (const [a, b] of X) { const t = a[k] * ur - b[k] * ui; b[k] = a[k] * ui + b[k] * ur; a[k] = t; }
        }
        from = to;
      }
    }
    const pos = f * H - N / 2;
    for (let c = 0; c < C; c++) {
      const [re, im] = X[c], o = out[c];
      im[0] = 0; im[N / 2] = 0;
      for (let k = 1; k < N / 2; k++) { re[N - k] = re[k]; im[N - k] = -im[k]; }
      F(re, im, true);
      for (let i = 0; i < N; i++) { const p = pos + i; if (p >= 0 && p < outLen) o[p] += re[i] * w[i] / 1.5; }
    }
  }
  return out;
}

/** Lee la señal a `rate` veces la velocidad (sinc con ventana, sin aliasing). */
export function resample(x, rate, outLen) {
  const cut = Math.min(1, 1 / rate) * .97, Z = 16, hw = Math.ceil(Z / cut), R = 512;
  const table = new Float32Array(hw * R + 2);
  for (let i = 0; i < table.length; i++) {
    const t = i / R, a = Math.PI * t * cut;
    table[i] = t >= hw ? 0 : (a < 1e-9 ? 1 : Math.sin(a) / a) * cut * (.5 + .5 * Math.cos(Math.PI * t / hw));
  }
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const p = i * rate, a = Math.max(0, Math.ceil(p - hw)), b = Math.min(x.length - 1, Math.floor(p + hw));
    let s = 0;
    for (let j = a; j <= b; j++) s += x[j] * table[(Math.abs(p - j) * R + .5) | 0];
    out[i] = s;
  }
  return out;
}

export function pitchShift(chs, semis, sr) {
  if (!semis) return chs;
  const r = 2 ** (semis / 12), n = chs[0].length;
  return stretch(chs, r, sr).map(c => resample(c, r, n));
}

/** Quita ruido constante (ventilador, zumbido, soplido): aprende el fondo de los momentos más callados. amount 0–1 */
export function denoise(chs, amount) {
  if (!amount) return chs;
  const N = 2048, H = 512, half = N / 2 + 1, F = fft(N), w = hann(N), len = chs[0].length;
  const floor = 1 - amount * .95, over = 1 + 1.6 * amount;
  const out = chs.map(x => {
    const frames = Math.ceil((len + N) / H) + 1, re = new Float64Array(N), im = new Float64Array(N);
    const load = f => { const at = f * H - N / 2 - H; for (let i = 0; i < N; i++) { const p = at + i; re[i] = p >= 0 && p < len ? x[p] * w[i] : 0; im[i] = 0; } F(re, im, false); return at; };
    const picks = [], every = Math.max(1, Math.floor(frames / 500));
    for (let f = 3; f < frames - 4; f += every) {
      load(f);
      const m = new Float32Array(half); let e = 0;
      for (let k = 0; k < half; k++) { m[k] = Math.hypot(re[k], im[k]); e += m[k]; }
      if (e > 1e-4) picks.push({ m, e });
    }
    if (picks.length < 4) return x.slice();
    picks.sort((a, b) => a.e - b.e);
    const quiet = picks.slice(0, Math.max(3, Math.ceil(picks.length * .12))), noise = new Float32Array(half);
    for (const q of quiet) for (let k = 0; k < half; k++) noise[k] += q.m[k] / quiet.length;
    const out = new Float32Array(len), g = new Float32Array(half).fill(floor), raw = new Float32Array(half);
    for (let f = 0; f < frames; f++) {
      const at = load(f);
      for (let k = 0; k < half; k++) {
        const m = Math.hypot(re[k], im[k]) + 1e-12, q = noise[k] * over * 1.5 / m;
        raw[k] = Math.max(floor, 1 - q * q);
      }
      for (let k = 0; k < half; k++) {
        const s = (raw[Math.max(0, k - 2)] + raw[Math.max(0, k - 1)] + raw[k] * 2 + raw[Math.min(half - 1, k + 1)] + raw[Math.min(half - 1, k + 2)]) / 6;
        g[k] = s > g[k] ? g[k] * .25 + s * .75 : g[k] * .75 + s * .25;
        re[k] *= g[k]; im[k] *= g[k];
        if (k && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; }
      }
      F(re, im, true);
      for (let i = 0; i < N; i++) { const p = at + i; if (p >= 0 && p < len) out[p] += re[i] * w[i] / 1.5; }
    }
    return out;
  });
  // Al quitar ruido se pierde nivel: se devuelve comparando los momentos fuertes de antes y después.
  const g = Math.max(1, Math.min(4, loud(chs) / (loud(out) + 1e-9)));
  if (g > 1.01) for (const c of out) for (let i = 0; i < len; i++) c[i] *= g;
  return out;
}
const loud = chs => {
  const n = 2400, v = [];
  for (let i = 0; i + n <= chs[0].length; i += n) { let s = 0; for (const c of chs) for (let j = i; j < i + n; j += 3) s += c[j] * c[j]; v.push(s); }
  return v.length ? Math.sqrt(v.sort((a, b) => a - b)[Math.floor(v.length * .95)] / (n / 3 * chs.length)) : 0;
};
/** Pico sin contar los chasquidos sueltos (el 0,05 % más alto). */
export function peakOf(chs, a = 0, b = chs[0].length) {
  const h = new Uint32Array(4096); let n = 0;
  for (const c of chs) for (let i = a; i < b; i += 2) { h[Math.min(4095, Math.abs(c[i]) * 1024 | 0)]++; n++; }
  let left = n * .0005; for (let i = 4095; i > 0; i--) { left -= h[i]; if (left < 0) return (i + 1) / 1024; }
  return 0;
}

/** Chasquido de la calibración y búsqueda de cuánto tarda en volver por el micrófono. */
export function chirp(sr) {
  const n = Math.round(sr * .012), o = new Float32Array(n);
  for (let i = 0; i < n; i++) { const t = i / sr; o[i] = Math.sin(2 * Math.PI * (900 * t + 150000 * t * t)) * Math.sin(Math.PI * i / n) * .9; }
  return o;
}
export function findLatency(rec, sr, times, maxLat = .5) {
  const c = chirp(sr), found = [];
  let ce = 0; for (const v of c) ce += v * v;
  for (const t of times) {
    const a = Math.round(t * sr), n = Math.round(maxLat * sr);
    let best = 0, at = 0;
    for (let l = 0; l < n && a + l + c.length < rec.length; l++) {
      let s = 0, e = 1e-9;
      for (let i = 0; i < c.length; i += 2) { const v = rec[a + l + i]; s += v * c[i]; e += v * v; }
      const q = Math.abs(s) / Math.sqrt(e * ce / 2) * Math.min(1, Math.sqrt(e) / .02);
      if (q > best) { best = q; at = l; }
    }
    if (best > .35) found.push(at / sr);
  }
  if (found.length < Math.ceil(times.length / 2)) return null;
  found.sort((x, y) => x - y);
  const mid = found[found.length >> 1], near = found.filter(v => Math.abs(v - mid) < .006);
  return near.length >= Math.ceil(times.length / 2) ? near.reduce((x, y) => x + y) / near.length : null;
}

export function toInt16(f) { const o = new Int16Array(f.length); for (let i = 0; i < f.length; i++) { const v = Math.max(-1, Math.min(1, f[i])); o[i] = Math.round(v * 32767); } return o; }
export function toFloat(i16) { const o = new Float32Array(i16.length); for (let i = 0; i < o.length; i++) o[i] = i16[i] / 32767; return o; }
/** [mín, máx, mín, máx…] cada `step` muestras. */
export function peaks(f, step = 256) {
  const n = Math.ceil(f.length / step), o = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { let a = 1, b = -1; for (let j = i * step, e = Math.min(f.length, j + step); j < e; j++) { if (f[j] < a) a = f[j]; if (f[j] > b) b = f[j]; } o[i * 2] = a; o[i * 2 + 1] = b; }
  return o;
}
