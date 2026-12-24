# Music Session
Grabadora multipista para demos. App web sin servidor: todo queda en el dispositivo (IndexedDB).

- `docs/`: la app, sin compilación. Se sirve tal cual por HTTPS (el micrófono lo exige). `sw.js` la hace funcionar sin conexión.
  - `engine.js` audio, `dsp.js` tono y ruido, `store.js` datos, `app.js` interfaz, `files.js` WAV y ZIP.
  - `vendor/lame.js`: @breezystack/lamejs 1.2.7 (LGPL-3.0), para el MP3.
- Pruebas: `npm test` (procesado de audio), `node test/e2e.cjs` (recorrido completo), `node test/sync.cjs` (sincronía, gestos y sin conexión). Las dos últimas usan Playwright.
