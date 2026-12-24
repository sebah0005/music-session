// WAV y ZIP (sin dependencias).
export function wav(chs, sr) { // chs: Int16Array[]
  const C = chs.length, n = chs[0].length, b = new ArrayBuffer(44 + n * C * 2), v = new DataView(b);
  const s = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + n * C * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, C, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * C * 2, true); v.setUint16(32, C * 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * C * 2, true);
  const o = new Int16Array(b, 44);
  for (let c = 0; c < C; c++) for (let i = 0, k = c; i < n; i++, k += C) o[k] = chs[c][i];
  return new Uint8Array(b);
}
export function readWav(u8) {
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), id = o => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (u8.length < 44 || id(0) !== 'RIFF') throw Error('wav');
  let o = 12, C = 1, sr = 44100;
  while (o + 8 <= u8.length) {
    const t = id(o), n = v.getUint32(o + 4, true);
    if (t === 'fmt ') { C = v.getUint16(o + 10, true); sr = v.getUint32(o + 12, true); if (v.getUint16(o + 22, true) !== 16) throw Error('wav'); }
    if (t === 'data') {
      const len = Math.floor(Math.min(n, u8.length - o - 8) / 2 / C), chs = Array.from({ length: C }, () => new Int16Array(len));
      for (let i = 0, p = o + 8; i < len; i++) for (let c = 0; c < C; c++, p += 2) chs[c][i] = v.getInt16(p, true);
      return { chs, sr };
    }
    o += 8 + n + (n & 1);
  }
  throw Error('wav');
}
const T = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export const crc = u => { let c = ~0; for (let i = 0; i < u.length; i++) c = T[(c ^ u[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
export function zip(files) { // [{name, data: Uint8Array}] → Blob
  const enc = new TextEncoder(), parts = [], dir = []; let at = 0;
  for (const { name, data } of files) {
    const n = enc.encode(name), c = crc(data);
    const head = central => {
      const h = new DataView(new ArrayBuffer(central ? 46 : 30)); let o = 0;
      const u4 = x => { h.setUint32(o, x, true); o += 4; }, u2 = x => { h.setUint16(o, x, true); o += 2; };
      u4(central ? 0x02014b50 : 0x04034b50); if (central) u2(20); u2(20); u2(0x800); u2(0); u2(0); u2(0x21); u4(c); u4(data.length); u4(data.length); u2(n.length); u2(0);
      if (central) { u2(0); u2(0); u2(0); u4(0); u4(at); }
      return new Uint8Array(h.buffer);
    };
    dir.push(head(true), n); parts.push(head(false), n, data); at += 30 + n.length + data.length;
  }
  const size = dir.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, at, true);
  return new Blob([...parts, ...dir, new Uint8Array(e.buffer)], { type: 'application/zip' });
}
export async function unzip(u8) {
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), out = {};
  let e = u8.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw Error('zip');
  let o = v.getUint32(e + 16, true);
  for (let i = v.getUint16(e + 10, true); i--;) {
    if (v.getUint32(o, true) !== 0x02014b50) throw Error('zip');
    const method = v.getUint16(o + 10, true), size = v.getUint32(o + 20, true), n = v.getUint16(o + 28, true), at = v.getUint32(o + 42, true);
    const name = new TextDecoder().decode(u8.subarray(o + 46, o + 46 + n)), s = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    let d = u8.slice(s, s + size);
    if (method === 8) d = new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    out[name] = d; o += 46 + n + v.getUint16(o + 30, true) + v.getUint16(o + 32, true);
  }
  return out;
}
