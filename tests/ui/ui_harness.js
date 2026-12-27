// The real electron/main.js and the real windows against a scripted backend. No
// real microphone (Chromium's fake device, see below), no paste, no real hotkeys,
// no tray icon, no clipboard, nothing on screen, all audio muted, own userData. A
// running NoType is not disturbed.
//
// From electron/:
//   npm run test:ui                all runs at the same time (tests/ui/all.js)
//   npm run test:ui -- core        only this one
//
//   core       NoType without extensions, and adding one
//   wizard     a first start: setup, then the empty app
//   library    with everything from the library
//   pictures   no test: the windows for the README's pictures (tools/readme/render.js)
//
// A single run without npm: npx electron ../tests/ui/ui_harness.js --core, with
// ELECTRON_RUN_AS_NODE unset (VS Code's terminal sets it).
//
// Exit code 0 means everything passed. Log and screenshots land in tests/ui/out/
// (git-ignored).
const Module = require('module');
const path = require('path');
const fs = require('fs');
const { EventEmitter } = require('events');
const cp = require('child_process');
const electron = require('electron');

const { app, BrowserWindow: RealBW, Menu: RealMenu, ipcMain, shell: realShell, clipboard: realClipboard, dialog: realDialog } = electron;
const HERE = __dirname;
const MAIN = path.resolve(HERE, '..', '..', 'electron', 'main.js');
const MODES = ['core', 'wizard', 'library', 'pictures'];
const RUN = MODES.find((m) => process.argv.includes(`--${m}`)) || MODES[0];
const [WIZARD, LIBRARY, PICTURES] = ['wizard', 'library', 'pictures'].map((m) => m === RUN);
const OUT = path.join(HERE, 'out', RUN);
const LOG = path.join(OUT, 'run.log');
// The wizard opens the microphone on its second step. Only ever the fake device;
// runWizard() checks that before it goes there.
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
if (PICTURES) app.commandLine.appendSwitch('force-device-scale-factor', '2');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(LOG, '');
const say = (s) => { fs.appendFileSync(LOG, s + '\n'); console.log(s); };
let troubles = 0;   // console errors and uncaught exceptions fail the run
const trouble = (s) => { troubles++; say(s); };

// Somebody who writes software and talks to their editor.
const PICTURE_CONFIG = {
  app_language: 'en', language: 'en', languages: [{ code: 'en', share: null }, { code: 'de', share: null }],
  mode: 'hold_to_speak', model_size: 'large-v3-turbo', cleanup_mode: 'ai', command_enabled: true, ai_context: true, spoken_punctuation: true,
  overlay_enabled: true, overlay_theme: 'dark', overlay_style: 'pill', learn_corrections: true, keep_dictations: true, mic_keep_ready: true, live_preview_enabled: true,
  initial_prompt: 'Kubernetes, Grafana, pgvector, Terraform',
  dictionary: [{ from: 'get hub', to: 'GitHub' }, { from: 'cube control', to: 'kubectl' }, { from: 'super base', to: 'Supabase' }, { from: 'post grass', to: 'Postgres' }],
  extensions_library: ['snippets', 'launch', 'notes', 'audio-files'], notes_folder: 'D:\\Notes',
  snippets_list: [
    { say: 'my signature', text: 'Best regards\nAlex Sample\nalex@example.com' },
    { say: 'review template', text: 'Thanks for the pull request. Two things before I merge it:' },
    { say: 'booking link', text: 'https://booking.example.com/alex' },
  ],
  launch_list: [
    { say: 'calendar', open: 'https://calendar.example.com' },
    { say: 'dashboard', open: 'https://grafana.example.com' },
    { say: 'project folder', open: 'D:\\Projects\\Website' },
  ],
};
const UD = path.join(HERE, 'out', `userdata-${RUN}`);
fs.rmSync(UD, { recursive: true, force: true });
fs.mkdirSync(UD, { recursive: true });
fs.writeFileSync(path.join(UD, 'settings.json'), JSON.stringify(WIZARD ? {
  // A new installation: the defaults of config.py that the first start reads.
  hotkey: 'ctrl+shift+space', mode: 'hold_to_speak', first_run_complete: false, model_size: 'small',
  app_language: 'de', language: 'de', overlay_style: 'pill', overlay_theme: 'light',
  keep_dictations: true,
} : {
  hotkey: 'ctrl+shift+space', mode: 'press_to_speak', first_run_complete: true,
  app_language: 'de', overlay_style: 'amoled', overlay_theme: 'light',
  ...(PICTURES && PICTURE_CONFIG),
  // What 3.6 stored for its light design; it has another name now.
  ...(RUN === 'core' && { overlay_theme: 'petrol', overlay_radio_case: 'petrol', overlay_style: 'line', overlay_accent: 'violet', overlay_size: 'large' }),
  ...(LIBRARY && {
    extensions_library: ['snippets', 'launch', 'notes', 'audio-files'],
    snippets_list: [
      { say: 'meine Signatur', text: 'Viele Grüße\nAlex Muster\nTelefon 030 123456' },
      { say: 'Absage Termin', text: 'leider muss ich unseren Termin am {datum} absagen. Passt es dir nächste Woche?' },
    ],
    launch_list: [
      { say: 'Kalender', open: 'https://calendar.example.com' },
      { say: 'Rechnungen', open: 'D:\\Ablage\\Buchhaltung\\Rechnungen' },
    ],
  }),
}));
app.setPath('userData', UD);
// main.js takes the extensions of the source folder, unless told another one.
const { zip, pack } = require('../../tools/pack_extension');
if (!['main', 'wizard'].includes(RUN)) process.env.NOTYPE_EXTENSIONS = path.join(OUT, 'none');
else delete process.env.NOTYPE_EXTENSIONS;

// ── Made-up dictations and numbers ──
const HOUR_MS = 3600000;
const SEED_NOW = Date.now();
const dayKey = (i) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - i).toDateString(); };
const WORDS = [268, 520, 980, 1410, 340, 0, 615, 430, 760, 180, 0, 0, 640, 1120, 905, 230, 0, 410, 540, 720, 350, 0, 0, 880, 1204, 640, 96, 0, 380, 412];
const STATS = {};
WORDS.forEach((w, i) => { if (w) STATS[dayKey(i)] = { count: Math.ceil(w / 45), words: w, langs: PICTURES ? { en: Math.round(w * 0.81), de: Math.round(w * 0.19) } : { de: Math.round(w * 0.72), en: Math.round(w * 0.28) } }; });
STATS[dayKey(35)] = { count: 200, words: 9999, langs: { fr: 9999 } };   // older than the view
const sum = (n) => WORDS.slice(0, n).reduce((a, b) => a + b, 0);
const TEXTS = PICTURES ? [
  'The build fails since the last merge. Can you check whether the new cache key is the reason?',
  'Hi Sam, thanks for the draft. I like the second version better, the first one feels crowded on a phone.',
  'Add a test for the empty state and one for a list with more than a hundred entries.',
  'Let’s move the review to Thursday, then everybody has seen the numbers.',
  'Refactor this function so that it returns early, and keep the public signature as it is.',
  'Note for the release: mention that settings and dictionary stay when you update.',
  'Please restart the Kubernetes cluster before the stand-up.',
  'Kannst du mir bitte kurz den Pull Request freigeben? Danke dir!',
  'Explain this error to me like I have never used Terraform before.',
  'The invoice for November is still missing in the shared folder.',
  'Shorter subject line, and the date belongs at the top.',
  'Reply to Jordan: yes, Friday at ten works for me.',
] : [
  'Bitte die Rechnungen für Oktober bis Freitag an die Buchhaltung schicken und die offenen Posten kurz prüfen.',
  'Kurze Notiz: Der zweite Anbieter ist zwei Wochen schneller, deshalb nehmen wir ihn trotz des höheren Preises.',
  'Hi Anna, danke dir für das Angebot. Ich melde mich morgen Vormittag mit einer Entscheidung zum Lagerumbau.',
  'The quarterly numbers look fine, please send the summary to the whole team before the call on Thursday.',
  'Termin mit dem Steuerberater auf nächste Woche verschieben.',
  'Für das neue Hauptfenster brauchen wir noch einen Test, der wirklich alle Ansichten einmal durchgeht und dabei auch schmale Fenster mitnimmt, damit nichts unbemerkt über den Rand läuft.',
  'Einkauf: Druckerpapier, Toner, zwei Mäuse.',
  'Please move the meeting to three o clock.',
  'Die Rechnung vom Dezember fehlt noch im gemeinsamen Ordner.',
  'Am Donnerstag bin ich nicht erreichbar.',
  'Bitte das Protokoll an alle verteilen.',
  'Neue Idee für den Newsletter: weniger Text, dafür ein einziger klarer Link.',
];
// For the pictures at times somebody is awake.
const CLOCK = [[1, 17, 42], [1, 16, 5], [1, 11, 18], [2, 14, 27], [2, 9, 50], [3, 16, 33], [4, 13, 8], [4, 10, 21], [5, 15, 46]];
const at = (days, h, m) => { const d = new Date(SEED_NOW); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days, h, m).getTime(); };
const HISTORY = TEXTS.map((text, i) => ({
  text, time: !PICTURES ? SEED_NOW - (i * i * 1.3 + i * 0.4 + 0.1) * HOUR_MS : i < 3 ? SEED_NOW - [6, 41, 128][i] * 60000 : at(...CLOCK[i - 3]),
}));
HISTORY.push({ text: 'ALTER TEXT, der nach 30 Tagen weg sein muss.', time: SEED_NOW - 31 * 24 * HOUR_MS });
fs.writeFileSync(path.join(UD, 'history.json'), JSON.stringify(WIZARD ? { history: [], stats: {} } : { history: HISTORY, stats: STATS }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));


