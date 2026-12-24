const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '../docs'), shots = path.join(__dirname, 'shots'); fs.mkdirSync(shots, { recursive: true });
const mt = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
const srv = http.createServer((q, r) => { const f = path.join(root, q.url.split('?')[0] === '/' ? 'index.html' : q.url.split('?')[0]); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': mt[path.extname(f)] || 'text/plain' }); r.end(d); }); }).listen(0);
(async () => {
  const url = `http://localhost:${srv.address().port}/`, b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${__dirname}/mic.wav`, '--autoplay-policy=no-user-gesture-required'] });
  const cx = await b.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, permissions: ['microphone'], acceptDownloads: true }), p = await cx.newPage(), errs = [];
  await cx.route(/fonts\.g/, r => r.abort());
  p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED/.test(m.text())) errs.push(m.text()); });
  const shot = n => p.screenshot({ path: `${shots}/${n}.png` }), a = (n, x = '') => p.locator(`[data-a="${n}"]${x}`).first(), wait = ms => p.waitForTimeout(ms);
  const proj = () => p.evaluate(async () => { const s = await import('./store.js'); await new Promise(r => setTimeout(r, 500)); return (await s.listProjects())[0]; });
  const ok = (n, c = true) => { console.log(c ? '  ok ' : 'FALLA', n); if (!c) process.exitCode = 1; };
  await p.goto(url); await p.waitForSelector('.home'); await shot('1-inicio-vacio');
  await a('new').click(); await p.fill('#f-n', 'Marea <b>alta</b>'); await p.fill('#f-b', '120'); await shot('2-nuevo'); await p.click('dialog .main'); await p.waitForSelector('.ed'); await shot('3-vacio');
  // grabar pista 1 con un compás de entrada
  await a('rec').click(); await p.waitForSelector('.ed.rec'); await wait(900); await shot('4-cuenta'); ok('se ve la cuenta', await p.locator('.count').count() === 1); await wait(4200); await shot('5-grabando'); await a('rec').click(); await p.waitForSelector('.ed:not(.rec)'); await p.waitForSelector('.clip[data-c]');
  let q = await proj(); ok('pista 1 grabada', q.tracks[0].clips.length === 1 && Math.abs(q.tracks[0].clips[0].dur - 3) < .7); console.log('     dur', q.tracks[0].clips[0].dur);
  const lvl = await p.evaluate(async id => { const s = await import('./store.js'), x = new Int16Array((await s.getAudio(id)).chs[0]); let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); return m; }, q.tracks[0].clips[0].audioId); ok('tiene sonido ' + lvl, lvl > 3000);
  // pista 2 encima
  await a('add').click(); await a('rec').click(); await p.waitForSelector('.ed.rec'); await wait(4500); await a('rec').click(); await p.waitForSelector('.ed:not(.rec)'); q = await proj(); ok('pista 2 encima de la 1', q.tracks.length === 2 && q.tracks[1].clips.length === 1 && q.tracks[1].clips[0].start === 0);
  // regrabar reemplaza y se deshace
  await a('rec').click(); await p.waitForSelector('.ed.rec'); await wait(3200); await a('rec').click(); await p.waitForSelector('.ed:not(.rec)'); q = await proj(); ok('regrabar deja 2 trozos sin solaparse', q.tracks[1].clips.length === 2); await a('undo').click(); q = await proj(); ok('deshacer', q.tracks[1].clips.length === 1);
  // importar
  let [fc] = await Promise.all([p.waitForEvent('filechooser'), a('import').click()]); await fc.setFiles(__dirname + '/tono.mp3'); await p.waitForFunction(() => document.querySelectorAll('.lane').length === 3); await wait(300); q = await proj(); ok('importar', Math.abs(q.tracks[2].clips[0].dur - 4) < .2);
  // mover, recortar, dividir
  const clip = p.locator('.lane').nth(2).locator('.clip'); await clip.click({ position: { x: 40, y: 30 } }); let bx = await clip.boundingBox();
  await p.mouse.move(bx.x + 60, bx.y + 30); await p.mouse.down(); await p.mouse.move(bx.x + 100, bx.y + 30, { steps: 5 }); await p.mouse.move(bx.x + 140, bx.y + 30, { steps: 5 }); await p.mouse.up(); q = await proj(); ok('mover a ' + q.tracks[2].clips[0].start, q.tracks[2].clips[0].start === 2);
  bx = await clip.boundingBox(); await p.mouse.move(bx.x + 8, bx.y + 30); await p.mouse.down(); await p.mouse.move(bx.x + 48, bx.y + 30, { steps: 6 }); await p.mouse.up(); q = await proj(); let c = q.tracks[2].clips[0]; ok('recortar inicio', c.start === 3 && Math.abs(c.offset - 1) < .01);
  await p.locator('.marks').click({ position: { x: 160, y: 20 } }); await clip.evaluate(() => 0); await shot('6-clip'); await a('split').click(); q = await proj(); ok('dividir', q.tracks[2].clips.length === 2); await shot('7-dividido');
  await a('unsel').click(); await wait(200);
  // efectos
  await p.locator('.lane').nth(0).locator('.n').click(); await wait(200); await shot('8-efectos'); await p.click('text=Guitarra → bajo'); await p.waitForFunction(() => !document.querySelector('.clip.wait')); q = await proj(); ok('preajuste bajo', q.tracks[0].fx.pitch === -12);
  await p.locator('#s-fx-reverb').evaluate(i => { i.value = 40; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); }); await wait(200);
  await p.click('text=Mezcla y pista'); await p.locator('#s-pan').evaluate(i => { i.value = -60; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); }); await p.locator('.cols button').nth(5).click(); await shot('9-mezcla'); await a('close').click();
  // reproducir con cambios en vivo
  await a('zero').click(); await a('play').click(); await wait(800); ok('suena', await p.evaluate(async () => { const e = await import('./engine.js'); return e.isPlaying(); })); await p.locator('.mu').nth(1).click(); await p.locator('.so').nth(0).click(); await a('metro').click(); await wait(400); await shot('10-sonando'); const pos = await p.locator('.clock').textContent(); ok('avanza ' + pos, pos !== '0:00.0'); await a('play').click(); await p.locator('.so').nth(0).click();
  // letras, micrófono, tempo
  await a('p:notes').click(); await p.fill('#nx', 'Sube la marea\nY no te vas'); await shot('11-letras'); await a('close').click(); await a('p:mic').click(); await wait(500); if (await a('micOn').count()) await a('micOn').click(); await wait(500); await shot('12-mic'); ok('lista de micrófonos', await p.locator('#micsel option').count() > 1); await a('p:tempo').click(); await shot('13-tempo'); await a('close').click();
  // mezcla: el −12 y el paneo se notan en el resultado real
  const mix = await p.evaluate(async () => { const s = await import('./store.js'), e = await import('./engine.js'), pr = (await s.listProjects())[0], id = pr.tracks[0].id, m = await e.mixdown(pr, id), r = x => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length), g = f => { let a = 0, b = 0; for (let i = 30000; i < 74100; i++) { a += m.chs[0][i] * Math.cos(2 * Math.PI * f * i / m.sr); b += m.chs[0][i] * Math.sin(2 * Math.PI * f * i / m.sr); } return Math.hypot(a, b); }; let pk = 0; const all = await e.mixdown(pr); for (const x of all.chs) for (const v of x) pk = Math.max(pk, Math.abs(v)); return { l: r(m.chs[0]), r: r(m.chs[1]), f110: g(110), f220: g(220), pk }; }); console.log('    ', mix); ok('mezcla: una octava abajo', mix.f110 > mix.f220 * 3); ok('mezcla: a la izquierda', mix.l > mix.r * 1.5); ok('mezcla sin saturar', mix.pk <= 1 && mix.pk > .05);
  const dl = async n => { await a('menu').click(); const [d] = await Promise.all([p.waitForEvent('download'), (async () => { await p.click(`dialog [value=${n}]`); await p.click('dialog .main', { timeout: 4000 }).catch(() => {}); })()]); const f = `${shots}/${d.suggestedFilename()}`; await d.saveAs(f); return f; };
  const m3 = await dl('mp3'); ok('mp3 ' + path.basename(m3), fs.statSync(m3).size > 20000); const wv = await dl('wav'); ok('wav', fs.statSync(wv).size > 500000); const bk = await dl('bak'); ok('copia', fs.statSync(bk).size > 500000);
  await p.reload(); await p.waitForSelector('.ed'); await wait(500); ok('al recargar vuelve al proyecto', await p.locator('.lane').count() === 3); q = await proj(); ok('letra guardada', q.notes[0].text.includes('marea')); await shot('14-final');
  await a('home').click(); await p.waitForSelector('.home'); [fc] = await Promise.all([p.waitForEvent('filechooser'), a('restore').click()]); await fc.setFiles(bk); await p.waitForFunction(() => document.querySelectorAll('.tape').length === 2); await shot('15-inicio'); await p.locator('.tape .open').first().click(); await wait(600); ok('la copia trae audio', await p.locator('.clip').count() === 4);
  ok('sin desborde horizontal', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.setViewportSize({ width: 1180, height: 820 }); await wait(200); await p.locator('.lane .n').first().click(); await wait(300); await shot('16-ipad'); await a('p:notes').click(); await a('rec').click(); await p.waitForSelector('.ed.rec'); await wait(3500); await shot('17-ipad-grabando'); await a('rec').click(); await p.waitForSelector('.ed:not(.rec)');
  await p.setViewportSize({ width: 780, height: 360 }); await wait(300); await shot('18-horizontal'); await p.setViewportSize({ width: 1180, height: 820 }); await a('home').click(); await wait(400); await shot('19-ipad-inicio');
  ok('sin errores de consola ' + errs.join(' | '), !errs.length); await b.close(); srv.close();
})().catch(e => { console.error(e); process.exit(1); });
