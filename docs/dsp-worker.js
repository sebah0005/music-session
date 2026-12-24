import { denoise, pitchShift, findLatency, toInt16 } from './dsp.js';
onmessage = async ({ data: m }) => {
  try {
    let r;
    if (m.op === 'process') r = pitchShift(denoise(m.chs, m.dn), m.pitch, m.sr);
    if (m.op === 'latency') r = findLatency(m.rec, m.sr, m.times);
    if (m.op === 'mp3') {
      const { Mp3Encoder } = await import('./vendor/lame.js');
      const enc = new Mp3Encoder(2, m.sr, 192), L = toInt16(m.chs[0]), R = toInt16(m.chs[1]), out = [];
      for (let i = 0; i < L.length; i += 1152) { const b = enc.encodeBuffer(L.subarray(i, i + 1152), R.subarray(i, i + 1152)); if (b.length) out.push(new Uint8Array(b)); }
      const b = enc.flush(); if (b.length) out.push(new Uint8Array(b));
      r = new Blob(out, { type: 'audio/mpeg' });
    }
    postMessage({ id: m.id, r }, Array.isArray(r) ? r.map(c => c.buffer) : []);
  } catch (e) { postMessage({ id: m.id, error: String(e) }); }
};