// ── Scripted backend ──
// The model catalogue is a page script, it hangs its list on `window`.
const CATALOG = (() => {
  const page = {};
  require('vm').runInNewContext(fs.readFileSync(path.join(HERE, '..', '..', 'electron', 'model-catalog.js'), 'utf8'), { window: page });
  return page.NoTypeModels.CATALOG;
})();
const commands = [];
let backend = null;
const CONFIG = JSON.parse(fs.readFileSync(path.join(UD, 'settings.json'), 'utf-8'));
if (LIBRARY || PICTURES) {
  for (const id of CONFIG.extensions_library) {
    const { config } = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'library', id, 'extension.json'), 'utf8'));
    for (const [key, value] of Object.entries(config || {})) if (!(key in CONFIG)) CONFIG[key] = value;
  }
}
const emit = (type, data) => backend.stdout.emit('data', JSON.stringify({ type, data }) + '\n');

const NOTES_DIR = path.join(UD, 'Notizen');
// What the audio files' backend part would say.
const audioFiles = [];
const FILE_TEXT = PICTURES ? [
  [0, 5.8, 'So, a quick summary of the workshop while it is still fresh.'],
  [6.0, 13.9, 'The new search went down well, everybody found their documents without asking where they are.'],
  [16.9, 24.6, 'What nobody understood is the second button in the export dialog. We should rename it or drop it.'],
  [24.8, 31.0, 'I will send the photos of the whiteboard this afternoon.'],
] : [
  [0, 6.2, 'Hallo, hier noch schnell die Punkte von heute Vormittag, damit nichts verloren geht.'],
  [6.4, 14.8, 'Der Umbau im Lager beginnt am zweiten Montag im Januar, bis dahin müssen die Regale leer sein.'],
  [17.9, 26.1, 'Für die Zwischenzeit haben wir den Raum nebenan angemietet, den Schlüssel bekommst du am Empfang.'],
  [26.3, 31.5, 'Meld dich, wenn noch etwas fehlt.'],
];
const audioFile = (o) => ({
  id: 'a'.repeat(12), name: 'Aufnahme.m4a', path: path.join(OUT, 'Aufnahme.m4a'), added: Date.now() / 1000, state: 'done',
  seconds: 754, language: 'de', error: '', done: o.seconds || 754, start: FILE_TEXT[0][2], ...o,
});
const filesNow = () => emit('files_items', { items: audioFiles });
function answer(m) {
  const d = m.data || {};
  switch (m.command) {
    case 'ping': emit('pong'); break;
    case 'get_config': emit('config', CONFIG); break;
    case 'save_config': Object.assign(CONFIG, d); setImmediate(() => emit('config_saved', { ...CONFIG })); break;
    case 'notes_where': emit('notes_where', { folder: NOTES_DIR, path: path.join(NOTES_DIR, '2026-12-22.md') }); break;
    case 'files_list': filesNow(); break;
    case 'files_add':
      for (const p of d.paths) audioFiles.unshift(audioFile({ id: String(audioFiles.length + 1).padStart(12, '0'), name: path.basename(p), path: p, state: 'waiting', seconds: null, done: 0, start: '', language: null }));
      filesNow();
      break;
    case 'files_get': emit('files_text', { id: d.id, segments: FILE_TEXT }); break;
    case 'files_remove': audioFiles.splice(audioFiles.findIndex((f) => f.id === d.id), 1); filesNow(); break;
    case 'files_retry': Object.assign(audioFiles.find((f) => f.id === d.id), { state: 'waiting', error: '' }); filesNow(); break;
    case 'list_devices': if (!holdDevices) emit('devices', { devices: [{ index: 0, name: 'Fake Default Audio Input' }, { index: 1, name: 'Erfundenes Headset' }] }); break;
    case 'ollama_status': if (PICTURES) emit('ollama_status', { installed: true, portable: true, running: true, version: '0.12.6', model_pulled: true }); break;
    case 'list_models':
      if (PICTURES) {
        const here = { small: 464, 'large-v3-turbo': 1550 };
        emit('models', { device: 'cuda', gpu: { name: 'NVIDIA GeForce RTX 4070', vram_mb: 12282 }, models: CATALOG.map(({ id }) => ({ id, downloaded: id in here, size_mb: here[id] || null })) });
        break;
      }
      emit('models', { device: 'cpu', gpu: null, models: [{ id: 'small', downloaded: false, size_mb: null }, { id: 'tiny', downloaded: true, size_mb: 75 }] }); break;
  }
}
let spawns = 0;   // backends main.js started
let spawnArgs = [];
cp.spawn = (_exe, args) => {
  spawns++;
  spawnArgs = args || [];
  const p = new EventEmitter();
  p.stdout = Object.assign(new EventEmitter(), { setEncoding() {} });
  p.stderr = new EventEmitter();
  p.stdin = {
    on() {},
    writable: true,
    write(s) {
      for (const line of String(s).split('\n')) {
        if (!line.trim()) continue;
        const m = JSON.parse(line);
        commands.push(m);
        answer(m);
      }
    },
  };
  p.kill = () => setImmediate(() => p.emit('close', 1));
  backend = p;
  return p;
};

// ── Electron, watched ──
const windows = [];
class Win extends RealBW {
  constructor(opts) {
    // Offscreen: a hidden window paints nothing by itself, so captures of it lag
    // behind the page. These paint for real, and never reach the screen.
    super({ ...opts, show: false, webPreferences: { ...(opts.webPreferences || {}), offscreen: true, backgroundThrottling: false } });
    this._file = '';
    this._shown = false;
    this._frame = null;
    windows.push(this);
    this.webContents.setFrameRate(30);
    this.webContents.on('paint', (_e, _dirty, image) => { this._frame = image; });
    this.webContents.setAudioMuted(true);
    this.webContents.on('console-message', (_e, level, message, line, src) => {
      if (level >= 2 && !/Electron Security Warning/.test(message)) trouble(`  CONSOLE ${path.basename(src || '')}:${line} ${message}`);
    });
  }
  loadFile(f, ...r) { this._file = path.basename(f); return super.loadFile(f, ...r); }
  show() { this._shown = true; }
  showInactive() { this._shown = true; }
  hide() { this._shown = false; }
  isVisible() { return this._shown; }
  focus() {}
  moveTop() {}
}
let lastMenu = null;
let tooltip = '';
let trayImage = 0;
const trayHandlers = {};
class FakeTray {
  setToolTip(t) { tooltip = t; }
  setImage() { trayImage++; }
  setContextMenu(m) { lastMenu = m; }
  on(ev, fn) { trayHandlers[ev] = fn; }
  popUpContextMenu() {}
  destroy() {}
  isDestroyed() { return false; }
}
// What a press of a hotkey would call (section 22 presses them).
const shortcuts = {};
const taken = new Set();   // hotkeys another program has
const fakeShortcut = {
  register(accel, fn) { if (taken.has(accel)) return false; shortcuts[accel] = fn; return true; },
  unregister(accel) { delete shortcuts[accel]; },
  unregisterAll() { for (const k of Object.keys(shortcuts)) delete shortcuts[k]; },
  isRegistered() { return false; },
};
const fakeMenu = new Proxy(RealMenu, { get: (t, k) => (k === 'buildFromTemplate' ? (tpl) => tpl : Reflect.get(t, k)) });
const opened = [];
const fakeShell = new Proxy(realShell, {
  get(t, k) {
    if (k === 'openPath' || k === 'openExternal') return async (p) => { opened.push(p); return ''; };
    return Reflect.get(t, k);
  },
});
let clip = '';
const fakeClipboard = new Proxy(realClipboard, { get: (t, k) => (k === 'writeText' ? (s) => { clip = s; } : k === 'readText' ? () => clip : Reflect.get(t, k)) });
let saved = null;
let saveAs = 'export.md';
let pickFile = null;   // what the open dialog answers, null: cancelled
let picks = 0;
const fakeDialog = new Proxy(realDialog, {
  get: (t, k) => (k === 'showSaveDialog'
    ? async () => { const f = path.join(OUT, saveAs); saved = f; return { canceled: false, filePath: f }; }
    : k === 'showOpenDialog'
      ? async () => { picks++; return pickFile ? { canceled: false, filePaths: [].concat(pickFile) } : { canceled: true, filePaths: [] }; }
      : Reflect.get(t, k)),
});
const overrides = { BrowserWindow: Win, Tray: FakeTray, globalShortcut: fakeShortcut, Menu: fakeMenu, shell: fakeShell, clipboard: fakeClipboard, dialog: fakeDialog };
const shim = new Proxy(electron, { get: (t, k) => (k in overrides ? overrides[k] : Reflect.get(t, k)) });
const realLoad = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? shim : realLoad.call(this, request, ...rest); };
process.on('uncaughtException', (e) => { trouble(`UNCAUGHT ${e.stack}`); });
process.on('unhandledRejection', (e) => { trouble(`UNHANDLED ${e && e.stack}`); });

