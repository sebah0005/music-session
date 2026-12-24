// Cierra el circuito salida→entrada dentro del navegador con un retraso conocido y mide la sincronía de una sobregrabación.
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '../docs'), mt = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
const srv = http.createServer((q, r) => { const u = q.url.split('?')[0], f = path.join(root, u === '/' ? 'index.html' : u); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': mt[path.extname(f)] || 'text/plain' }); r.end(d); }); }).listen(0);
const ok = (n, c) => { console.log(c ? '  ok ' : 'FALLA', n); if (!c) process.exitCode = 1; };
(async () => {
  const url = `http://localhost:${srv.address().port}/`, b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }), cx = await b.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }), p = await cx.newPage(); await cx.route(/fonts\.g/, r => r.abort()); p.on('pageerror', e => ok('error ' + e, false));
  await p.addInitScript(() => {
    const con = AudioNode.prototype.connect; let tap; const get = c => tap ??= (() => { const d = c.createMediaStreamDestination(), l = c.createDelay(1); l.delayTime.value = .18; con.call(l, d); return { d, l }; })();
    AudioNode.prototype.connect = function (n, ...a) { if (n === this.context.destination && this.context instanceof AudioContext) con.call(this, get(this.context).l); return con.call(this, n, ...a); };
    navigator.mediaDevices.getUserMedia = async () => { const e = await import('/engine.js'); return get(e.wake()).d.stream.clone(); };
  });
  await p.goto(url); await p.click('[data-a=new]'); await p.click('dialog .main'); await p.waitForSelector('.ed');
  const res = await p.evaluate(async () => {
    const e = await import('./engine.js'), s = await import('./store.js'), { chirp } = await import('./dsp.js'); e.wake(); await e.openMic('', false);
    const lat = await e.calibrate(), sr = 48000, pr = s.newProject('x', 120), t = s.newTrack(1), t2 = s.newTrack(2), d = new Int16Array(sr * 3), c = chirp(sr), at = [.5, 1.25, 2.1]; for (const x of at) c.forEach((v, i) => d[Math.round(x * sr) + i] = v * 20000);
    await s.saveAudio({ id: 'k', projectId: pr.id, sr, chs: [d.buffer] }); t.clips.push({ id: 'c', audioId: 'k', start: 0, offset: 0, dur: 3, db: 0, fadeIn: 0, fadeOut: 0 }); pr.tracks.push(t, t2); pr.metro = false; pr.countIn = 1; pr.metroDb = -48;
    const take = async hear => { pr.hearOthers = hear; await e.start(pr, 0, { rec: t2.id }); await new Promise(r => setTimeout(r, 2000 + 3000)); const k = await e.finishTake(pr.id, 0, lat), a = await s.getAudio(k.audioId), x = new Int16Array(a.chs[0]), o = Math.round(k.offset * a.sr); const pos = at.map(w => { let best = 0, w0 = 0; for (let l = -2400; l < 2400; l++) { let q = 0; for (let i = 0; i < c.length; i += 2) q += (x[o + Math.round(w * a.sr) + l + i] || 0) * c[i]; if (Math.abs(q) > best) { best = Math.abs(q); w0 = l; } } return w0 / a.sr * 1000; }); return { pos, max: x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) }; };
    const A = await take(true); t.fx.comp = 40; t.fx.tape = 1; const A2 = await take(true); t.fx.comp = t.fx.tape = 0; const B = await take(false); e.closeMic(); return { lat, A, A2, B };
  });
  console.log('    ', JSON.stringify(res)); ok('calibración encuentra el retraso', res.lat > .17 && res.lat < .4); ok('la sobregrabación queda a < 3 ms', res.A.pos.every(v => Math.abs(v) < 3)); ok('con compresor y casete también', res.A2.pos.every(v => Math.abs(v) < 3)); ok('sin escuchar las otras, no suenan', res.A.max > 1000 && res.B.max < 30);
  // dedo: arrastrar un clip seleccionado y pellizcar para acercar
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.locator('[data-a=import]').first().click()]); await fc.setFiles(__dirname + '/tono.mp3'); await p.waitForSelector('.clip[data-c]'); await p.waitForTimeout(400); await p.locator('.clip').tap({ position: { x: 60, y: 30 } }); const cdp = await cx.newCDPSession(p), T = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  let bx = await p.locator('.clip').boundingBox(); const x = bx.x + 70, y = bx.y + 35; await T('touchStart', [[x, y]]); for (let i = 1; i <= 8; i++) await T('touchMove', [[x + i * 6, y]]); await T('touchEnd', []); await p.waitForTimeout(100); const l = await p.locator('.clip').evaluate(e => parseFloat(e.style.left)); ok('arrastre con el dedo: ' + l, l === 48);
  const w0 = (await p.locator('.clip').boundingBox()).width; await T('touchStart', [[200, 400], [260, 400]]); for (let i = 1; i <= 6; i++) await T('touchMove', [[200 - i * 5, 400], [260 + i * 5, 400]]); await T('touchEnd', []); await p.waitForTimeout(100); const w1 = (await p.locator('.clip').boundingBox()).width; ok(`pellizco: ${w0} → ${w1}`, w1 > w0 * 1.6);
  const sc = () => p.locator('.tl').evaluate(e => e.scrollLeft), s0 = await sc(); await T('touchStart', [[300, 500]]); for (let i = 1; i <= 8; i++) await T('touchMove', [[300 - i * 15, 500]]); await T('touchEnd', []); await p.waitForTimeout(200); ok('desplazar con un dedo', await sc() > s0 + 40);
  await p.screenshot({ path: __dirname + '/shots/20-tactil.png' });
  await p.waitForFunction(() => navigator.serviceWorker.controller || navigator.serviceWorker.ready.then(() => true)); await p.waitForTimeout(500); await cx.setOffline(true); srv.close(); srv.closeAllConnections(); await p.reload(); await p.waitForSelector('.ed .clip'); ok('abre sin conexión', true);
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
