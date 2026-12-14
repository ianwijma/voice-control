// Electron clipboard probe (no window, never takes focus).
// Driven by env vars so Electron/Chromium flags do not clash with args:
//   S2_OP=read  S2_WHICH=selection|clipboard  electron electron-clip.js
//   S2_OP=write S2_WHICH=clipboard S2_TEXT=... S2_HOLD=ms electron electron-clip.js
// Prints one JSON line. Add --ozone-platform=x11 or =wayland to compare.
const { app, clipboard } = require('electron');

const { S2_OP: op, S2_WHICH: which = 'selection', S2_TEXT: text = '' } = process.env;
const hold = Number(process.env.S2_HOLD || 300);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Electron 45 changed the API: readText()/writeText() are async and the
// PRIMARY selection is `clipboard.selection` (no 'selection' argument).
// Older Electron: sync readText('selection'). Support both.
const board = (w) => (w === 'selection' && clipboard.selection ? clipboard.selection : clipboard);
const readText = async (w) => (clipboard.selection ? board(w).readText() : clipboard.readText(w));
const writeText = async (t, w) => (clipboard.selection ? board(w).writeText(t) : clipboard.writeText(t, w));

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  try {
    if (op === 'read') {
      await sleep(300);
      console.log(JSON.stringify({ ok: true, api: process.versions.electron, text: await readText(which) }));
    } else if (op === 'write') {
      await writeText(text, which);
      await sleep(hold); // keep ownership while the paste happens
      console.log(JSON.stringify({ ok: true, wrote: await readText(which) }));
    } else {
      console.log(JSON.stringify({ ok: false, error: 'set S2_OP=read|write' }));
    }
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: String(e) }));
  }
  app.quit();
});