app.getVersion = () => require('../../electron/package.json').version;   // from source it would be Electron's
require(MAIN);

// ── Tools ──
const results = [];
function check(name, ok, detail = '') {
  results.push([name, !!ok]);
  say(`  ${ok ? 'PASS' : 'FAIL'}  ${name} ${detail}`);
}
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(25);
  }
  return null;
}
const live = (file) => windows.find((w) => w._file === file && !w.isDestroyed());
let inPage = (_win, code) => code;
const js = (win, code) => win.webContents.executeJavaScript(inPage(win, code));
// What a page would send. main.js only listens to the window a channel
// belongs to (lib/ipc-guard.js), so one of those has to be open.
const { CHANNEL_PAGES } = require('../../electron/lib/ipc-guard');
let holdDevices = false;   // the list of microphones takes its time
function fromPage(channel, ...args) {
  const win = CHANNEL_PAGES[channel].map(live).find(Boolean);
  if (!win) throw new Error(`no window that may send ${channel}`);
  ipcMain.emit(channel, { sender: win.webContents, senderFrame: win.webContents.mainFrame }, ...args);
}
const trayItem = (re) => (lastMenu || []).find((i) => re.test(i.label || ''));
const cmds = (name) => commands.filter((c) => c.command === name);
const GAS = '#2fdcb6';
const Look = require('../../electron/lib/overlay-look');
const themed = ['main-window.html', 'settings.html', 'onboarding.html'];
function world(theme, lang) {
  for (const f of themed) {
    const w = live(f);
    if (!w) continue;
    w.webContents.send('set-theme', theme, GAS);
    w.webContents.send('app-lang', lang);
  }
}
async function shot(win, name, backdrop) {
  if (backdrop) await js(win, `document.documentElement.style.background = '${backdrop}'; 0`);
  await sleep(600);
  win.webContents.invalidate();
  await sleep(120);
  const img = win._frame;
  if (!img || img.isEmpty()) { say(`  EMPTY CAPTURE ${name}`); return; }
  fs.writeFileSync(path.join(OUT, name + '.png'), img.toPNG());
}
async function loaded(file) {
  const w = await until(() => live(file));
  if (!w) throw new Error('no window ' + file);
  await until(() => !w.webContents.isLoading());
  await until(() => w._frame);
  await sleep(250);
  return w;
}
const WORLDS = [['light', 'de', 'frosted-de'], ['dark', 'de', 'dark-de'], ['dark', 'en', 'dark-en'], ['light', 'en', 'frosted-en']];


function finish() {
  check('no console errors, nothing uncaught', troubles === 0, `${troubles}`);
  const failed = results.filter(([, ok]) => !ok).map(([name]) => name);
  say(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) say(`FAILED: ${JSON.stringify(failed)}`);
  app.exit(failed.length ? 1 : 0);
}

// A first start, the way a new user meets it: the setup opens by itself, its five
// steps and the page they end on, then the app with nothing in it yet.
async function runWizard() {
  await until(() => backend);
  emit('backend_ready');
  say('W the setup opens by itself');
  const wiz = await loaded('onboarding.html');
  check('W shows without being asked', wiz.isVisible());
  check('W the main window waits', !live('main-window.html'));
  const mics = await js(wiz, `navigator.mediaDevices.enumerateDevices().then((l) => l.filter((d) => d.kind === 'audioinput').map((d) => d.label))`);
  const onlyFake = mics.length > 0 && mics.every((label) => /fake/i.test(label));
  check('W only the fake microphone is in reach', onlyFake, JSON.stringify(mics));
  if (!onlyFake) { say('STOP: not going near a real microphone'); finish(); return; }

  const stepIs = () => js(wiz, `document.querySelector('.step.active').dataset.step`);
  const next = async () => { await js(wiz, `document.getElementById('nextBtn').click(); 0`); await sleep(350); };
  const both = async (name) => {
    await shot(wiz, `wizard-${name}-frosted-de`);
    world('dark', 'de');
    await sleep(350);
    await shot(wiz, `wizard-${name}-dark-de`);
    world('light', 'de');
    await sleep(150);
  };
  check('W starts on the language', (await stepIs()) === '0');
  const rail = await js(wiz, `[...document.querySelectorAll('#stepsNav button')].map((b) => b.textContent.replace(/\\s+/g, ' ').trim()).join('|')`);
  check('W five steps with their names', ['1Willkommen', '2Mikrofon', '3Hotkey', '4Modell', '5Overlay'].every((name, i) => rail.split('|')[i].startsWith(name)) && rail.split('|').length === 5, rail);
  check('W Polly is there from the first step', await js(wiz, `(() => { const b = document.getElementById('sceneBird'); if (!b.getClientRects().length) return false; const d = b.getContext('2d').getImageData(0, 0, b.width, b.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; return false; })()`));
  await both('0-language');

  await next();
  check('W 1 is the microphone', (await stepIs()) === '1');
  check('W 1 lists the devices', (await js(wiz, `document.getElementById('micSelect').options.length`)) >= 2);
  await sleep(500);
  check('W 1 the meter runs', !(await js(wiz, `document.getElementById('micMeterWrap').classList.contains('err')`)));
  await both('1-mic');

  await next();
  check('W 2 is the hotkey', (await stepIs()) === '2');
  await both('2-hotkey');

  await next();
  check('W 3 is the model', (await stepIs()) === '3');
  check('W 3 shows the model cards', (await js(wiz, `document.querySelectorAll('.mcard').length`)) >= 5);
  check('W 3 one is chosen', (await js(wiz, `document.querySelectorAll('.mcard.selected').length`)) === 1);
  await both('3-model');

  await next();
  check('W 4 is the overlay', (await stepIs()) === '4');
  const cards4 = await js(wiz, `[...document.querySelectorAll('#lookCards .look-card')].map((c) => c.dataset.style).join()`);
  check('W 4 offers a few, Polly and the favorites first', cards4.split(',').slice(0, 3).sort().join() === 'chip,pill,polly' && cards4.split(',').length >= 6, cards4);
  await both('4-overlay');
  await js(wiz, `document.querySelector('#lookCards [data-style="chip"]').click(); 0`);
  await js(wiz, `document.querySelector('#lookDesign [data-value="dark"]').click(); 0`);
  await until(() => CONFIG.overlay_theme === 'dark', 1500);
  await until(() => js(wiz, `document.documentElement.dataset.theme === 'dark'`), 1500);
  check('W 4 the design is seen at once', CONFIG.overlay_theme === 'dark' && (await js(wiz, `document.documentElement.dataset.theme`)) === 'dark', CONFIG.overlay_theme);
  await js(wiz, `document.querySelector('#lookDesign [data-value="light"]').click(); 0`);
  await until(() => js(wiz, `document.documentElement.dataset.theme !== 'dark'`), 1500);

  await next();
  check('W then a test', (await stepIs()) === '5');
  // A model that does not load: the test step says so instead of loading on.
  emit('model_failed', { message: 'Model download failed (Systran/faster-whisper-small): Name or service not known', model: 'small', device: 'cpu', compute_type: 'int8', gpu: null, code: 'download' });
  await sleep(150);
  check('W test: a failed model is not endless loading', (await js(wiz, `document.getElementById('statusPill').className`)) === 'status-pill failed' && /Modell nicht geladen/.test(await js(wiz, `document.getElementById('statusText').textContent`)));
  check('W test: ...with the reason and "Try again"', /Download/.test(await js(wiz, `document.getElementById('statusDetail').textContent`)) && (await js(wiz, `!document.getElementById('retryBtn').hidden`)));
  await both('5-test-failed');
  const retriesW = cmds('retry_model').length;
  await js(wiz, `document.getElementById('retryBtn').click(); 0`);
  check('W test: "Try again" asks the backend', !!(await until(() => cmds('retry_model').length > retriesW, 1500)));
  emit('model_loading', { model: 'small' });
  await sleep(150);
  check('W test: ...and it loads again', (await js(wiz, `document.getElementById('statusPill').className`)) === 'status-pill loading');
  emit('model_ready', { model: 'small', device: 'CPU (int8)' });
  await sleep(150);
  emit('recording_started');
  await sleep(100);
  emit('transcription_done', { text: 'Das ist ein erfundener Test.', empty: false });
  await until(() => js(wiz, `document.getElementById('successBox').classList.contains('show')`), 2000);
  check('W test: a dictation counts as success', await js(wiz, `document.getElementById('successBox').classList.contains('show')`));
  await both('5-test');

  check('W ...and the style of step 4 is stored', CONFIG.overlay_style === 'chip', CONFIG.overlay_style);
  check('W the end says how to open the main window', /Doppelklick/.test(await js(wiz, `document.querySelector('.step.active').textContent`)));
  check('W ...and sends the dictionary to the main window', /öffnet das Hauptfenster\. Namen und Fachwörter hinterlegst du dort im Wörterbuch/.test(await js(wiz, `document.querySelector('.step.active').textContent`)));
  check('W ...and offers the start with Windows', await js(wiz, `document.getElementById('autostartToggle').closest('.step.active') !== null`));
  check('W nothing marked it done yet', CONFIG.first_run_complete === false);
  await js(wiz, `document.getElementById('nextBtn').click(); 0`);
  check('W the last step closes it', !!(await until(() => !live('onboarding.html'))));
  check('W ...and marks the first run done', CONFIG.first_run_complete === true);

  say('W the app with nothing in it');
  trayHandlers['double-click']();
  const main = await loaded('main-window.html');
  await sleep(300);
  check('W opens on Start', (await js(main, 'view')) === 'start');
  check('W the test dictation counts as the first', (await js(main, `document.querySelectorAll('#sDictations .dct').length`)) === 1);
  await shot(main, 'first-dictation-frosted-de');
  await js(main, `api.dictation('clear'); 0`);
  check('W after skipping the test, every panel says so', !!(await until(() => js(main, `(() => { const seen = (sel) => [...document.querySelectorAll(sel)].filter((n) => n.getClientRects().length).length; return seen('.panel-empty') === seen('.start-grid .panel') && seen('.panel-empty') > 0; })()`), 2000)));
  check('W no sideways scrolling', await js(main, `document.documentElement.scrollWidth <= innerWidth`));
  await shot(main, 'empty-start-frosted-de');
  world('dark', 'de');
  await sleep(350);
  await shot(main, 'empty-start-dark-de');
  world('dark', 'en');
  await sleep(350);
  await shot(main, 'empty-start-dark-en');
  finish();
}

// The newest toast and its title, once the page has it. `before`: how many
// there were.
const toastCount = () => windows.filter((w) => w._file === 'toast.html').length;
async function toastAfter(before) {
  const w = await until(() => toastCount() > before
    && [...windows].reverse().find((x) => x._file === 'toast.html' && !x.isDestroyed()), 2000);
  if (!w) return null;
  const title = await until(async () => {
    if (w.isDestroyed() || w.webContents.isLoading()) return null;
    const t = await js(w, `document.getElementById('title').textContent`);
    return t && t !== 'Text eingefügt' ? t : null;
  }, 2000);
  return title ? { win: w, title, sub: w.isDestroyed() ? '' : await js(w, `document.body.textContent`) } : null;
}
// The settings on the Extensions pane, and what the checks there need.
async function extensionsPane() {
  fromPage('open-settings', 'extensions');
  const st = await loaded('settings.html');
  await until(() => js(st, `getComputedStyle(document.getElementById('pane-extensions')).display !== 'none'`));
  await sleep(150);
  const E = (code) => js(st, code);
  const before = commands.length;
  return {
    st, E,
    text: (id) => E(`document.getElementById('${id}').textContent`),
    seen: (id) => E(`(() => { const n = document.getElementById('${id}'); return !!n && n.getClientRects().length > 0; })()`),
    row: (id) => E(`(() => { const n = document.querySelector('[data-extension="${id}"]'); return n ? n.textContent : ''; })()`),
    click: async (id) => { await E(`(() => { const n = document.getElementById('${id}'); n.focus(); n.click(); })(); 0`); await sleep(200); },
    focus: () => E(`document.activeElement.id`),
    // Nothing of the form waits to be stored, and nothing of it was.
    clean: async () => (await E(`!saveTimer && same(readForm(), stored)`))
      && !commands.slice(before).some((c) => c.command === 'save_config' && Object.keys(c.data).some((k) => !k.startsWith('extensions_'))),
    lang: (l) => E(`(() => { const s = document.getElementById('appLangSelect'); s.value = '${l}'; s.onchange(); })(); 0`),
  };
}
// Both looks, both languages. The settings have their own language, this way
// nothing is stored.
async function paneShots(pane, name) {
  for (const [th, la, look] of WORLDS) {
    pane.st.webContents.send('set-theme', th, GAS);
    await pane.lang(la);
    await sleep(200);
    await shot(pane.st, `${name}-${look}`);
  }
  pane.st.webContents.send('set-theme', 'light', GAS);
  await pane.lang('de');
  await sleep(150);
}

// NoType without any extension: it dictates, and that is all.
async function runCore() {
  await until(() => backend);
  const stored = () => JSON.parse(fs.readFileSync(path.join(UD, 'settings.json'), 'utf-8'));
  const moved = stored();
  check('C Petrol of an older version is Frosted Light now', moved.overlay_theme === 'light' && moved.overlay_radio_case === 'auto', JSON.stringify(moved));
  check('C ...and the rest of the look is kept', [moved.overlay_style, moved.overlay_accent, moved.overlay_size].join() === 'line,violet,large');
  check('C the backend is told of no extension', !spawnArgs.includes('--extension'), JSON.stringify(spawnArgs));
  emit('backend_ready');
  emit('model_ready', { model: 'large-v3-turbo', device: 'CUDA (float16)' });
  await sleep(300);

  say('C the main window');
  const labels = () => (lastMenu || []).map((i) => i.label || '').join('|');
  check('C the tray names the keys as the keyboard does', /Hotkey: Strg\+Umschalt\+Leertaste/.test(labels()), labels());
  trayHandlers['double-click']();
  const main = await loaded('main-window.html');
  const M = (code) => js(main, code);
  await sleep(300);
  const nav = await M(`[...document.querySelectorAll('.nav-item[data-view]')].map((n) => n.dataset.view).join()`);
  check('C three sections', nav === 'start,dictations,dictionary', nav);
  const wide = await M(`(() => {
    const grid = document.querySelector('.start-grid').getBoundingClientRect();
    const panels = [...document.querySelectorAll('.start-grid .panel')].filter((n) => n.getClientRects().length);
    return { n: panels.length, part: panels[0].getBoundingClientRect().width / grid.width };
  })()`);
  check('C the dictations have the whole width', wide.n === 1 && wide.part > 0.98, JSON.stringify(wide));
  const cut = () => M(`(() => {
    const start = document.getElementById('viewStart');
    const box = document.querySelector('.start-grid .panel').getBoundingClientRect();
    const rows = [...document.querySelectorAll('.start-grid .dct')].filter((n) => !n.hidden && n.getClientRects().length);
    return { rows: rows.length, whole: rows.every((r) => r.getBoundingClientRect().bottom <= box.bottom + 0.5), scrolls: start.scrollHeight > start.clientHeight + 1, sideways: document.documentElement.scrollWidth > innerWidth };
  })()`);
  let fit = await cut();
  check('C no row is cut off, nothing scrolls', fit.rows >= 5 && fit.whole && !fit.scrolls && !fit.sideways, JSON.stringify(fit));
  for (const [th, la, name] of WORLDS) { world(th, la); await shot(main, 'core-start-' + name); }
  world('light', 'de');
  main.setSize(1010, 620);
  await sleep(300);
  fit = await cut();
  check('C ...in the smallest window too', fit.rows >= 5 && fit.whole && !fit.sideways, JSON.stringify(fit));
  await shot(main, 'core-start-small-frosted-de');
  main.setSize(1280, 820);
  await sleep(200);
  for (const [v, id] of [['dictations', 'viewDictations'], ['dictionary', 'viewDictionary'], ['start', 'viewStart']]) {
    await M(`document.querySelector('.nav-item[data-view="${v}"]').click(); 0`);
    check(`C ${v} opens`, await M(`document.getElementById('${id}').getClientRects().length > 0`));
  }

  say('C a dictation');
  const dictKey = Object.keys(shortcuts).find((k) => /Shift\+Space$/i.test(k) && !/Alt/i.test(k));
  const press = () => shortcuts[dictKey]();
  press();
  const ov = await loaded('overlay.html');
  const O = (code) => js(ov, code);
  await sleep(250);
  check('C the microphone takes a moment: the overlay says so', (await O('S.text')) === 'Einen Moment…' && (await O('S.recAt')) === 0, await O('S.text'));
  emit('recording_started');
  await until(() => O('S.recAt > 0'), 1000);
  check('C ...and "listening" once words count', (await O('S.text')) === 'Ich höre zu…', await O('S.text'));
  // Forgotten: the backend ends it, the text stays, and a toast says both.
  let n = toastCount();
  const stops = cmds('stop_recording').length;
  emit('auto_stop', { reason: 'quiet' });
  await until(() => cmds('stop_recording').length > stops, 1000);
  check('C nobody speaks: it stops by itself', (cmds('stop_recording').pop() || { data: {} }).data.auto === 'quiet');
  emit('transcription_done', { text: 'Vergessene Aufnahme mit etwas Text.', language: 'de', clipboard: true, auto: 'quiet' });
  let toast = await toastAfter(n);
  check('C ...and says so', toast && /Aufnahme beendet/.test(toast.title), toast && toast.title);
  check('C ...with the text in the list', await M(`/Vergessene Aufnahme/.test(document.querySelector('#sDictations .dct-text').textContent)`));

  say('C standby');
  await until(() => shortcuts[dictKey], 1500);
  press();
  emit('recording_started');
  await sleep(100);
  electron.powerMonitor.emit('suspend');
  check('C going to sleep ends a dictation', cmds('stop_recording').pop().data.auto === 'suspend');
  check('C ...and tells the backend', cmds('system').pop().data.event === 'suspend');
  emit('transcription_done', { text: '', empty: true, auto: 'suspend' });
  await sleep(200);
  delete shortcuts[dictKey];   // what Windows can do to a hotkey meanwhile
  electron.powerMonitor.emit('resume');
  check('C waking up registers the hotkeys again', !!shortcuts[dictKey]);
  const wakes = cmds('system').length;
  electron.powerMonitor.emit('unlock-screen');
  check('C waking and unlocking count once', cmds('system').length === wakes && cmds('system').pop().data.event === 'resume');

  say('C the stop button in the overlay');
  const mode0 = CONFIG.mode;
  fromPage('save-config', { mode: 'hold_to_speak' });
  emit('config_saved', { ...CONFIG });
  await sleep(100);
  press();
  emit('recording_started');
  await sleep(100);
  const taken2 = cmds('stop_recording').length;
  fromPage('overlay-stop');
  check('C it ends the take', cmds('stop_recording').length === taken2 + 1);
  check('C ...and asks when the held keys are let go', (cmds('watch_hotkey_up').pop() || { data: {} }).data.hotkey === 'ctrl+shift+space');
  emit('transcription_done', { text: 'Mit dem Knopf beendet.', language: 'de', clipboard: true });
  await until(() => shortcuts[dictKey], 1500);
  const starts2 = cmds('start_recording').length;
  press();
  check('C still held: their repeats start nothing', cmds('start_recording').length === starts2);
  emit('hotkey_up');
  press();
  check('C let go: the next press counts right away', cmds('start_recording').length === starts2 + 1);
  emit('recording_started');
  emit('hotkey_released');
  emit('transcription_done', { text: '', empty: true });
  await until(() => shortcuts[dictKey], 1500);
  fromPage('save-config', { mode: mode0 });
  emit('config_saved', { ...CONFIG });
  await sleep(100);

  say('C a hotkey that is taken');
  n = toastCount();
  taken.add('CmdOrCtrl+Q');
  fromPage('save-config', { hotkey: 'ctrl+q' });
  emit('config_saved', { ...CONFIG });
  toast = await toastAfter(n);
  check('C says which one', toast && /^Strg\+Q ist schon belegt/.test(toast.title), toast && toast.title);
  check('C ...and what works meanwhile', toast && /Strg\+Umschalt\+Leertaste/.test(toast.sub));
  check('C ...which does work', !!shortcuts[dictKey]);
  check('C ...and stands in the tray and the window', /Hotkey: Strg\+Umschalt\+Leertaste/.test(labels()) && (await M(`S.hotkey`)) === 'ctrl+shift+space', labels());
  if (toast && !toast.win.isDestroyed()) await shot(toast.win, 'core-hotkey-taken', '#1b1b1b');
  n = toastCount();
  taken.clear();
  fromPage('save-config', { hotkey: 'ctrl+shift+space' });
  emit('config_saved', { ...CONFIG });
  await sleep(300);
  check('C a free one says nothing', toastCount() === n);

  say('C the look of the overlay');
  fromPage('open-settings', 'overlay');
  const look = await loaded('settings.html');
  const L = (code) => js(look, code);
  await until(() => L(`document.querySelectorAll('#styleGrid .style-card').length === ${Object.keys(Look.STYLES).length}`));
  await until(() => L(`!!previewLoaded`));
  const pickCard = (name) => L(`[...document.querySelectorAll('.style-card')].find((c) => c.querySelector('.sc-name').textContent === '${name}').click(); 0`);
  const designs = await L(`[...document.querySelectorAll('#designOptions button')].map((b) => b.textContent.trim()).join('|')`);
  check('C three designs, no Petrol', designs === 'Dark · AMOLED|Frosted Light|Auto' && !/petrol/i.test(await L(`document.getElementById('pane-overlay').textContent`)), designs);
  check('C the two favorites stand on top', (await L(`[...document.querySelectorAll('#ovlFavorites .sc-name')].map((n) => n.textContent).join()`)) === 'Dynamic Pill,Compact Corner Chip');
  check('C the style in use is marked', (await L(`[...document.querySelectorAll('.style-card[aria-pressed="true"], .style-card[aria-checked="true"], .style-card.active')].map((c) => c.querySelector('.sc-name').textContent).join()`)) === 'Linie');
  check('C the radio case is only there for the radio', !(await L(`document.getElementById('radioCaseField').getClientRects().length`)));
  await pickCard('Radio');
  check('C ...and then it is', !!(await L(`document.getElementById('radioCaseField').getClientRects().length`)));
  await L(`(() => { const set = (id, v, type) => { const n = document.getElementById(id); n.value = v; n.dispatchEvent(new Event(type, { bubbles: true })); };
    const press = (box, v) => document.querySelector('#' + box + ' [data-value="' + v + '"]').click();
    set('radioCaseSelect', 'walnut', 'change'); press('sizeOptions', 'normal'); press('sizeOptions', 'large'); press('designOptions', 'dark'); press('positionOptions', 'top'); press('positionOptions', 'bottom'); set('ownColor', '#FFD000', 'input'); })(); 0`);
  check('C the design is seen at once', (await L(`document.documentElement.dataset.theme`)) === 'dark');
  check('C a color of one\'s own: picked, and the window shows it', (await L(`document.getElementById('ownSwatch').classList.contains('active') && document.querySelectorAll('.swatch.active').length === 1`))
    && (await L(`document.documentElement.style.getPropertyValue('--gas')`)) === '#ffd000' && /#ffd000/.test(await L(`document.getElementById('accentName').textContent`)));
  // The preview is a frame of its own; the page can't look into it.
  const frame = () => look.webContents.mainFrame.frames[0];
  const inFrame = () => frame().executeJavaScript(`[S.style, S.world, document.body.dataset.radio, S.accent, S.color, S.size, D.hold].join()`).catch((e) => String(e));
  const preview = await until(async () => (await inFrame()) === 'radio,dark,walnut,custom,#ffd000,large,speaking', 1500);
  check('C ...the preview too', !!preview, await inFrame());
  for (const state of ['listening', 'done', 'speaking']) {
    await L(`document.querySelector('#ovlStates [data-state="${state}"]').click(); 0`);
    check(`C the preview shows "${state}"`, !!(await until(() => frame().executeJavaScript(`D.hold === '${state}' && S.state === '${state === 'done' ? 'done' : 'listening'}' && S.hasText === ${state !== 'listening'}`), 1500)), await inFrame());
  }
  await shot(look, 'core-overlay-look');
  const chosen = () => { const c = stored(); return [c.overlay_style, c.overlay_accent, c.overlay_color, c.overlay_size, c.overlay_radio_case, c.overlay_theme, c.overlay_position].join(); };
  await until(() => /^radio,custom/.test(chosen()), 1500);
  check('C all of it is saved, without a button', chosen() === 'radio,custom,#ffd000,large,walnut,dark,bottom', chosen());
  emit('config_saved', { ...CONFIG });
  emit('model_ready', { model: CONFIG.model_size, device: 'CUDA (float16)' });
  await until(() => shortcuts[dictKey], 1500);
  press();
  await sleep(300);
  const big = live('overlay.html');
  check('C the overlay is as large as that', big && Math.abs(big.getBounds().width - Look.STYLES.radio.w * 1.2) < 3, big && JSON.stringify(big.getBounds()));
  const now = big && await js(big, `[S.style, document.documentElement.style.zoom, document.body.dataset.radio, S.accent, S.color, innerWidth >= document.documentElement.scrollWidth].join()`);
  check('C ...with the case and the color', now === 'radio,1.2,walnut,custom,#ffd000,true', now);
  emit('recording_started');
  await sleep(900);
  if (big) await shot(big, 'core-overlay-radio-large', '#24201c');
  press();
  emit('transcription_done', { text: 'Fertig.', language: 'de', clipboard: true });
  await sleep(200);
  fromPage('save-config', { overlay_style: 'amoled', overlay_accent: 'mint', overlay_size: 'normal', overlay_radio_case: 'auto', overlay_theme: 'light' });
  emit('config_saved', { ...CONFIG });
  if (live('settings.html')) live('settings.html').destroy();
  await sleep(150);

  say('C the setup, opened from the settings');
  fromPage('save-config', { overlay_style: 'slime', mic_device_name: 'Erfundenes Headset' });
  emit('config_saved', { ...CONFIG });
  holdDevices = true;
  fromPage('open-settings', 'overlay');
  const behind = await loaded('settings.html');
  const B = (code) => js(behind, code);
  await until(() => B(`!!stored`));
  const picked = () => B(`[...document.querySelectorAll('.style-card')].filter((c) => c.getAttribute('aria-pressed') === 'true' || c.getAttribute('aria-checked') === 'true' || c.classList.contains('active')).map((c) => c.querySelector('.sc-name').textContent).join()`);
  check('C the settings show the style', (await picked()) === 'Schleim', await picked());
  await B(`document.getElementById('soundsToggle').click(); 0`);
  holdDevices = false;
  emit('devices', { devices: [{ index: 0, name: 'Fake Default Audio Input' }, { index: 1, name: 'Erfundenes Headset' }] });
  await sleep(60);
  check('C the microphones come while a change waits: the stored one is shown', (await B(`document.getElementById('micSelect').value`)) === 'Erfundenes Headset', await B(`document.getElementById('micSelect').value`));
  await sleep(300);
  check('C ...and stays stored', stored().mic_device_name === 'Erfundenes Headset', String(stored().mic_device_name));
  fromPage('open-onboarding');
  const guide = await loaded('onboarding.html');
  const G = (code) => js(guide, code);
  await until(() => G(`configApplied`));
  const step = async (id) => { await G(`document.getElementById('${id}').click(); 0`); await sleep(120); };
  for (let i = 0; i < 4; i++) await step('nextBtn');
  const looksNow = () => G(`[...document.querySelectorAll('#lookCards .look-card')].map((c) => c.dataset.style).join()`);
  check('C the setup offers the own style too', /^slime,/.test(await looksNow()), await looksNow());
  await G(`document.querySelector('#lookCards [data-style="neon"]').click(); 0`);
  await step('nextBtn');
  await until(async () => (await picked()) === 'Neon', 1500);
  check('C what it saves shows in the settings behind it', (await picked()) === 'Neon', await picked());
  await step('backBtn');
  await G(`document.querySelector('#lookCards [data-style="chip"]').click(); 0`);
  check('C ...and the own style is still offered', /^slime,/.test(await looksNow()), await looksNow());
  guide.destroy();
  behind.destroy();
  fromPage('save-config', { overlay_style: 'amoled', mic_device_name: null });
  emit('config_saved', { ...CONFIG });
  await sleep(150);

  say('C the Extensions pane');
  const pane = await extensionsPane();
  const { st, E, text, seen, row, click, focus, clean } = pane;
  check('C none installed, says so', /Noch keine installiert/.test(await text('extList')));
  check('C no restart needed', !(await seen('extRestart')));
  const offered = await E(`[...document.querySelectorAll('#extLibraryList [data-extension]')].map((n) => n.dataset.extension).join()`);
  check('C the library offers what belongs to NoType', offered === 'audio-files,launch,notes,snippets', offered);
  await paneShots(pane, 'ext-none');
  await click('ext-add-snippets');
  check('C one click takes one from it', (await seen('extRestart')) && /ab dem nächsten Start/.test(await row('snippets')) && CONFIG.extensions_library.join() === 'snippets', await row('snippets'));
  check('C ...and it leaves the offer', !(await E(`!!document.querySelector('#extLibraryList [data-extension="snippets"]')`)));
  await paneShots(pane, 'ext-library-one');
  await click('ext-remove-snippets');
  if (await seen('ext-remove-snippets')) await click('ext-remove-snippets');
  check('C taken out again: nothing to restart for', !(await seen('extRestart')) && CONFIG.extensions_library.length === 0, await row('snippets'));
  await click('extPickBtn');
  check('C a cancelled dialog changes nothing', picks === 1 && /Endung \.notypeext/.test(await text('extInstallDesc')) && (await seen('extPickBtn')));
  const files = path.join(OUT, 'files');
  fs.mkdirSync(files, { recursive: true });
  const write = (name, data) => { const f = path.join(files, name); fs.writeFileSync(f, data); return f; };
  const packOf = (manifest, more = {}) => zip([['extension.json', JSON.stringify(manifest)], ...Object.entries(more)].map(([name, t]) => ({ name, data: Buffer.from(t) })));
  pickFile = write('kaputt.notypeext', 'kein Archiv');
  await click('extPickBtn');
  check('C a wrong file: says so', /beschädigt oder keine Erweiterung/.test(await text('extInstallDesc')));
  await paneShots(pane, 'ext-wrong-file');
  pickFile = write('neuer.notypeext', packOf({ id: 'neuer', api: 99 }));
  await click('extPickBtn');
  check('C one for another NoType: says so', /passt nicht zu dieser Version/.test(await text('extInstallDesc')));

  const probe = path.join(files, 'probe');
  fs.mkdirSync(probe);
  fs.writeFileSync(path.join(probe, 'extension.json'), JSON.stringify({ id: 'probe', api: 1, version: '1.2.0', name: 'Probe', description: 'Nur für diesen Test.', main: 'main.js' }));
  fs.writeFileSync(path.join(probe, 'main.js'), "throw new Error('must not run before the restart');");
  fs.writeFileSync(path.join(probe, 'pack.json'), JSON.stringify({ files: ['main.js'] }));
  const PACK = pack(probe, files);
  pickFile = PACK.file;
  await click('extPickBtn');
  check('C asks before installing, with name and version', (await text('extInstallLabel')) === `Probe ${PACK.manifest.version} installieren?`, await text('extInstallLabel'));
  check('C ...and says what that means', /darf auf diesem PC alles/.test(await text('extInstallDesc')));
  check('C ...the safe answer has the keyboard', (await focus()) === 'extCancelBtn');
  await paneShots(pane, 'ext-ask');
  await click('extCancelBtn');
  const root = path.join(UD, 'extensions');
  check('C no: nothing installed', !fs.existsSync(root) && (await seen('extPickBtn')) && (await focus()) === 'extPickBtn');
  await click('extPickBtn');
  await click('extInstallBtn');
  await until(() => seen('extRestart'), 2000);
  check('C yes: ready for the next start', fs.existsSync(path.join(root, 'probe.new', 'extension.json')) && !fs.existsSync(path.join(root, 'probe')));
  check('C ...with a row that says so', /^Probe/.test(await row('probe')) && /ab dem nächsten Start/.test(await row('probe')), await row('probe'));
  check('C ...and a restart to press', (await seen('extRestartBtn')) && (await focus()) === 'extRestartBtn', await focus());
  check('C this is no change of the settings', await clean());
  await paneShots(pane, 'ext-installed');
  await click('ext-on-probe');
  check('C switched off again: nothing to restart for', !(await seen('extRestart')) && CONFIG.extensions_off.join() === 'probe');
  check('C ...the keyboard stays there', (await focus()) === 'ext-on-probe', await focus());
  await click('ext-on-probe');
  check('C and on', (await seen('extRestart')) && CONFIG.extensions_off.length === 0);
  await E(`document.querySelector('.nav-item[data-pane="extensions"]').click(); 0`);
  check('C every control in the pane has a name', (await E(`[...document.querySelectorAll('#pane-extensions :is(button, input)')].filter((n) => !(n.textContent.trim() || n.getAttribute('aria-label') || n.getAttribute('aria-labelledby'))).map((n) => n.id).join()`)) === '');

  say('C the restart');
  let relaunched = 0, quits = 0;
  app.relaunch = () => { relaunched++; };
  app.quit = () => { quits++; };
  const sounds = CONFIG.overlay_sounds !== false;
  await E(`document.getElementById('soundsToggle').click(); document.getElementById('extRestartBtn').click(); 0`);
  await until(() => quits, 3000);
  check('C what was changed right before goes along', stored().overlay_sounds === !sounds, String(stored().overlay_sounds));
  check('C restarts once', relaunched === 1 && quits === 1, `${relaunched} ${quits}`);
  check('C ...and ends the backend', cmds('quit').length === 1);
  finish();
}


// Everything from the library at once: each has its place, and does its work.
async function runLibrary() {
  await until(() => backend);
  const args = spawnArgs.join('|');
  check('L the backend gets all four', ['snippets', 'launch', 'notes', 'audio-files'].every((id) => new RegExp(`library.${id}(\\||$)`).test(args)), args);
  emit('backend_ready');
  emit('model_ready', { model: 'large-v3-turbo', device: 'CUDA (float16)' });
  trayHandlers['double-click']();
  const main = await loaded('main-window.html');
  const M = (code) => js(main, code);
  const looks = async (win, name) => {
    for (const [th, la, look] of WORLDS) {
      win.webContents.send('set-theme', th, GAS);
      win.webContents.send('app-lang', la);
      await sleep(200);
      await shot(win, `${name}-${look}`);
    }
    win.webContents.send('set-theme', 'light', GAS);
    win.webContents.send('app-lang', 'de');
    await sleep(150);
  };

  say('L audio files');
  const nav = await M(`[...document.querySelectorAll('.nav-item[data-view]')].map((n) => n.dataset.view).join()`);
  check('L a section of its own', nav === 'start,dictations,audio-files,dictionary', nav);
  check('L ...with the icon of the extension', await M(`!!document.querySelector('.nav-item[data-view="audio-files"] .ext-mask')`));
  await M(`document.querySelector('.nav-item[data-view="audio-files"]').click(); 0`);
  const A = (code) => M(`(() => { const v = document.querySelector('.view.af'); return ${code}; })()`);
  check('L empty: says what to do', (await A(`!v.querySelector('.af-empty').hidden && v.querySelector('#afList').hidden`)) && /Zieh eine Aufnahme/.test(await A(`v.querySelector('.af-empty').textContent`)));
  await looks(main, 'files-empty');
  await A(`v.querySelector('.af-empty button').click()`);
  await sleep(150);
  check('L a cancelled dialog changes nothing', picks === 1 && !cmds('files_add').length);
  const folder = path.join(OUT, 'drop');
  fs.mkdirSync(folder, { recursive: true });
  for (const f of ['Interview.mp3', 'Rundgang.mp4', 'Liste.txt']) fs.writeFileSync(path.join(folder, f), '');
  let n = toastCount();
  await M(`notype.extension('audio-files').send('add', [${JSON.stringify(path.join(folder, 'Liste.txt'))}]); 0`);
  const no = await toastAfter(n);
  check('L nothing to hear in it: says so', no && /Keine Audiodatei/.test(no.title) && !cmds('files_add').length, no && no.title);
  await M(`notype.extension('audio-files').send('add', [${JSON.stringify(folder)}]); 0`);
  await until(() => A(`v.querySelectorAll('.af-row').length === 2`));
  check('L a folder stands for its recordings', cmds('files_add').pop().data.paths.map((p) => path.basename(p)).join() === 'Interview.mp3,Rundgang.mp4');
  check('L they wait', (await A(`v.querySelector('.af-side').textContent`)) === 'Wartet');
  Object.assign(audioFiles[1], { state: 'running', seconds: 1800, done: 684, start: FILE_TEXT[0][2], language: 'de' });
  audioFiles.push(
    audioFile({ id: 'b'.repeat(12), name: 'Sprachnachricht Lagerumbau.ogg', seconds: 32, added: Date.now() / 1000 - 86400 }),
    audioFile({ id: 'c'.repeat(12), name: 'Eine Aufnahme mit einem wirklich langen Namen, wie ihn Telefone und Kameras von sich aus vergeben 2026-12-19 08-15-42.wav', seconds: 5400, language: 'en', added: Date.now() / 1000 - 3 * 86400 }),
    audioFile({ id: 'd'.repeat(12), name: 'Bildschirmaufnahme ohne Ton.mp4', state: 'failed', error: 'audio', seconds: null, start: '', language: null, added: Date.now() / 1000 - 4 * 86400 }),
    audioFile({ id: 'e'.repeat(12), name: 'Vom USB-Stick.wav', state: 'failed', error: 'gone', seconds: null, start: '', language: null, added: Date.now() / 1000 - 4 * 86400 }),
  );
  filesNow();
  await sleep(100);
  check('L one that runs says how far', /^38\s?%$/.test(await A(`v.querySelectorAll('.af-state')[1].textContent`)), await A(`v.querySelectorAll('.af-state')[1].textContent`));
  const rowOf = (letter) => `[...v.querySelectorAll('.af-row')][${{ b: 2, c: 3, d: 4, e: 5 }[letter]}]`;
  await A(`${rowOf('b')}.querySelector('.af-open').click()`);
  await until(() => A(`${rowOf('b')}.querySelectorAll('.af-part').length > 0`));
  check('L the text unfolds in paragraphs', (await A(`${rowOf('b')}.querySelectorAll('.af-part').length`)) === 2 && (await A(`${rowOf('b')}.querySelector('.af-open').getAttribute('aria-expanded')`)) === 'true');
  await looks(main, 'files-list');
  await A(`${rowOf('b')}.querySelectorAll('.icon-btn')[0].click()`);
  await sleep(150);
  check('L copies the text', /^Hallo, hier noch schnell/.test(clip) && clip.split('\n\n').length === 2);
  saveAs = 'Sprachnachricht.srt';
  await A(`${rowOf('b')}.querySelectorAll('.icon-btn')[1].click()`);
  await until(() => saved && fs.existsSync(saved));
  check('L saves subtitles', /^1\n00:00:00,000 --> /.test(fs.readFileSync(saved, 'utf8')), saved);
  saveAs = 'Sprachnachricht.txt';
  await A(`${rowOf('b')}.querySelectorAll('.icon-btn')[1].click()`);
  await until(() => fs.existsSync(path.join(OUT, saveAs)));
  check('L ...and plain text', /^Hallo, hier noch schnell/.test(fs.readFileSync(path.join(OUT, saveAs), 'utf8')));
  await A(`${rowOf('b')}.querySelectorAll('.icon-btn')[2].click()`);
  check('L deleting a text asks', await M(`document.getElementById('askDlg').open`));
  await M(`document.getElementById('askKeep').click(); 0`);
  check('L ...and keeps it', !cmds('files_remove').length);
  check('L a failed one says why', /kein Ton/.test(await A(`${rowOf('d')}.textContent`)) && !/Nochmal/.test(await A(`${rowOf('d')}.textContent`)));
  await A(`${rowOf('e')}.querySelector('.btn-sm').click()`);
  await sleep(100);
  check('L ...and can be tried again', cmds('files_retry').length === 1);
  await A(`${rowOf('d')}.querySelector('.icon-btn').click()`);
  await sleep(100);
  check('L one without a text goes without a question', cmds('files_remove').length === 1 && (await A(`v.querySelectorAll('.af-row').length`)) === 5);
  for (const f of audioFiles) if (f.state !== 'done') f.state = 'done';
  n = toastCount();
  audioFiles.forEach((f) => emit('files_item', { ...f, state: f.id === '000000000001' ? 'running' : f.state }));
  emit('files_item', { ...audioFiles[1], start: FILE_TEXT[0][2] });
  const done = await toastAfter(n);
  check('L says when all is done', done && /(Fertig: |verschriftet)/.test(done.title), done && done.title);
  main.setSize(1010, 620);
  await sleep(200);
  check('L nothing sticks out of a small window', await M(`document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.af-row')].every((r) => r.getBoundingClientRect().right <= innerWidth)`));
  await shot(main, 'files-small-frosted-de');

  say('L the settings');
  const pane = await extensionsPane();
  const { st, E, text, seen, row, click, clean } = pane;
  const panes = await E(`[...document.querySelectorAll('.nav-item[data-pane]')].map((n) => n.dataset.pane).join()`);
  check('L three bring a pane, after the extensions', /extensions,launch,notes,snippets$/.test(panes), panes);
  check('L all are listed and run', (await E(`document.querySelectorAll('#extList [data-extension]').length`)) === 4 && !(await seen('extRestart')));
  check('L nothing is left to install', !(await seen('extLibrary')));
  await paneShots(pane, 'library-installed');
  const show = async (name) => { await E(`document.querySelector('.nav-item[data-pane="${name}"]').click(); 0`); await sleep(150); };
  await show('launch');
  await paneShots(pane, 'launch');
  await show('notes');
  await until(() => E(`document.getElementById('notesFolder').textContent`));
  await paneShots(pane, 'notes');
  await show('extensions');
  await click('ext-setup-snippets');
  check('L "Set up" leads to its pane', await seen('snippetsRows'));
  await paneShots(pane, 'snippets');
  const values = (id) => E(`[...document.querySelectorAll('#${id} .rows-row')].map((r) => [...r.querySelectorAll('.text-input')].map((i) => i.value).join('=')).join('|')`);
  check('L the snippets are in', /^meine Signatur=Viele Grüße\nAlex/.test(await values('snippetsRows')), await values('snippetsRows'));
  check('L looking changes nothing', await clean());
  const type = (sel, value) => E(`(() => { const i = document.querySelector('${sel}'); i.focus(); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); })(); 0`);
  await E(`document.querySelector('#snippetsRows .rows-foot .btn-sm').click(); 0`);
  await type('#snippetsRows .rows-row:last-child .text-input', 'Meine Signatur');
  check('L the same phrase twice is pointed out', /gibt es zweimal/.test(await text('snippetsRows')));
  await shot(st, 'snippets-twice-frosted-de');
  await type('#snippetsRows .rows-row:last-child .text-input', 'Datum heute');
  await E(`document.querySelector('#snippetsRows .rows-row:last-child textarea').focus(); document.querySelector('#snippetsFill .chip-btn').click(); 0`);
  check('L a placeholder goes in at the cursor', /\|Datum heute=\{datum\}$/.test(await values('snippetsRows')), await values('snippetsRows'));
  check('L ...and is a change', !(await clean()));

  await show('launch');
  pickFile = 'C:\\Programme\\Zeichnen.exe';
  await E(`document.querySelector('#launchRows .rows-foot .btn-sm').click(); 0`);
  await type('#launchRows .rows-row:last-child .text-input', 'Zeichnen');
  await E(`document.querySelector('#launchRows .rows-row:last-child .cell .btn-sm').click(); 0`);
  await sleep(200);
  check('L a program can be picked', /\|Zeichnen=C:\\Programme\\Zeichnen\.exe$/.test(await values('launchRows')), await values('launchRows'));

  await show('notes');
  await sleep(200);
  check('L says where the notes go', (await text('notesFolder')) === NOTES_DIR, await text('notesFolder'));
  await click('notesOpen');
  check('L opens the folder, making it first', opened.includes(NOTES_DIR) && fs.existsSync(NOTES_DIR));
  pickFile = path.join(OUT, 'Meine Notizen');
  await click('notesPick');
  check('L another folder', (await text('notesFolder')) === pickFile);
  check('L every control has a name', (await E(`[...document.querySelectorAll('.pane :is(button, input, textarea, select)')].filter((c) => /^pane-(snippets|launch|notes|extensions)$/.test(c.closest('.pane').id) && !(c.textContent.trim() || c.getAttribute('aria-label') || c.getAttribute('aria-labelledby') || (c.labels && c.labels.length))).map((c) => c.id || c.outerHTML.slice(0, 80)).join()`)) === '');
  await until(() => CONFIG.notes_folder === pickFile, 1500);
  await sleep(100);
  const kept = CONFIG;
  check('L all of it is saved', kept.snippets_list.length === 3 && kept.launch_list[2].open === 'C:\\Programme\\Zeichnen.exe' && kept.notes_folder === pickFile && kept.notes_file === 'daily', JSON.stringify([kept.snippets_list, kept.launch_list, kept.notes_folder]));

  n = toastCount();
  emit('notes_failed', { code: 'EACCES' });
  const failed = await toastAfter(n);
  check('L a note that can\'t be saved is told', failed && /Notiz nicht gespeichert/.test(failed.title), failed && failed.title);
  finish();
}

// ── Pictures ──
// No checks: the real windows with somebody's day in them, for the README
// (tools/readme/render.js puts them together) and to look a design over.
// `--tall` shows every settings pane at its full height instead.
async function runPictures() {
  const TALL = process.argv.includes('--tall');
  await until(() => backend);
  emit('backend_ready');
  emit('model_ready', { model: 'large-v3-turbo', device: 'CUDA (float16)' });
  const LOOKS = TALL ? WORLDS : WORLDS.filter(([, la]) => la === 'en');
  trayHandlers['double-click']();
  const main = await loaded('main-window.html');
  const M = (code) => js(main, code);
  if (!TALL) main.setContentSize(1010, 640);     // small, so that it can be read in the README
  audioFiles.push(
    audioFile({ id: 'b'.repeat(12), name: 'Workshop notes.m4a', seconds: 31, language: 'en', added: Date.now() / 1000 - 3600 }),
    audioFile({ id: 'c'.repeat(12), name: 'Lecture, week 6.mp3', state: 'running', seconds: 5400, done: 3348, start: 'Good morning everybody, today we continue with indexes.', language: 'en', added: Date.now() / 1000 - 7200 }),
    audioFile({ id: 'd'.repeat(12), name: 'Voice memo to self.ogg', seconds: 74, start: 'Do not forget to renew the domain before the holidays.', language: 'en', added: Date.now() / 1000 - 86400 }),
    audioFile({ id: 'e'.repeat(12), name: 'Interview draft.wav', seconds: 1862, start: 'I started with a borrowed laptop and a very long train ride every morning.', language: 'en', added: Date.now() / 1000 - 3 * 86400 }),
  );
  filesNow();
  await sleep(200);
  for (const view of ['start', 'dictations', 'audio-files', 'dictionary']) {
    await M(`document.querySelector('.nav-item[data-view="${view}"]').click(); document.activeElement.blur(); 0`);
    if (view === 'audio-files') {
      await M(`document.querySelector('.view.af .af-row .af-open').click(); 0`);
      await until(() => M(`document.querySelectorAll('.view.af .af-part').length > 0`));
    }
    for (const [th, la, look] of LOOKS) { world(th, la); await sleep(250); await shot(main, `main-${view}-${look}`); }
  }
  const pane = await extensionsPane();
  const { st, E } = pane;
  await E(`document.body.classList.add('still'); 0`);
  if (!TALL) st.setContentSize(920, 660);
  const size = st.getContentSize();
  const panes = await E(`[...document.querySelectorAll('.nav-item[data-pane]')].map((n) => n.dataset.pane)`);
  for (const [th, la, look] of LOOKS) {
    st.webContents.send('set-theme', th, GAS);
    await pane.lang(la);
    await E(`design = '${th}'; renderOverlayPicker(); 0`);   // the design it shows is the one marked
    for (const name of panes) {
      await E(`document.querySelector('.nav-item[data-pane="${name}"]').click(); document.activeElement.blur(); 0`);
      const whole = TALL || name === 'overlay';   // the picture is about all there is to choose
      if (whole) {
        const h = await E(`(() => { const p = document.querySelector('.panes'); return Math.ceil(p.scrollHeight + innerHeight - p.clientHeight); })()`);
        st.setContentSize(size[0], Math.max(size[1], Math.min(h, 4000)));
      } else {
        await E(`(() => { const p = document.querySelector('.panes'); p.scrollTop = 0; ${name === 'speech' ? "const m = document.querySelector('.model-cards'); p.scrollTop += m.getBoundingClientRect().top - p.getBoundingClientRect().top - 84;" : ''} return 0; })()`);
      }
      await shot(st, `settings-${name}-${look}`);
      if (whole) { st.setContentSize(...size); await sleep(120); }
    }
  }
  st.destroy();
  // The pills, on nothing.
  const pill = async (file, w, h, channel, data, name, before) => {
    for (const [th, la, look] of LOOKS) {
      const win = new Win({ width: w, height: h, frame: false, transparent: true, webPreferences: { preload: path.join(path.dirname(MAIN), 'preload.js'), contextIsolation: true, sandbox: true } });
      win.loadFile(path.join(path.dirname(MAIN), file));
      await until(() => win._frame && !win.webContents.isLoading());
      win.webContents.send('set-theme', th, GAS);
      win.webContents.send(channel, { ...data, lang: la });
      if (before) { await sleep(200); await win.webContents.executeJavaScript(before); }
      await shot(win, `${name}-${look}`);
      win.destroy();
    }
  };
  await pill('suggest.html', 620, 96, 'suggest-data', { items: [{ from: 'cooper netties', to: 'Kubernetes' }] }, 'pill-suggest');
  await pill('suggest.html', 620, 96, 'suggest-data', { items: [{ from: 'cooper netties', to: 'Kubernetes' }] }, 'pill-learned', `document.getElementById('learn').onclick(); 0`);
  for (const kind of ['offer', 'loading', 'installing', 'error']) await pill('update.html', 620, 96, 'update-data', { kind, version: '3.7.0', size: 1.02e9, canInstall: true }, `pill-update-${kind}`);
  const stats = { latency_s: 0.6, engine: 'llm' };
  await pill('toast.html', 520, 96, 'toast-data', { text: TEXTS[0], type: 'success', stats, dwell: 8000 }, 'toast-text');
  await pill('toast.html', 580, 96, 'toast-data', { text: LOOKS[0][1] === 'de' ? 'Kein Mikrofon gefunden' : 'No microphone found', sub: 'Windows > System > Sound', type: 'error', action: 'open-settings', actionLabel: 'Einstellungen', dwell: 8000 }, 'toast-error');
  await pill('toast.html', 580, 96, 'toast-data', { text: 'Das Mikrofon ist sehr leise', sub: 'Windows > System > Sound', type: 'warning', dwell: 8000 }, 'toast-warning');
  say(`${fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).length} pictures in ${OUT}`);
  app.exit(troubles ? 1 : 0);
}

const RUNS = { core: runCore, wizard: runWizard, library: runLibrary, pictures: runPictures };
app.whenReady().then(() => sleep(300)).then(RUNS[RUN]).catch((e) => {
  say(`CRASHED ${e.stack}`);
  app.exit(2);
});
setTimeout(() => { say('TIMEOUT'); app.exit(3); }, 560000);
