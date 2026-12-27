const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, nativeImage, screen, nativeTheme, shell, dialog, clipboard, powerMonitor, session } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { readSettings } = require('./lib/settings-decode');
const { loadSettingsFile } = require('./lib/settings-file');
const { parseBackendLine } = require('./lib/backend-line');
const { isSameDocument, isAppFile, allowPermission } = require('./lib/guards');
const { phraseKey } = require('./lib/phrase-key');
const { modelLabel } = require('./lib/model-labels');
const { loadHistoryFile, saveHistoryFile, keepRecent, debouncedSave } = require('./lib/history-file');
const { firstUpdateCheck } = require('./lib/first-update-check');
const { senderPage, allowSender, filterConfig } = require('./lib/ipc-guard');
const { normalizeFailure, failureText, failureAction, backendFailure } = require('./lib/model-status');
const { afterExit } = require('./lib/backend-breaker');
const mainLog = require('./lib/main-log');
const keycaps = require('./keycaps');
const extensionFiles = require('./lib/extensions');
const overlayLook = require('./lib/overlay-look');

// ── Single-Instance Lock ──
// Prevents double hotkey registration when boot-autostart and a manual launch collide.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

// ── GPU Safe Mode (escape hatch for flaky drivers) ──────────────────
// MUST run at module load, BEFORE app.whenReady() / the GPU process starting –
// disableHardwareAcceleration / command-line switches are no-ops afterwards.
// When the user's GPU driver crashes with screen artifacts (TDR), enabling
// `gpu_safe_mode` moves compositing to the CPU and stops provoking the driver.
// We read settings.json synchronously here; app.getPath('userData') is already
// resolvable at module load (only the cached USER_DATA_DIR is deferred).
try {
  const _cfgPath = path.join(app.getPath('userData'), 'settings.json');
  const _cfg = fs.existsSync(_cfgPath) ? readSettings(_cfgPath) : {};
  if (_cfg.gpu_safe_mode) {
    app.disableHardwareAcceleration();
    console.log('GPU safe mode ON – hardware acceleration disabled');
  }
} catch (_) { /* settings unreadable – default to normal GPU path */ }

// ── Paths ──
// In a packaged build (electron-builder), Python sources live under resourcesPath.
const IS_PACKAGED = app.isPackaged;
const ROOT_DIR = IS_PACKAGED ? process.resourcesPath : path.join(__dirname, '..');
const PYTHON_VENV = path.join(ROOT_DIR, 'venv', 'Scripts', 'python.exe');
const PYTHON_FALLBACK = path.join(ROOT_DIR, 'venv', 'Scripts', 'pythonw.exe');
const BACKEND_SCRIPT = path.join(ROOT_DIR, 'backend.py');
// PyInstaller-frozen backend (preferred in packaged builds)
const BACKEND_EXE = path.join(ROOT_DIR, 'backend.exe');
// PyInstaller --onedir output: dist/backend/backend.exe (preferred in packaged builds).
// Try both the onedir layout (resources/backend/backend.exe) and onefile (resources/backend.exe).
const BACKEND_EXE_DIR = path.join(ROOT_DIR, 'backend', 'backend.exe');
// User-data dir (matches what config.py writes): %APPDATA%/NoType on Windows.
// We call app.getPath('userData') lazily inside whenReady — at module load time
// the userData path is not yet resolved.
let USER_DATA_DIR;
let CONFIG_FILE;
let HISTORY_FILE;
const PRELOAD = path.join(__dirname, 'preload.js');

function initPaths() {
  USER_DATA_DIR = app.getPath('userData');
  CONFIG_FILE = path.join(USER_DATA_DIR, 'settings.json');
  HISTORY_FILE = path.join(USER_DATA_DIR, 'history.json');
  // One-shot migration: if no settings.json in userData yet, pull one from the
  // project root / packaged resources so existing users keep their config.
  if (!fs.existsSync(CONFIG_FILE)) {
    const candidates = [
      path.join(ROOT_DIR, 'settings.json'),
      path.join(__dirname, '..', 'settings.json'),
    ];
    for (const src of candidates) {
      if (fs.existsSync(src)) {
        try { fs.mkdirSync(USER_DATA_DIR, { recursive: true }); fs.copyFileSync(src, CONFIG_FILE); break; } catch (_) {}
      }
    }
  }
}

// ── History & Stats Persistence ──────────────────────────────────────
// File shape: see lib/history-file.js. Dictations stay on this PC for
// HISTORY_DAYS days. With keep_dictations off nothing goes to disk and the
// list ends with the app. Stats hold no text and stay either way.
function todayKey() { return new Date().toDateString(); }

function keepDictations() { return config.keep_dictations !== false; }

// Older than the retention goes; with keeping off only this session's list
// stays, as short as the tray menu. True if something went.
function pruneHistory() {
  const before = clipboardHistory.length;
  clipboardHistory = keepDictations()
    ? keepRecent(clipboardHistory, { days: HISTORY_DAYS, max: HISTORY_CAP })
    : clipboardHistory.slice(0, TRAY_HISTORY);
  return clipboardHistory.length !== before;
}

function loadHistory() {
  const r = loadHistoryFile(HISTORY_FILE, { enabled: keepDictations(), max: HISTORY_CAP, days: HISTORY_DAYS });
  if (r.error) console.error('History load failed (starting fresh):', r.error);
  clipboardHistory = r.history;
  statsByDate = r.stats;
  const tk = todayKey();
  todayStats = statsByDate[tk] || { date: tk, count: 0, words: 0 };
  todayStats.date = tk;  // ensure shape
  // Whatever fell out must leave the file too, not only this list.
  if (r.rewrite) saveHistory();
}

function todayBucket() {
  const { count, words, langs } = todayStats;
  return langs ? { count, words, langs } : { count, words };
}

function saveHistory() {
  if (!HISTORY_FILE) return;  // initPaths() not yet called
  // Roll today's stats into the persisted map before writing.
  statsByDate[todayStats.date] = todayBucket();
  try {
    saveHistoryFile(HISTORY_FILE, { history: clipboardHistory, stats: statsByDate, enabled: keepDictations() });
  } catch (e) {
    console.error('History save failed:', e.message);
  }
}

// Each transcription calls both addToHistory and trackStats: one write ~1s
// later, off the post-transcription hot path. quitApp() flushes synchronously.
const historySaver = debouncedSave(saveHistory, 1000);

// ── State ──
let tray = null;
let overlayWin = null;
let overlayReady = false;          // overlay webContents finished loading
let overlayIdleTimer = null;       // destroys the hidden overlay after long idle
const OVERLAY_IDLE_MS = 5 * 60 * 1000;
let settingsWin = null;
let mainWin = null;              // NoType itself: start, dictations, dictionary
let toastWin = null;
let suggestWin = null;           // "learn this correction?" pill
let suggestItems = [];
let suggestTimer = null;
let pythonProcess = null;
let pythonStartCount = 0;          // how many times we've spawned the backend
let consecutiveFastCrashes = 0;    // backends that died <10s after start, in a row (circuit breaker)
let crashToastShown = false;       // rate-limit the crash toast during a storm
let backendUptimeTimer = null;     // resets the breaker after sustained uptime
let backendRestartTimer = null;    // the back-off before the next start
let backendStarted = false;        // the running backend said backend_ready
let backendGaveUp = false;         // true once we stop auto-restarting
let quitRequested = false;         // set by quitApp() to suppress restart
let isRecording = false;
let recordingLive = false;     // the microphone is open, words count from now on
let isPaused = false;
let isTranscribing = false;
let modelLoaded = false;
let modelInfo = null;
let modelFailure = null;         // why no model could be loaded (lib/model-status.js), until one loads
let pendingModelSwitch = null;   // model id the user just switched to → "ready" toast
let bootReadyToastShown = false; // one "NoType ready" toast per launch
let recordStopTs = 0;            // when the user released – for the insert-latency stat
let holdReleaseViaBackend = true;// backend reports real key-up (optimistic; see 'hotkey_watch')
let onboardingWin = null;        // first-run wizard (also reachable from settings/tray)
let lastBusyTs = 0;              // throttle for the "still processing" nudge
let commandActive = false;       // current recording is a command-mode instruction
let agentActive = false;         // current recording goes to the agent URL instead of being typed
let agentHintUntil = 0;          // agent hotkey without a URL: one hint per press, not per key repeat
let hotkeyQuietUntil = 0;        // hold mode: ignore the still-held hotkey after an Esc cancel
let modelHintUntil = 0;          // no model yet: one "loading"/"failed" toast per hotkey press
let attachments = [];            // AI context chips of the current dictation (replayed into a fresh overlay)
let config = {};
let clipboardHistory = [];   // the dictations, newest first (see History & Stats above)
const HISTORY_DAYS = 30;
const HISTORY_CAP = 5000;    // a bound for the file, far above real use
const TRAY_HISTORY = 10;     // what the tray menu shows of them

// Saved recordings (the backend's rescue folder): what is waiting to be
// transcribed, which one is running, which ones the user already heard about.
let rescueItems = [];
let rescueDir = '';
let rescueRunning = null;
let rescueOfferPending = false;
const rescueOffered = new Set();

// Stats tracking — persisted via history.json (see loadHistory/saveHistory below).
let todayStats = { date: new Date().toDateString(), count: 0, words: 0 };
let statsByDate = {};  // { "Mon May 14 2026": { count, words }, ... }

// ── Theme ──
// Returns 'dark' or 'light' based on Windows system setting (or explicit user override).
// 'dark' is AMOLED (true black), 'light' is Frosted Light, in every window and overlay.
function currentTheme() {
  const override = config.overlay_theme;  // 'dark' | 'light' | 'system' (or undefined)
  if (override === 'dark' || override === 'light') return override;
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}

// Native parts (context menus, select popups) follow Electron's theme, so pin
// that to the user's choice: Dark on a light Windows must not get pale menus.
function syncThemeSource() {
  const o = config.overlay_theme;
  const src = o === 'dark' || o === 'light' ? o : 'system';
  if (nativeTheme.themeSource !== src) nativeTheme.themeSource = src;
}

// The overlay's accent also colors the windows, in both designs (theme.css
// darkens it where it has to be read on white).
function currentGas() {
  return overlayLook.accentOf(config.overlay_accent, config.overlay_color).bar[0];
}

// The window's own ground, the same as --bg in theme.css: opening or resizing
// never flashes another color.
function wallColor() { return currentTheme() === 'dark' ? '#000000' : '#f4f5f6'; }

function broadcastTheme() {
  const theme = currentTheme();
  for (const w of [settingsWin, overlayWin, toastWin, onboardingWin, suggestWin, updateWin, mainWin]) {
    if (w && !w.isDestroyed()) {
      try { w.webContents.send('set-theme', theme, currentGas()); } catch (_) {}
    }
  }
  for (const w of [settingsWin, onboardingWin, mainWin]) {
    if (w && !w.isDestroyed()) w.setBackgroundColor(wallColor());
  }
  askExtensions('look');
}

// ── Config ──
function loadConfig() {
  // A broken settings.json falls back to the newest good backup (and is kept
  // as settings.json.corrupt) instead of being overwritten with defaults.
  try {
    const r = loadSettingsFile(CONFIG_FILE);
    if (r.error) console.error(`Config unreadable (${r.error})${r.corrupt ? ', kept as ' + path.basename(r.corrupt) : ''}`);
    if (r.config && r.source !== CONFIG_FILE) console.log(`Config restored from ${path.basename(r.source)}`);
    if (r.config) config = r.config;
    // Runs from the source between 3.3.1 and 3.5.0 knew this switch as save_history.
    if (config.save_history === false && config.keep_dictations === undefined) config.keep_dictations = false;
  } catch (e) {
    console.error('Config load error:', e.message);
  }
  // Whoever has settings but never picked a style has seen the AMOLED Bar so far
  // and keeps it. Only a new install starts with the Dynamic Pill.
  const unpicked = Object.keys(config).length > 0 && !config.overlay_style;
  if (unpicked) config.overlay_style = 'amoled';
  config = {
    language: 'de',
    model_size: 'small',
    hotkey: 'ctrl+shift+space',
    mode: 'hold_to_speak',
    autostart: false,
    update_check: true,
    auto_language_detect: true,
    spoken_punctuation: true,
    overlay_enabled: true,
    overlay_style: 'pill',
    overlay_accent: 'mint',
    overlay_color: overlayLook.DEFAULT_COLOR,
    overlay_size: 'normal',
    overlay_radio_case: 'auto',
    overlay_sounds: true,
    live_preview_enabled: true,
    success_toast: false,
    gpu_safe_mode: false,
    first_run_complete: false,
    command_enabled: true,
    command_hotkey: 'ctrl+alt+space',
    agent_enabled: false,
    agent_hotkey: 'ctrl+shift+alt+space',
    agent_url: '',
    agent_token: '',
    agent_send_context: true,
    learn_corrections: true,
    mic_keep_ready: true,
    keep_dictations: true,
    extensions_library: [],
    extensions_off: [],
    ...config,
  };
  // Legacy AMOLED style ids → style + position (persist so the backend and
  // the settings page read the migrated file from now on).
  if (normalizeOverlayConfig() || unpicked) writeConfigToDisk();
  return config;
}

// Atomic write of the in-memory config to settings.json (tmp + rename, with
// the same 3-generation .bak rotation config.py uses). Electron is the source
// of truth for SAVING: a dead or restarting backend can never make a save
// vanish. The backend re-reads this file on start and additionally gets
// `save_config` forwarded while it is alive.
function writeConfigToDisk() {
  if (!CONFIG_FILE) return false;
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
    const tmp = CONFIG_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(config, null, 2), 'utf-8');
    try {
      const b1 = CONFIG_FILE + '.bak1', b2 = CONFIG_FILE + '.bak2', b3 = CONFIG_FILE + '.bak3';
      if (fs.existsSync(b2)) fs.copyFileSync(b2, b3);
      if (fs.existsSync(b1)) fs.copyFileSync(b1, b2);
      if (fs.existsSync(CONFIG_FILE)) fs.copyFileSync(CONFIG_FILE, b1);
    } catch (_) { /* backups are best-effort */ }
    fs.renameSync(tmp, CONFIG_FILE);
    return true;
  } catch (e) {
    console.error('Config write failed:', e.message);
    return false;
  }
}

// ── Autostart (start with Windows) ──
// A value "NoType" under HKCU\…\CurrentVersion\Run that launches this exe.
// The registry is the truth, including the on/off switch in Task Manager;
// config.autostart only mirrors it for the settings page. A dev run
// (electron.exe + app folder) never registers: Windows would start a bare
// Electron without the app. The NSIS uninstaller removes the value.
const LOGIN_ITEM = { name: 'NoType', path: process.execPath, args: [] };

function autostartEnabled() {
  if (!IS_PACKAGED) return !!config.autostart;
  try {
    return app.getLoginItemSettings({ path: LOGIN_ITEM.path, args: LOGIN_ITEM.args }).executableWillLaunchAtLogin;
  } catch (e) {
    console.error('Autostart read failed:', e.message);
    return !!config.autostart;
  }
}

function setAutostart(on) {
  on = !!on;
  if (IS_PACKAGED) {
    try {
      // enabled: true also clears a "disabled" flag Task Manager may have set.
      app.setLoginItemSettings({ ...LOGIN_ITEM, openAtLogin: on, enabled: true });
    } catch (e) {
      console.error('Autostart write failed:', e.message);
    }
  }
  config.autostart = on;
  console.log(`Autostart ${on ? 'on' : 'off'}${IS_PACKAGED ? '' : ' (dev run: registry untouched)'}`);
}

// Config as the settings page should see it: autostart from the registry.
function configForSettings(cfg) {
  return { ...cfg, autostart: autostartEnabled() };
}

// ── Python Backend ──
function startPython() {
  // One backend at a time: a second one would do everything twice. A start
  // from the settings or "Try again" replaces the restart that was waiting
  // for its back-off.
  if (pythonProcess) return;
  if (backendRestartTimer) { clearTimeout(backendRestartTimer); backendRestartTimer = null; }
  backendStarted = false;
  // A new process gets the whole watchdog window, not what the last one left.
  lastPongTs = Date.now();
  missedPings = 0;
  // Prefer the PyInstaller-frozen backend.exe (packaged build, no Python install needed).
  // Resolution: onedir → onefile → venv Python.
  let cmd, args;
  if (fs.existsSync(BACKEND_EXE_DIR)) {
    cmd = BACKEND_EXE_DIR;
    args = [];
  } else if (fs.existsSync(BACKEND_EXE)) {
    cmd = BACKEND_EXE;
    args = [];
  } else {
    cmd = fs.existsSync(PYTHON_VENV) ? PYTHON_VENV : PYTHON_FALLBACK;
    args = [BACKEND_SCRIPT];
  }
  for (const x of extensions) args.push('--extension', x.dir);
  console.log(`Starting backend: ${cmd} ${args.join(' ')}`);

  const startedAt = Date.now();   // its uptime decides what an exit counts as
  let spawnError = null;          // 'ENOENT' …: it never ran ('error' comes before 'close')
  try {
    pythonProcess = spawn(cmd, args, {
      cwd: ROOT_DIR,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', NOTYPE_VERSION: app.getVersion() },
    });
  } catch (err) {
    // Node only reports ENOENT, EACCES and a few more as 'error' below;
    // the rest it throws, among them EPERM and UNKNOWN, which is what a
    // backend.exe blocked by a virus scanner or an app control policy gives.
    // Uncaught, that ended the startup (no hotkeys, tray on "loading") or,
    // from a restart, the main process. Now it is a failed start like ENOENT.
    console.error('Backend spawn error:', err);
    pythonProcess = null;
    setImmediate(() => backendEnded(null, startedAt, err.code || 'UNKNOWN'));
    return;
  }
  // Writing to a backend that just died fails asynchronously (EPIPE); without
  // a listener that 'error' would be an uncaught exception in the main process.
  pythonProcess.stdin.on('error', (err) => {
    console.error('Backend stdin error:', err.code || err.message);
  });

  let buffer = '';
  // Decode as a stream: a chunk can end in the middle of a multi-byte
  // character (umlauts), which per-chunk toString() turns into U+FFFD.
  pythonProcess.stdout.setEncoding('utf8');
  pythonProcess.stdout.on('data', (data) => {
    buffer += data;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (line.trim()) handlePythonMessage(line.trim());
    }
  });

  pythonProcess.stderr.on('data', (data) => {
    console.error('Python:', data.toString().trim());
  });

  pythonProcess.on('close', (code) => backendEnded(code, startedAt, spawnError));

  pythonProcess.on('error', (err) => {
    console.error('Backend spawn error:', err);
    // Only a start that failed (not e.g. a kill that failed later on).
    if (String(err.syscall || '').startsWith('spawn')) spawnError = err.code || 'UNKNOWN';
  });

  // Reset the breaker once the backend has run cleanly for 30s – a transient
  // one-off crash shouldn't count toward the give-up threshold forever. One
  // that is still starting (hangs until the watchdog ends it) hasn't run.
  backendUptimeTimer = setTimeout(() => {
    if (pythonProcess && backendStarted) { consecutiveFastCrashes = 0; crashToastShown = false; }
  }, 30_000);

  pythonStartCount++;
}

// The backend ended, or never started (`spawnError`, then `code` is the
// negative errno or null): restart it, or give up after a crash loop.
function backendEnded(code, startedAt, spawnError) {
  console.log(`Python exited (code ${code})`);
  pythonProcess = null;
  unconfirmedSaves = [];   // the next one reads them from the file
  modelLoaded = false;
  modelFailure = null;   // a new backend loads again
  rescueRunning = null;
  if (backendUptimeTimer) { clearTimeout(backendUptimeTimer); backendUptimeTimer = null; }

  // If we asked it to quit, don't relaunch.
  if (quitRequested) return;

  askExtensions('backendEnded');

  // If any recording was in flight, reset the state machine so the hotkey
  // doesn't end up locked.
  if (isRecording || isTranscribing) finishTranscription();

  // ── Circuit breaker ──
  // A deterministic native crash (e.g. a CUDA/ctranslate2 segfault from a
  // GPU driver reset) would otherwise respawn forever, and EACH respawn
  // re-initialises a fresh CUDA context that prevents a wedged driver from
  // settling. Count backends that die within 10 s of their start, or before
  // they said backend_ready (one that hangs while starting ends by the
  // watchdog, a minute or two later); after 5 in a row, STOP and require a
  // manual restart. A single watchdog-kill of a running backend (uptime
  // >65s) resets the counter, so it's never mistaken for a crash loop
  // (lib/backend-breaker.js).
  const breaker = afterExit(consecutiveFastCrashes, Date.now() - startedAt, backendStarted);
  consecutiveFastCrashes = breaker.fastCrashes;

  if (breaker.giveUp) {
    backendGaveUp = true;
    console.error('Backend crash-looping – giving up auto-restart');
    // Not "loading" for good: tray, settings and hotkey say it, and "Try
    // again" starts the backend once more (retryModelLoad). A missing or
    // blocked backend.exe or DLL, or a processor without AVX, is worded
    // as such instead of the generic code: 'backend'.
    const failure = backendFailure(code, spawnError);
    // Always a toast here: the crash toast of the first crash (which
    // blocked this one before) promised a restart that is not coming.
    if (failure.code === 'backend') showToast(trayT().backendDead, 'error', null, 'restart');
    crashToastShown = true;
    setModelFailed(failure, { toast: failure.code !== 'backend' });
    return;  // require manual restart – stop hammering the GPU
  }

  // The next backend loads the model again: until it says how that went,
  // tray and windows show loading, not the last "ready" or failure.
  showModelLoading();

  // Exponential backoff for fast crashes: 2s, 4s, 8s, 16s; else 2s.
  const delay = breaker.delay;
  if (!crashToastShown) {
    showToast(trayT().backendCrashed, 'error');
    crashToastShown = true;
  }
  console.log(`Restarting backend in ${delay} ms (fast-crash streak ${consecutiveFastCrashes})`);
  backendRestartTimer = setTimeout(() => {
    backendRestartTimer = null;
    if (!quitRequested && !backendGaveUp) startPython();
  }, delay);
}

// The backend once more, by hand: after it gave up, or before its back-off
// is over (a model change in the settings). The breaker starts over.
function restartBackend() {
  // A start after a failure that works gets its "ready" toast (the
  // backend's default model when none is saved).
  if (modelFailure && !pendingModelSwitch) pendingModelSwitch = config.model_size || 'small';
  consecutiveFastCrashes = 0;
  crashToastShown = false;
  backendGaveUp = false;
  showModelLoading();
  startPython();
}

// ── IPC Watchdog ────────────────────────────────────────────────────
// If the backend stops responding (frozen Whisper call, IPC pipe stuck) we'd
// otherwise sit there with an unusable hotkey. Every minute we send a ping and
// expect a pong back within 5 s. Two missed pings = kill + auto-restart.
let lastPongTs = Date.now();
let missedPings = 0;
function startBackendWatchdog() {
  setInterval(() => {
    if (!pythonProcess || quitRequested) return;

    const sinceLastPong = Date.now() - lastPongTs;
    if (sinceLastPong > 65_000) {
      missedPings++;
      console.error(`Backend missed ping (#${missedPings}, ${sinceLastPong}ms since last pong)`);
      if (missedPings >= 2) {
        console.error('Backend wedged – killing for auto-restart');
        try { pythonProcess.kill('SIGKILL'); } catch (_) {}
        missedPings = 0;
        // pythonProcess.on('close', ...) will trigger the restart.
        return;
      }
    }
    try { sendToPython('ping'); } catch (_) {}
  }, 60_000);
}

function sendToPython(command, data = null) {
  if (!pythonProcess || !pythonProcess.stdin.writable) return;
  const msg = { command };
  if (data) msg.data = data;
  try {
    pythonProcess.stdin.write(JSON.stringify(msg) + '\n');
  } catch (e) {
    console.error('Failed to send to Python:', e);
  }
}

// Parsing and handling are kept apart so that neither a stray non-JSON line
// nor a bug in a handler ends up writing the line, and with it dictated text,
// to the log. Only the message type and the error are logged.
function handlePythonMessage(line) {
  const msg = parseBackendLine(line);
  if (msg.error) {
    console.log(`Backend output ignored: ${msg.error}`);
    return;
  }
  const { type, data } = msg;
  try {
    // Any reply – including arbitrary status updates – is proof the backend
    // is alive. Reset the watchdog counters whenever we hear from it.
    lastPongTs = Date.now();
    missedPings = 0;

    switch (type) {
      case 'backend_ready':
        console.log('✓ Python backend ready');
        backendStarted = true;
        sendToPython('get_config');
        askExtensions('backendReady');
        break;

      case 'pong':
        // Heartbeat reply – nothing else to do, lastPongTs already updated above.
        break;

      case 'hotkey_watch':
        // Backend couldn't map the hotkey → keep the short timer fallback.
        holdReleaseViaBackend = !!(data && data.ok);
        break;

      case 'hotkey_released':
        if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
        if (isRecording && (config.mode || 'hold_to_speak') === 'hold_to_speak') stopRecording();
        break;

      case 'hotkey_up':
        // Let go after the stop button in the overlay.
        stoppedByClick = false;
        hotkeyQuietUntil = 0;
        break;

      case 'escape_pressed':
        // Esc (swallowed by the backend's keyboard hook) during a dictation.
        if (isRecording) cancelRecording();
        else if (isTranscribing) {
          // The backend skips the insertion and answers with a cancelled
          // transcription_done; the overlay can go right away.
          if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('recording-cancelled');
          hideOverlay();
        }
        break;

      case 'attachment_added':
        // A copy that goes along with the dictation (AI context) → overlay chip.
        if (!data || !(isRecording || isTranscribing)) break;
        attachments.push(data);
        if (overlayReady && overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('attachment', data);
        break;

      case 'mic_fallback': {
        const [micTitle, micSub] = trayT().micFallback;
        showToast([micTitle.replace('{name}', (data && data.name) || ''), micSub], 'warning', null, 'settings:system');
        break;
      }

      case 'amplitude':
        if (data && overlayWin && !overlayWin.isDestroyed()) {
          overlayWin.webContents.send('amplitude', data.value, data.bands || null);
        }
        break;

      case 'recording_started':
        // The overlay is up since the hotkey, now it may say "listening". Not
        // when the user has already stopped again meanwhile.
        if (!isRecording) break;
        recordingLive = true;
        if (overlayReady && overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('recording-live');
        sendToOnboarding('recording-started');
        updateTray('recording');
        break;

      case 'auto_stop':
        // Nobody spoke for minutes, or it has been running for an hour.
        stopRecording({ auto: (data && data.reason) || 'quiet' });
        break;

      case 'transcribing':
        isTranscribing = true;
        armPipelineGuard();
        updateTray('processing');
        break;

      case 'transcribe_status':
        // Something slow is going on (long audio, a slow processor, the engine
        // restarting): the overlay says what, and the guard knows it's alive.
        if (!isTranscribing) break;
        armPipelineGuard();
        if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('transcribe-status', data);
        break;

      case 'transcription_failed':
        // All tries failed. The audio is safe, if there was a copy of it.
        finishTranscription();
        sendToOnboarding('transcription-done', { text: '', empty: true, failed: true });
        if (data && data.saved) {
          rescueOffered.add(data.saved);
          showToast(trayT().transcribeFailedSaved, 'error', null, `rescue:${data.saved}`);
        } else {
          showToast(trayT().transcribeFailed, 'error');
        }
        break;

      case 'engine_fallback':
        // Not enough graphics memory is no GPU that stopped answering.
        showToast(data && data.code === 'memory' ? trayT().gpuFallbackMemory : trayT().gpuFallback, 'warning');
        break;

      case 'rescue_available':
        rescueItems = (data && data.items) || [];
        rescueDir = (data && data.dir) || '';
        if (data && data.startup) rescueOfferPending = true;
        updateTray(trayStatus);
        break;

      case 'rescue_done': {
        rescueRunning = null;
        const status = trayStatus;
        if (data && data.text) {
          addToHistory(data.text);
          trackStats(data.text);
          showToast(trayT().rescueDone, 'warning');
        } else {
          showToast(trayT().rescueEmpty, 'warning');
        }
        updateTray(status);
        break;
      }

      case 'rescue_failed':
        rescueRunning = null;
        showToast(trayT().rescueFailed, 'error', null, data && data.id ? `rescue:${data.id}` : null);
        updateTray(trayStatus);
        break;

      case 'preview':
        // Rolling live transcript while recording – overlay caption only.
        if (data && overlayWin && !overlayWin.isDestroyed() && isRecording) {
          overlayWin.webContents.send('preview-text', data.text);
        }
        break;

      case 'dictionary_suggestions':
        if (config.learn_corrections !== false) showSuggestion(data && data.items);
        break;

      case 'transcription_done':
        // `clipboard`: the user moved on to another window meanwhile, so the
        // text wasn't pasted. No "inserted" on the overlay then.
        if (data && data.taken !== undefined) {
          // An extension did something with the words instead of typing them:
          // the overlay says what, the words stay in the history.
          finishAgent({ ok: true, message: data.taken });
          addToHistory(data.text, data.language);
          trackStats(data.text, data.language);
          break;
        }
        finishTranscription(!!(data && data.text && !data.empty && !data.clipboard), data && data.text);
        sendToOnboarding('transcription-done', data || {});
        if (data && data.command) {
          // Command mode: the result is LLM output, not a dictation – it
          // stays out of the history (that's for learning recognition errors).
          if (data.auto) showToast([autoStopTitle(data.auto), trayT().autoStopCommand], 'warning');
          else if (data.reason === 'command_no_llm') showToast(trayT().commandNoLlm, 'warning', null, 'settings:cleanup');
          else if (data.reason === 'command_failed') showToast(trayT().commandFailed, 'error');
          else if (data.reason === 'too_short') showToast(trayT().tooShort, 'warning');
        } else if (data && data.text && !data.empty) {
          addToHistory(data.text, data.language);
          trackStats(data.text, data.language);
          // Success popup is opt-in – the inserted text IS the feedback.
          // Warnings and errors always show.
          if (data.auto) {
            showToast([autoStopTitle(data.auto), trayT().autoStopText], 'warning');
          } else if (data.clipboard) {
            showToast(trayT().clipboardMoved, 'warning');
          } else if (config.success_toast === true) {
            // Human stats: how long from key-release to inserted text, and
            // whether the AI cleanup ran. (beam/compute live in the log.)
            showToast(data.text, 'success', {
              latency_s: recordStopTs ? Math.max(0, (Date.now() - recordStopTs) / 1000) : null,
              engine: data.cleanup || null,
            });
          }
        } else if (data && data.auto) {
          showToast([autoStopTitle(data.auto), trayT().autoStopEmpty], 'warning');
        } else if (data && data.reason === 'too_short') {
          showToast(trayT().tooShort, 'warning');
        }
        break;

      case 'agent_sending':
        // Agent hotkey: transcribed, now on its way to the URL. Nothing gets
        // pasted, so the hotkeys can come back already.
        if (!(isTranscribing && agentActive)) break;
        registerHotkeys();
        if (overlayWin && !overlayWin.isDestroyed()) {
          const text = config.live_preview_enabled !== false && data && data.text ? String(data.text) : '';
          overlayWin.webContents.send('agent-sending', { text });
        }
        break;

      case 'agent_result':
        if (data && data.test) {
          if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('agent-test-result', data);
        } else if (isTranscribing && agentActive) {
          finishAgent(data || {});
        } else {
          console.log('Agent answer without a running dictation, dropped');
        }
        break;

      case 'recording_paused':
        isPaused = true;
        if (overlayWin && !overlayWin.isDestroyed()) {
          overlayWin.webContents.send('recording-paused');
        }
        updateTray('paused');
        break;

      case 'recording_resumed':
        isPaused = false;
        if (overlayWin && !overlayWin.isDestroyed()) {
          overlayWin.webContents.send('recording-resumed');
        }
        updateTray('recording');
        break;

      case 'model_loading':
        // A (re)load started: whatever failed before is being tried again,
        // and a success after a failure gets its "ready" toast.
        if (modelFailure && !pendingModelSwitch) pendingModelSwitch = (data && data.model) || config.model_size;
        showModelLoading(data || {});
        break;

      case 'model_failed':
        setModelFailed(data);
        break;

      case 'model_ready':
        modelLoaded = true;
        modelInfo = data;
        const recovered = !!modelFailure;
        modelFailure = null;
        console.log(`✓ Model: ${data.model} on ${data.device}`);
        // The engine may have been replaced in the middle of a dictation.
        updateTray(isRecording || isTranscribing ? trayStatus : 'ready');
        const rescueOffer = offerRescue();
        if (pendingModelSwitch || recovered) {
          showToast(trayT().modelReady.replace('{model}', modelLabel(data.model)), 'success');
          pendingModelSwitch = null;
        } else if (!bootReadyToastShown && !rescueOffer) {
          // Once per launch – answers "is it ready yet?" on slower machines.
          const dev = String(data.device || '').split(' (')[0];
          showToast(JUST_UPDATED
            ? trayT().bootUpdated.replace('{v}', app.getVersion())
            : trayT().bootReady.replace('{model}', modelLabel(data.model)).replace('{device}', dev), 'success');
        }
        bootReadyToastShown = true;
        if (settingsWin && !settingsWin.isDestroyed()) {
          settingsWin.webContents.send('model-ready', data);
        }
        sendToOnboarding('model-ready', data);
        break;

      case 'config':
        // If the backend's hotkey/mode differ from what we registered at boot, re-register.
        {
          const prevKeys = hotkeySignature(config);
          config = withUnconfirmed(data);
          if (normalizeOverlayConfig()) writeConfigToDisk();
          if (hotkeySignature(config) !== prevKeys) registerHotkeys();
        }
        sendConfigToSettings();
        pushMainState(mainConfig());
        break;

      case 'config_saved':
        {
          const prevKeys = hotkeySignature(config);
          unconfirmedSaves.shift();
          config = withUnconfirmed(data);
          normalizeOverlayConfig();
          // Only when they differ: another one may just be pressed in the
          // settings, and that has the hotkeys switched off (hotkey-capture).
          if (hotkeySignature(config) !== prevKeys) registerHotkeys();
        }
        pushMainState(mainConfig());
        break;

      case 'status':
        console.log('Status:', data && data.message);
        sendToOnboarding('status', data && data.message);
        break;

      case 'devices':
        if (settingsWin && !settingsWin.isDestroyed()) {
          settingsWin.webContents.send('devices', data.devices);
        }
        sendToOnboarding('devices', data.devices);
        break;

      case 'models':
        // Catalog + downloaded state + hardware for the model cards.
        if (settingsWin && !settingsWin.isDestroyed()) {
          settingsWin.webContents.send('models', data);
        }
        sendToOnboarding('models', data);
        break;

      case 'ollama_status':
        if (settingsWin && !settingsWin.isDestroyed()) {
          settingsWin.webContents.send('ollama-status', data);
        }
        break;

      case 'ollama_progress':
        if (settingsWin && !settingsWin.isDestroyed()) {
          settingsWin.webContents.send('ollama-progress', data);
        }
        break;

      case 'error': {
        const message = String((data && data.message) || '');
        console.error('Backend error:', message);
        // A model that won't load says nothing about the running dictation:
        // the engine tries again for it and reports how that ended. Normally
        // model_failed came right before and said it all; a backend that
        // only sends this still gets the failure state.
        if (/^Model load failed/.test(message)) {
          if (!modelFailure) setModelFailed({ message: message.replace(/^Model load failed:\s*/, '') });
          break;
        }
        // CRITICAL: if an error arrives while we were mid-transcription,
        // restore the state machine so the hotkey works again. Without this
        // a single transcription error locks the app dead.
        if (isRecording || isTranscribing) finishTranscription();
        showBackendError(message);
        break;
      }

      case 'extensions_failed':
        for (const id of data.ids || []) extensionsBroken.add(id);
        showToast(trayT().extensionFailed, 'warning', null, 'settings:extensions');
        break;

      default:
        askExtension(extensions.find((x) => String(type).startsWith(x.manifest.prefix)), 'message', type, data || {});
    }
  } catch (e) {
    console.error(`Handling backend message '${type}' failed:`, e && e.message);
  }
}

// ── Overlay Window ──
// Each visual style has its own size and on-screen anchor. Anchors are
// computed per-display so multi-monitor setups work.
// Every style can sit at the bottom, top or center of the screen
// (config.overlay_position). `bottom`/`top` are the per-style margins from
// that screen edge. All styles render the live transcript themselves; each
// window carries transparent padding so glows fade out inside it instead of
// being clipped into a hard rectangle (sizes match the fixed layouts in
// overlay.html).
const OVERLAY_STYLES = overlayLook.STYLES;
const DEFAULT_OVERLAY_STYLE = 'pill';
const OVERLAY_POSITIONS = ['bottom', 'top', 'center'];
// Room for the AI context chips: above the shape, below it when the overlay
// sits at the top. The shape itself keeps its place on screen.
const CHIP_STRIP = 40;
const OVERLAY_ACCENTS = ['mint', 'mono', 'aurora', 'blue', 'violet', 'red', 'amber', 'custom'];
// Retired style ids → [successor, position]. Pre-2.6 the AMOLED placement was
// baked into the id; 2.7 replaced the classic visualizers (and dropped the Orb);
// in 3.1 the light Sage style became Line, which exists in both worlds. "pulse"
// is one of the old ones: the Pulse Line of today is `pulseline`.
const LEGACY_OVERLAY_STYLES = {
  sage:          ['line', null],
  amoled_top:    ['amoled', 'top'],
  amoled_bottom: ['amoled', 'bottom'],
  amoled_center: ['amoled', 'center'],
  amoled_card:   ['amoled', null],
  wave:          ['amoled', null],
  wave_classic:  ['amoled', null],
  ribbon:        ['amoled', null],
  particles:     ['amoled', null],
  spectrum:      ['amoled', null],
  aurora:        ['halo', null],
  pulse:         ['halo', null],
  orb:           ['halo', null],
};

// Map legacy style ids onto style + position and fill defaults.
// Returns true when something changed (caller persists).
function normalizeOverlayConfig() {
  let changed = false;
  const legacy = LEGACY_OVERLAY_STYLES[config.overlay_style];
  if (legacy) {
    config.overlay_style = legacy[0];
    if (legacy[1] && !OVERLAY_POSITIONS.includes(config.overlay_position)) config.overlay_position = legacy[1];
    changed = true;
  }
  if (!OVERLAY_STYLES[config.overlay_style]) {
    config.overlay_style = DEFAULT_OVERLAY_STYLE;
    changed = true;
  }
  // The light design was called Sage and then Petrol; it is Frosted Light now,
  // stored as 'light' all along. A name in the file from elsewhere counts too.
  const theme = { petrol: 'light', sage: 'light', frosted: 'light', amoled: 'dark', auto: 'system' }[config.overlay_theme];
  if (theme) { config.overlay_theme = theme; changed = true; }
  if (!OVERLAY_POSITIONS.includes(config.overlay_position)) {
    config.overlay_position = 'bottom';
    changed = true;
  }
  if (!OVERLAY_ACCENTS.includes(config.overlay_accent)) {
    config.overlay_accent = 'mint';
    changed = true;
  }
  for (const [key, ok, fallback] of [
    ['overlay_color', overlayLook.isColor(config.overlay_color), overlayLook.DEFAULT_COLOR],
    ['overlay_size', Object.hasOwn(overlayLook.SIZES, config.overlay_size), 'normal'],
    ['overlay_radio_case', overlayLook.RADIO_CASES.includes(config.overlay_radio_case), 'auto'],
  ]) {
    if (!ok) { config[key] = fallback; changed = true; }
  }
  return changed;
}

// Window size and margins of a style at the user's size; the page scales
// itself by the same factor.
function getStyleConfig(name) {
  const s = OVERLAY_STYLES[name] || OVERLAY_STYLES[DEFAULT_OVERLAY_STYLE], k = overlayLook.sizeOf(config.overlay_size);
  return {
    w: Math.ceil(s.w * k), h: Math.ceil(s.h * k), bottom: Math.round(s.bottom * k), top: Math.round(s.top * k),
    right: s.right === undefined ? null : Math.round(s.right * k),   // null: centered
  };
}

// Apply the right size + anchor for the current overlay style.
function applyOverlayBounds() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const s = getStyleConfig(config.overlay_style);

  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const { x, y, width, height } = display.workArea;
  const strip = chipStrip();

  overlayWin.setBounds({ width: s.w, height: s.h + strip, x: 0, y: 0 });

  const posX = s.right === null ? x + Math.round((width - s.w) / 2) : x + width - s.w - s.right;
  let posY;
  switch (config.overlay_position) {
    case 'top':    posY = y + s.top; break;
    case 'center': posY = y + Math.round((height - s.h) / 2) - strip; break;
    case 'bottom':
    default:       posY = y + height - s.h - strip - s.bottom; break;
  }
  overlayWin.setPosition(posX, posY);
}

function chipStrip() {
  return config.ai_context !== false ? Math.ceil(CHIP_STRIP * overlayLook.sizeOf(config.overlay_size)) : 0;
}

// Clicks go through the overlay. While the Dynamic Pill records, Windows also
// tells the page where the pointer is, and on its stop button the window takes
// the click (it still never takes the focus: the text goes where it went before).
function overlayMouse(mode) {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  if (mode === 'take') overlayWin.setIgnoreMouseEvents(false);
  else overlayWin.setIgnoreMouseEvents(true, { forward: mode === 'watch' });
}
const overlayHasButton = () => config.overlay_style === 'pill';

function createOverlay() {
  const initial = getStyleConfig(config.overlay_style);
  overlayWin = new BrowserWindow({
    width: initial.w,
    height: initial.h + chipStrip(),
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    type: 'toolbar',  // No taskbar entry
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  overlayReady = false;
  overlayMouse('through');
  overlayWin.loadFile(path.join(__dirname, 'overlay.html'));
  overlayWin.webContents.once('did-finish-load', () => { overlayReady = true; });

  overlayWin.on('closed', () => {
    overlayWin = null;
    overlayReady = false;
  });
}

// Push the current style/theme + recording-started to the overlay. If the
// renderer isn't loaded yet (freshly recreated window), wait for did-finish-load
// so the IPC messages are never dropped. `agentHint`: show that agent result
// instead of starting a recording (agent hotkey without a URL).
function pushOverlayState(agentHint = null) {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const styleName = OVERLAY_STYLES[config.overlay_style] ? config.overlay_style : DEFAULT_OVERLAY_STYLE;
  const send = () => {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    overlayWin.webContents.send('preview-enabled', config.live_preview_enabled !== false);
    overlayWin.webContents.send('app-lang', config.app_language || 'de');
    overlayWin.webContents.send('set-style', styleName, {
      accent: config.overlay_accent || 'mint',
      color: config.overlay_color,
      size: config.overlay_size,
      radio: config.overlay_radio_case,
      position: config.overlay_position || 'bottom',
      sounds: config.overlay_sounds !== false,
      strip: chipStrip() > 0,
    });
    overlayWin.webContents.send('set-theme', currentTheme(), currentGas());
    if (agentHint) { overlayWin.webContents.send('agent-result', agentHint); return; }
    overlayWin.webContents.send('recording-started', { command: commandActive, agent: agentActive, live: recordingLive });
    // Released before the window had loaded: that message went nowhere, and
    // the overlay would say "listening" for the whole transcription.
    if (isTranscribing) overlayWin.webContents.send('recording-stopped');
    // Copies that came in before the window had loaded (look-back at start).
    for (const a of attachments) overlayWin.webContents.send('attachment', a);
  };
  if (overlayReady) send();
  else overlayWin.webContents.once('did-finish-load', send);
}

let overlayHideTimer = null;
let overlayHoldTimer = null;

function showOverlay(agentHint = null) {
  if (overlayIdleTimer) { clearTimeout(overlayIdleTimer); overlayIdleTimer = null; }
  if (overlayHideTimer) { clearTimeout(overlayHideTimer); overlayHideTimer = null; }
  clearTimeout(overlayHoldTimer);
  if (!overlayWin || overlayWin.isDestroyed()) createOverlay();
  applyOverlayBounds();
  overlayWin.showInactive();
  overlayMouse(overlayHasButton() && isRecording ? 'watch' : 'through');
  pushOverlayState(agentHint);
}

// Leaves the overlay up for a moment to read. A dictation that starts
// meanwhile takes it over, see showOverlay().
function hideOverlayIn(ms) {
  clearTimeout(overlayHoldTimer);
  overlayHoldTimer = setTimeout(() => { if (!isRecording) hideOverlay(); }, ms);
}

function hideOverlay() {
  clearTimeout(overlayHoldTimer);
  if (overlayWin && !overlayWin.isDestroyed()) {
    // Short fade-out in the renderer before the window disappears – a hard
    // hide reads as a glitch next to the animated entry.
    if (overlayHideTimer) clearTimeout(overlayHideTimer);
    if (overlayWin.isVisible()) {
      try { overlayWin.webContents.send('overlay-leaving'); } catch (_) {}
      overlayHideTimer = setTimeout(() => {
        overlayHideTimer = null;
        if (overlayWin && !overlayWin.isDestroyed() && !isRecording) overlayWin.hide();
      }, 230);
    }
    // Destroy the transparent always-on-top surface after a long idle period
    // so it isn't kept alive for the whole session. Recreated lazily on next
    // record. (Hidden cost is already ~0 thanks to the document.hidden gate;
    // this just frees the compositor surface during extended non-use.)
    if (overlayIdleTimer) clearTimeout(overlayIdleTimer);
    overlayIdleTimer = setTimeout(() => {
      overlayIdleTimer = null;
      if (overlayWin && !overlayWin.isDestroyed() && !overlayWin.isVisible()) {
        overlayWin.destroy();
        overlayWin = null;
        overlayReady = false;
      }
    }, OVERLAY_IDLE_MS);
  }
}

// ── Hotkey Handling ──
function configHotkeyToElectron(hotkey) {
  if (!hotkey) return 'CmdOrCtrl+Shift+Space';
  return hotkey
    .replace(/\bctrl\b/gi, 'CmdOrCtrl')
    .replace(/\balt\b/gi, 'Alt')
    .replace(/\bshift\b/gi, 'Shift')
    .replace(/\bspace\b/gi, 'Space')
    .replace(/\benter\b/gi, 'Return')
    .replace(/\btab\b/gi, 'Tab')
    .replace(/\bdelete\b/gi, 'Delete')
    .replace(/\bescape\b/gi, 'Escape')
    .replace(/\bbackspace\b/gi, 'Backspace')
    .replace(/\bless\b/gi, '<')
    .split('+')
    .map(p => p.length === 1 ? p.toUpperCase() : p)
    .join('+');
}

// Everything registerHotkeys() depends on: re-register when it changes.
function hotkeySignature(cfg) {
  return [cfg.hotkey, cfg.mode, cfg.command_enabled, cfg.command_hotkey,
          cfg.agent_enabled, cfg.agent_hotkey].join('|');
}

// Same keys in any order ("Alt+Shift+X" = "Shift+Alt+X").
function sameAccelerator(a, b) {
  const norm = (k) => String(k || '').toLowerCase().split('+').sort().join('+');
  return norm(a) === norm(b);
}

// What the running recording is for: 'dictate', 'command' or 'agent'.
function activeKind() {
  return commandActive ? 'command' : agentActive ? 'agent' : 'dictate';
}

let holdTimer = null;  // Timer for hold-to-speak release detection

// When another program has the dictation hotkey, NoType listens to this one.
const FALLBACK_HOTKEY = 'ctrl+shift+space';
let dictateKeys = '';                // what the dictation listens to right now

// The keys that start a dictation, for the tray and the main window. Until
// they are registered: the ones that are set.
function dictateHotkey() { return dictateKeys || config.hotkey || FALLBACK_HOTKEY; }
function dictateLabel() { return keycaps.keys(dictateHotkey(), appLang()).join('+'); }
let hotkeysTold = new Set();         // one toast per hotkey that is taken

function hotkeyTaken(keys, { fallback = false, invalid = false } = {}) {
  console.error(`✗ Hotkey is ${invalid ? 'not one Windows knows' : 'taken by another program'}: ${keys}`);
  if (hotkeysTold.has(keys)) return;
  hotkeysTold.add(keys);
  const T = trayT();
  const [taken, sub, subFallback] = T.hotkeyTaken;
  const title = invalid ? T.hotkeyInvalid[0] : taken;
  showToast([title.replace('{keys}', keycaps.keys(keys, appLang()).join('+')), fallback ? subFallback : invalid ? T.hotkeyInvalid[1] : sub], 'warning', null, 'settings:general');
}

function keysOf(kind) {
  return kind === 'command' ? config.command_hotkey : kind === 'agent' ? config.agent_hotkey : dictateKeys;
}

// One handler for every hotkey: dictation, command mode and the agent
// hotkey (the text goes to a URL instead of being typed).
function onHotkey(kind) {
  const mode = config.mode || 'hold_to_speak';
  const keys = keysOf(kind);
  if (mode === 'hold_to_speak') {
    // Cancelled with Esc while the hotkey is still held: its key repeats
    // must not start a new recording. Every repeat extends the quiet time,
    // so it ends shortly after the keys are let go.
    if (Date.now() < hotkeyQuietUntil) {
      hotkeyQuietUntil = Date.now() + 700;
      return;
    }
    // Hold-to-speak: globalShortcut fires repeatedly while held.
    // Start recording on first fire, reset release-detection timer each fire.
    if (!isRecording && !isTranscribing) {
      startRecording({ kind });
      // Precise release: the backend polls the hotkey's virtual keys
      // (GetAsyncKeyState, ~15 ms) and sends 'hotkey_released'.
      // globalShortcut has no key-up event – the old 350 ms-after-last-
      // repeat timer added 350 ms to every dictation and, when the key
      // was held shorter than the OS repeat delay (~500 ms), fired before
      // the first repeat and cut the recording off mid-word.
      if (isRecording) sendToPython('watch_hotkey_release', { hotkey: keys });
    }
    // The other hotkeys' repeats must not keep this recording alive.
    if (isRecording && activeKind() !== kind) return;
    // Timer is now only a fallback (hotkey not mappable by the backend):
    // long enough that it can't fire before OS key-repeat kicks in.
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
      holdTimer = null;
      if (isRecording) stopRecording();
    }, holdReleaseViaBackend ? 1200 : 350);
  } else {
    // Press-to-speak: toggle
    if (!isRecording) {
      startRecording({ kind });
    } else {
      stopRecording();
    }
  }
}

// 'ok', 'taken' by another program, or 'invalid': register() throws on an
// accelerator Electron can't parse.
function grabHotkey(accelerator, kind) {
  try {
    return globalShortcut.register(accelerator, () => onHotkey(kind)) ? 'ok' : 'taken';
  } catch (e) {
    console.error(`Hotkey registration error (${accelerator}):`, e.message);
    return 'invalid';
  }
}

function registerHotkeys() {
  const before = dictateKeys;
  globalShortcut.unregisterAll();
  if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }

  let hotkey = configHotkeyToElectron(config.hotkey);
  const mode = config.mode || 'hold_to_speak';
  console.log(`Registering hotkey: ${hotkey} (mode: ${mode})`);

  dictateKeys = config.hotkey || FALLBACK_HOTKEY;
  const got = grabHotkey(hotkey, 'dictate');
  if (got === 'ok') {
    hotkeysTold.delete(dictateKeys);
    console.log(`✓ Hotkey registered: ${hotkey} (${mode})`);
  } else {
    const wanted = dictateKeys;
    dictateKeys = FALLBACK_HOTKEY;
    hotkey = configHotkeyToElectron(FALLBACK_HOTKEY);
    hotkeyTaken(wanted, { fallback: grabHotkey(hotkey, 'dictate') === 'ok', invalid: got === 'invalid' });
  }

  // Command mode: select text, hold the second hotkey, speak an instruction.
  // Agent hotkey (off by default): the dictation goes to a URL instead.
  const more = [];
  if (config.command_enabled !== false && config.command_hotkey) more.push(['command', config.command_hotkey]);
  if (config.agent_enabled === true && config.agent_hotkey) more.push(['agent', config.agent_hotkey]);
  const used = [hotkey];
  for (const [kind, keys] of more) {
    const accelerator = configHotkeyToElectron(keys);
    if (used.some((k) => sameAccelerator(k, accelerator))) {
      console.error(`✗ Hotkey for ${kind} equals another one (${accelerator}), skipped`);
      continue;
    }
    used.push(accelerator);
    const state = grabHotkey(accelerator, kind);
    if (state === 'ok') {
      hotkeysTold.delete(keys);
      console.log(`✓ Hotkey for ${kind} registered: ${accelerator}`);
    } else {
      hotkeyTaken(keys, { invalid: state === 'invalid' });
    }
  }

  if (dictateKeys !== before) {
    updateTray(trayStatus);
    pushMainState({ hotkey: dictateHotkey() });
  }
}

function startRecording({ kind = 'dictate' } = {}) {
  if (isTranscribing) {
    // Previous dictation is still being transcribed. The press is ignored,
    // but not silently: a low blip + nudge on the (still visible) overlay.
    // Throttled – in hold mode the OS key-repeat calls this ~30×/s.
    const now = Date.now();
    if (now - lastBusyTs > 700 && overlayWin && !overlayWin.isDestroyed()) {
      lastBusyTs = now;
      overlayWin.webContents.send('busy');
    }
    return;
  }
  if (isRecording) return;     // Already recording – ignore re-trigger
  // Agent hotkey without a URL: say so instead of recording for nothing.
  if (kind === 'agent' && !String(config.agent_url || '').trim()) {
    showAgentHint();
    return;
  }
  if (!modelLoaded) {
    // One toast per press: hold mode repeats the hotkey ~30×/s, and every
    // repeat extends the quiet time. Failed is not "still loading": then
    // the toast says why and where to fix it.
    const now = Date.now();
    if (now >= modelHintUntil) {
      if (modelFailure) showModelFailure();
      else showToast(trayT().modelNotReady, 'warning');
    }
    modelHintUntil = now + 700;
    return;
  }
  isRecording = true;
  recordingLive = false;
  commandActive = kind === 'command';
  agentActive = kind === 'agent';
  attachments = [];
  closeSuggestion();  // a new dictation supersedes it (and the overlay sits there)
  isPaused = false;
  showOverlay();
  // Command mode works on the selection; the AI context stays out of it
  // (and out of the agent hotkey, which only sends app and window title).
  sendToPython('start_recording', commandActive ? { command: true } : agentActive ? { agent: true } : undefined);
  updateTray('recording');
}

// `auto`: not the user stopped it but NoType, and why ('quiet', 'long',
// 'suspend'). The backend then keeps the text instead of typing it.
function stopRecording({ auto = '' } = {}) {
  if (!isRecording) return;    // Nothing to stop
  isRecording = false;
  isPaused = false;
  isTranscribing = true;  // Prevent re-trigger during transcription
  overlayMouse('through');
  // The overlay stays up in a "processing" state until the final pass is
  // done (finishTranscription hides it) – the flow reads record → process →
  // inserted instead of the indicator vanishing on key-release.
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.webContents.send('recording-stopped');
  }
  sendToOnboarding('recording-stopped');
  // Unregister hotkeys during paste to prevent Ctrl+V from triggering
  globalShortcut.unregisterAll();
  recordStopTs = Date.now();
  if (agentActive) sendToPython('stop_agent', { version: app.getVersion(), auto });
  else sendToPython(commandActive ? 'stop_command' : 'stop_recording', auto ? { auto } : undefined);
  updateTray('processing');
  armPipelineGuard();
}

// How long a transcription takes is no failure: on a processor, minutes of
// audio take minutes, and the backend reports about once a second meanwhile.
// Only silence counts. The longest quiet stretch in a healthy pipeline is an
// answer from the local AI or the agent URL (under a minute). Killing the
// backend is safe, the next one finds the audio on disk and offers it.
const PIPELINE_SILENCE_MS = 180_000;
let pipelineGuard = null;
function armPipelineGuard() {
  if (pipelineGuard) clearTimeout(pipelineGuard);
  pipelineGuard = setTimeout(() => {
    pipelineGuard = null;
    if (!isTranscribing) return;
    console.error('Backend silent during a dictation – restarting it');
    if (pythonProcess) {
      try { pythonProcess.kill('SIGKILL'); } catch (_) {}
      return;  // the close handler resets everything
    }
    finishTranscription();
    showToast(trayT().transcribeFailed, 'error');
  }, PIPELINE_SILENCE_MS);
}
function clearPipelineGuard() {
  if (pipelineGuard) clearTimeout(pipelineGuard);
  pipelineGuard = null;
}

// Esc while recording: the take is dropped, nothing is transcribed or inserted.
function cancelRecording() {
  if (!isRecording) return;
  isRecording = false;
  isPaused = false;
  if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
  if ((config.mode || 'hold_to_speak') === 'hold_to_speak') hotkeyQuietUntil = Date.now() + 700;
  overlayMouse('through');
  sendToPython('cancel_recording');
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('recording-cancelled');
  sendToOnboarding('transcription-done', { text: '', empty: true, cancelled: true });
  hideOverlay();
  registerHotkeys();
  updateTray('ready');
}

// The stop button in the overlay ends the take like letting go of the hotkey.
let stoppedByClick = false;
function stopFromOverlay() {
  if (!isRecording) return;
  if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
  stoppedByClick = (config.mode || 'hold_to_speak') === 'hold_to_speak';
  if (stoppedByClick) sendToPython('watch_hotkey_up', { hotkey: keysOf(activeKind()) });
  stopRecording();
}
// The hotkeys come back once the text is in. Still held down then, their
// repeats must not start the next take, see onHotkey(). The backend says when
// they are up ('hotkey_up'), from then on the next press counts.
function hotkeysBack() {
  if (stoppedByClick) hotkeyQuietUntil = Date.now() + 700;
  stoppedByClick = false;
  registerHotkeys();
}

// Single place to reset post-recording state. Called from `transcription_done`,
// `transcription_failed`, `error`, and when the backend ended or fell silent.
function finishTranscription(ok = false, text = '') {
  clearPipelineGuard();
  isRecording = false;
  isTranscribing = false;
  isPaused = false;
  const showText = ok && !!text && config.live_preview_enabled !== false;
  if (overlayWin && !overlayWin.isDestroyed()) {
    // The number of words is there without the live text too: the pill shows it.
    const words = ok && text ? String(text).trim().split(/\s+/).length : 0;
    overlayWin.webContents.send('transcription-done', { ok, text: showText ? String(text) : '', words });
  }
  // Success: the overlay shows the inserted sentence for a moment (mint
  // "done" state) before fading – long enough to read what landed, short
  // enough not to be in the way. Without live text: just a brief flash, a
  // little longer where a word count is there to be read.
  // Guard: the user may already be recording again by then.
  const hold = showText ? 1400 : ok ? (['pill', 'chip'].includes(config.overlay_style) ? 900 : 420) : 0;
  if (hold) hideOverlayIn(hold);
  else hideOverlay();
  hotkeysBack();
  updateTray('ready');
}

// Agent hotkey: how long the overlay shows a result. Long enough to read a
// reply (it rolls through the line in the overlay), short when there is none.
function agentHoldMs(result) {
  if (!result.ok) return 3600;
  const n = String(result.message || '').length;
  return n ? Math.min(15_000, 2600 + n * 60) : 1400;
}

function agentOverlayData(result, hold) {
  const ok = !!result.ok;
  return {
    ok,
    text: ok ? String(result.message || '') : '',
    error: ok ? '' : String(result.error || 'unreachable'),
    status: Number(result.status) || null,
    hold,
  };
}

// The URL answered (or didn't): show it, then back to ready. Never types
// anything, also not as a fallback.
function finishAgent(result) {
  clearPipelineGuard();
  isRecording = false;
  isTranscribing = false;
  isPaused = false;
  const hold = agentHoldMs(result);
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.webContents.send('agent-result', agentOverlayData(result, hold));
  }
  hideOverlayIn(hold);
  hotkeysBack();
  updateTray('ready');
}

// Agent hotkey pressed, but no URL set: a short hint on the overlay.
function showAgentHint() {
  const now = Date.now();
  if (now < agentHintUntil) return;   // hold mode repeats the hotkey ~30×/s
  const result = { ok: false, error: 'no_url' };
  const hold = agentHoldMs(result);
  agentHintUntil = now + hold;
  showOverlay({ ...agentOverlayData(result, hold), fresh: true });
  hideOverlayIn(hold);
}

function autoStopTitle(reason) {
  const T = trayT();
  return reason === 'long' ? T.autoStopLong : reason === 'suspend' ? T.autoStopSuspend : T.autoStopQuiet;
}

// ── Standby ──
// Windows takes the microphone and sometimes the GPU along. The backend looks
// after both (handle_system), here it is about a dictation that was running
// and about hotkeys another program may have taken in the meantime.
function onSuspend() {
  stopRecording({ auto: 'suspend' });
  sendToPython('system', { event: 'suspend' });
}

let resumedAt = 0;
function onResume() {
  // Waking up comes as "resume", unlocking after it, on some PCs only one.
  if (Date.now() - resumedAt < 10_000) return;
  resumedAt = Date.now();
  // The time asleep is no missed heartbeat.
  lastPongTs = Date.now();
  missedPings = 0;
  sendToPython('system', { event: 'resume' });
  if (!isRecording && !isTranscribing) registerHotkeys();
}

// ── Tray Icon ──
// We load the pre-rendered tray PNG (32px) and overlay a tiny status dot in
// software for the recording/processing/paused states. Loading the PNG once is
// way cheaper and prettier than the previous per-pixel RGBA loop.
let _trayBaseImage = null;
function getTrayBaseImage() {
  if (_trayBaseImage) return _trayBaseImage;
  const candidates = [
    path.join(__dirname, 'assets', 'tray-32.png'),
    path.join(__dirname, 'assets', 'icon.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      _trayBaseImage = nativeImage.createFromPath(p).resize({ width: 32, height: 32 });
      return _trayBaseImage;
    }
  }
  // Fallback: empty 32x32 transparent icon (rather than crashing)
  _trayBaseImage = nativeImage.createEmpty();
  return _trayBaseImage;
}

function createTrayImage(color = '#00d4aa', dot = false) {
  const base = getTrayBaseImage();
  if (!dot) return base;

  // Recording (red) and a model that failed to load (amber): a dot in the
  // upper-right corner of the base PNG. `toBitmap()` returns BGRA on Windows;
  // `createFromBuffer` expects the same layout when given a width+height
  // descriptor – so we write BGRA and don't swap channels. (Bugfix: previous
  // version produced a blue dot.)
  const s = 32;
  const buf = Buffer.from(base.toBitmap());
  const [red, green, blue] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const cx = s - 6, cy = 6, r = 4;
  for (let y = Math.max(0, cy - r); y < Math.min(s, cy + r + 1); y++) {
    for (let x = Math.max(0, cx - r); x < Math.min(s, cx + r + 1); x++) {
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy <= r * r) {
        const i = (y * s + x) * 4;
        buf[i]     = blue;
        buf[i + 1] = green;
        buf[i + 2] = red;
        buf[i + 3] = 255;  // A
      }
    }
  }
  return nativeImage.createFromBuffer(buf, { width: s, height: s });
}

function createTray() {
  const icon = createTrayImage('#00d4aa');
  tray = new Tray(icon);
  tray.setToolTip('NoType · Bereit');
  tray.setContextMenu(buildTrayMenu('ready'));
  tray.on('double-click', () => openMain());
}

// Boot-time autostart sometimes fires before Explorer is ready to accept tray
// icons. Retry a few times with backoff so we don't end up running headlessly.
function createTrayWithRetry(attempt = 0) {
  try {
    createTray();
    console.log(`✓ Tray created (attempt ${attempt + 1})`);
  } catch (e) {
    console.error(`Tray creation failed (attempt ${attempt + 1}):`, e.message);
    if (attempt < 8) {
      setTimeout(() => createTrayWithRetry(attempt + 1), 1500);
    }
  }
}

let trayStatus = 'ready';   // last status shown, so the menu can be rebuilt as-is
function updateTray(status) {
  if (!tray) return;
  trayStatus = status;
  // failed: the --warn of the dark design (the taskbar is dark by default).
  const colors = { ready: '#00d4aa', recording: '#ef4444', processing: '#ffaa00', loading: '#888888', paused: '#ffaa00', failed: '#ffb547' };
  const T = trayT();
  const labels = {
    ready: T.ready,
    recording: T.recording,
    processing: T.processing,
    loading: T.loading,
    paused: T.paused,
    failed: T.failed,
  };

  // Override status if model not loaded: still loading, or it failed
  if (!modelLoaded && status === 'ready') status = modelFailure ? 'failed' : 'loading';

  try {
    // Something that runs in an extension (a recording) keeps the red dot,
    // whatever else happens: it is what says so once its window is hidden.
    const running = askExtensions('tray').map((t) => t.running).filter(Boolean);
    const dot = status === 'recording' || running.length ? colors.recording : status === 'failed' ? colors.failed : null;
    tray.setImage(createTrayImage(dot || colors[status] || '#00d4aa', !!dot));
    const upd = update.state === 'downloading' ? ` · ${T.updLoading.replace('{p}', update.percent)}` : '';
    tray.setToolTip(`NoType · ${labels[status] || T.ready} (${dictateLabel()})${running.map((r) => ` · ${r}`).join('')}${upd}`);
    tray.setContextMenu(buildTrayMenu(status));
  } catch (e) {
    console.error('Tray update error:', e);
  }
  pushMainState({ status, model: mainModel(), failure: modelFailure, rescue: mainRescue() });
  askExtensions('status');
}

function appLang() { return config.app_language === 'en' ? 'en' : 'de'; }

// Minimal tray/toast i18n – the settings window has its own dictionary.
function trayT() {
  const de = {
    ready: '✓ Bereit', recording: '● Aufnahme …', processing: '⟳ Transkribiere …',
    loading: '⏳ Modell lädt …', paused: '⏸ Pausiert',
    failed: '⚠ Modell nicht geladen', failedOpen: 'Sprache & Modell öffnen …', failedRetry: '↻  Erneut versuchen',
    today: 'Heute', words: 'Wörter', transcriptions: 'Transkriptionen',
    last7: 'Letzte 7 Tage', last30: 'Letzte 30 Tage',
    history: 'Letzte Transkriptionen', settings: '⚙  Einstellungen', setup: '✦  Einrichtung', autostart: 'Mit Windows starten', quit: '✕  Beenden',
    // Warnings and errors: [what happened, what to do now].
    tooShort: ['Aufnahme zu kurz', 'Nichts eingefügt. Einfach etwas länger sprechen.'],
    backendCrashed: ['Spracherkennung abgestürzt', 'NoType startet sie gerade neu. Gleich geht es weiter.'],
    backendDead: ['Spracherkennung startet nicht', 'Mehrere Versuche sind gescheitert. NoType einmal neu starten.'],
    modelLoading: 'Lade Modell {model} …', modelReady: '{model} ist bereit',
    modelNotReady: ['Modell lädt noch', 'In ein paar Sekunden noch einmal versuchen.'],
    transcribeFailed: ['Diktat ließ sich nicht umwandeln', 'Bitte noch einmal diktieren.'],
    transcribeFailedSaved: ['Diktat ließ sich gerade nicht umwandeln', 'Die Aufnahme ist gespeichert, nichts ist verloren.'],
    autoStopQuiet: 'Aufnahme beendet: 5 Minuten war nichts zu hören',
    autoStopLong: 'Aufnahme nach einer Stunde beendet',
    autoStopSuspend: 'Aufnahme beendet: Der PC ging in den Standby',
    autoStopText: 'Der Text liegt in der Zwischenablage. Mit Strg+V einfügen.',
    autoStopEmpty: 'Es wurde nichts gesprochen.',
    autoStopCommand: 'Der Befehl wurde verworfen, dein Text ist unverändert.',
    hotkeyTaken: ['{keys} ist schon belegt', 'Ein anderes Programm benutzt den Hotkey. Wähle hier einen anderen.',
      'Ein anderes Programm benutzt den Hotkey. Bis dahin geht Strg+Umschalt+Leertaste.'],
    clipboardMoved: ['Fenster gewechselt, nichts eingefügt', 'Der Text liegt in der Zwischenablage. Mit Strg+V einfügen.'],
    gpuFallback: ['Grafikkarte antwortet nicht', 'NoType arbeitet auf dem Prozessor weiter und wechselt von selbst zurück.'],
    gpuFallbackMemory: ['Zu wenig Grafikspeicher für das Modell', 'NoType arbeitet auf dem Prozessor weiter. Ein kleineres Modell passt auf die Grafikkarte.'],
    rescueFound: ['Aufnahme von {when} ist noch nicht umgewandelt', '{dur} gesprochen. Der Text kommt in die Zwischenablage.'],
    rescueStarted: 'Aufnahme wird umgewandelt …',
    rescueDone: ['Aufnahme umgewandelt', 'Der Text liegt in der Zwischenablage. Mit Strg+V einfügen.'],
    rescueEmpty: ['Keine Sprache in der Aufnahme', 'Sie wurde gelöscht.'],
    rescueFailed: ['Aufnahme ließ sich wieder nicht umwandeln', 'Sie bleibt gespeichert und wartet im Tray-Menü.'],
    rescueMenu: 'Gespeicherte Aufnahmen ({n})', rescueBusy: 'wird umgewandelt …',
    rescueOpen: 'Ordner öffnen', rescueDeleteAll: 'Alle löschen', actRescue: 'Umwandeln',
    devicesFailed: ['Mikrofone nicht lesbar', 'Mikrofon-Verbindung prüfen und die Einstellungen neu öffnen.'],
    unknownError: 'Etwas ist schiefgelaufen',
    bootReady: 'NoType bereit · {model} · {device}',
    commandNoLlm: ['Befehlsmodus braucht die lokale KI', 'Unter „Text-Bereinigung“ einrichten.'],
    commandFailed: ['Befehl ohne Antwort', 'Die lokale KI hat nicht rechtzeitig geantwortet. Noch einmal versuchen.'],
    bootUpdated: 'Auf {v} aktualisiert, NoType ist bereit',
    micFallback: ['Mikrofon „{name}“ nicht gefunden', 'NoType nimmt mit dem Standardmikrofon auf.'],
    hotkeyInvalid: ['{keys} geht nicht als Hotkey', 'Diese Kombination kennt Windows nicht. Wähle hier eine andere.'],
    actRestart: 'Neu starten', actSetup: 'Einrichten', actOpen: 'Öffnen', actChange: 'Ändern',
    actRetry: 'Erneut versuchen',
    extensionFailed: ['Eine Erweiterung ließ sich nicht laden', 'Diktieren geht weiter. Welche es ist, steht in den Einstellungen.'],
    openMain: 'NoType öffnen',
    updCheck: 'Nach Updates suchen', updChecking: 'Suche nach Updates …',
    updInstall: '↑  Auf {v} aktualisieren', updDownload: '↑  NoType {v} herunterladen',
    updLoading: 'Update wird geladen: {p} %', updInstalling: 'Update wird installiert …',
    updCurrent: 'NoType {v} ist aktuell', updFailed: ['Keine Verbindung zu GitHub', 'Später noch einmal nach Updates suchen.'],
    locale: 'de-DE',
  };
  const en = {
    ready: '✓ Ready', recording: '● Recording …', processing: '⟳ Transcribing …',
    loading: '⏳ Loading model …', paused: '⏸ Paused',
    failed: '⚠ Model not loaded', failedOpen: 'Open Language & Model …', failedRetry: '↻  Try again',
    today: 'Today', words: 'words', transcriptions: 'transcriptions',
    last7: 'Last 7 days', last30: 'Last 30 days',
    history: 'Recent transcriptions', settings: '⚙  Settings', setup: '✦  Setup', autostart: 'Start with Windows', quit: '✕  Quit',
    tooShort: ['Recording too short', 'Nothing was inserted. Just speak a little longer.'],
    backendCrashed: ['Speech recognition crashed', 'NoType is restarting it. Back in a moment.'],
    backendDead: ['Speech recognition won’t start', 'Several attempts failed. Restart NoType once.'],
    modelLoading: 'Loading model {model} …', modelReady: '{model} is ready',
    modelNotReady: ['Model still loading', 'Try again in a few seconds.'],
    transcribeFailed: ['Dictation could not be transcribed', 'Please dictate again.'],
    transcribeFailedSaved: ['Dictation could not be transcribed right now', 'The recording is saved, nothing is lost.'],
    autoStopQuiet: 'Recording ended: nothing was heard for 5 minutes',
    autoStopLong: 'Recording ended after an hour',
    autoStopSuspend: 'Recording ended: the PC went to sleep',
    autoStopText: 'The text is on the clipboard. Paste it with Ctrl+V.',
    autoStopEmpty: 'Nothing was said.',
    autoStopCommand: 'The command was dropped, your text is unchanged.',
    hotkeyTaken: ['{keys} is already taken', 'Another program uses this hotkey. Choose a different one here.',
      'Another program uses this hotkey. Until then, use Ctrl+Shift+Space.'],
    clipboardMoved: ['Window changed, nothing inserted', 'The text is on the clipboard. Paste it with Ctrl+V.'],
    gpuFallback: ['Graphics card is not responding', 'NoType keeps working on the processor and switches back by itself.'],
    gpuFallbackMemory: ['Not enough graphics memory for the model', 'NoType keeps working on the processor. A smaller model fits on the graphics card.'],
    rescueFound: ['Recording from {when} is not transcribed yet', '{dur} of speech. The text goes to the clipboard.'],
    rescueStarted: 'Transcribing the recording …',
    rescueDone: ['Recording transcribed', 'The text is on the clipboard. Paste it with Ctrl+V.'],
    rescueEmpty: ['No speech in the recording', 'It was deleted.'],
    rescueFailed: ['Recording still could not be transcribed', 'It stays saved and waits in the tray menu.'],
    rescueMenu: 'Saved recordings ({n})', rescueBusy: 'transcribing …',
    rescueOpen: 'Open folder', rescueDeleteAll: 'Delete all', actRescue: 'Transcribe',
    devicesFailed: ['Could not list microphones', 'Check the microphone connection and reopen settings.'],
    unknownError: 'Something went wrong',
    bootReady: 'NoType ready · {model} · {device}',
    commandNoLlm: ['Command mode needs the local AI', 'Set it up under “Text Cleanup”.'],
    commandFailed: ['Command got no answer', 'The local AI did not answer in time. Try again.'],
    bootUpdated: 'Updated to {v}, NoType is ready',
    micFallback: ['Microphone “{name}” not found', 'NoType is recording with the default microphone.'],
    hotkeyInvalid: ['{keys} does not work as a hotkey', 'Windows does not know this combination. Choose a different one here.'],
    actRestart: 'Restart', actSetup: 'Set up', actOpen: 'Open', actChange: 'Change',
    actRetry: 'Try again',
    extensionFailed: ['An extension could not be loaded', 'Dictation keeps working. The settings show which one it is.'],
    openMain: 'Open NoType',
    updCheck: 'Check for updates', updChecking: 'Checking for updates …',
    updInstall: '↑  Update to {v}', updDownload: '↑  Download NoType {v}',
    updLoading: 'Downloading update: {p} %', updInstalling: 'Installing update …',
    updCurrent: 'NoType {v} is up to date', updFailed: ['Could not reach GitHub', 'Check for updates again later.'],
    locale: 'en-US',
  };
  return appLang() === 'en' ? en : de;
}

// When a saved recording started: the time, plus the date if it isn't from today.
function rescueWhen(item) {
  const T = trayT();
  const started = new Date(item.started * 1000);
  const time = started.toLocaleTimeString(T.locale, { hour: '2-digit', minute: '2-digit' });
  if (started.toDateString() === new Date().toDateString()) return time;
  return `${started.toLocaleDateString(T.locale, { day: '2-digit', month: '2-digit' })} ${time}`;
}

function rescueDuration(item) {
  const s = Math.round(item.seconds);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min`;
}

function runRescue(id) {
  if (rescueRunning || !pythonProcess) return;  // the backend does one at a time
  rescueRunning = id;
  sendToPython('rescue_run', { id });
  showToast(trayT().rescueStarted, 'success');
  updateTray(trayStatus);
}

// What an earlier run left behind: offered once, when the model is up (the
// transcription would wait for it anyway). Older ones just wait in the tray.
function offerRescue() {
  if (!rescueOfferPending) return false;
  rescueOfferPending = false;
  const dayAgo = Date.now() - 24 * 3600 * 1000;
  const fresh = rescueItems.filter((i) => i.started * 1000 > dayAgo && !rescueOffered.has(i.id));
  fresh.forEach((i) => rescueOffered.add(i.id));
  const latest = fresh[fresh.length - 1];
  if (!latest) return false;
  const [title, sub] = trayT().rescueFound;
  showToast([title.replace('{when}', rescueWhen(latest)), sub.replace('{dur}', rescueDuration(latest))],
    'warning', null, `rescue:${latest.id}`);
  return true;
}

function buildTrayMenu(status = 'ready') {
  const T = trayT();
  const labels = {
    ready: T.ready,
    recording: T.recording,
    processing: T.processing,
    loading: T.loading,
    paused: T.paused,
    failed: T.failed,
  };

  // Reset stats if new day
  if (todayStats.date !== todayKey()) {
    todayStats = { date: todayKey(), count: 0, words: 0 };
  }

  // Aggregate stats across 7-day and 30-day windows for the submenu.
  const now = Date.now();
  const sumRange = (days) => {
    const cutoff = now - days * 24 * 3600 * 1000;
    let count = 0, words = 0;
    for (const [date, s] of Object.entries(statsByDate)) {
      const t = Date.parse(date);
      if (isNaN(t) || t < cutoff) continue;
      count += s.count || 0;
      words += s.words || 0;
    }
    return { count, words };
  };
  const w7 = sumRange(7);
  const w30 = sumRange(30);

  const added = askExtensions('tray');
  const items = [
    { label: `NoType · ${labels[status] || T.ready}`, enabled: false },
    ...(status === 'failed' ? [
      { label: T.failedRetry, click: () => retryModelLoad() },
      { label: T.failedOpen, click: () => openSettings('speech') },
    ] : []),
    ...added.filter((t) => t.running).map((t) => ({ label: t.running, enabled: false })),
    { label: `Hotkey: ${dictateLabel()}`, enabled: false },
    {
      label: `${T.today}: ${todayStats.count} · ~${todayStats.words} ${T.words}`,
      submenu: [
        { label: `${T.today}: ${todayStats.count} ${T.transcriptions}, ~${todayStats.words} ${T.words}`, enabled: false },
        { label: `${T.last7}: ${w7.count} ${T.transcriptions}, ~${w7.words} ${T.words}`, enabled: false },
        { label: `${T.last30}: ${w30.count} ${T.transcriptions}, ~${w30.words} ${T.words}`, enabled: false },
      ],
    },
    { type: 'separator' },
    { label: T.openMain, click: () => openMain() },
    ...added.flatMap((t) => t.items || []),
    { type: 'separator' },
  ];

  // Recordings that still need transcribing
  if (rescueItems.length > 0) {
    items.push({
      label: T.rescueMenu.replace('{n}', rescueItems.length),
      submenu: [
        ...rescueItems.map((item) => ({
          label: `${rescueWhen(item)} · ${rescueDuration(item)}${item.id === rescueRunning ? ` · ${T.rescueBusy}` : ''}`,
          enabled: !rescueRunning,
          click: () => runRescue(item.id),
        })),
        { type: 'separator' },
        { label: T.rescueOpen, click: () => { if (rescueDir) shell.openPath(rescueDir); } },
        { label: T.rescueDeleteAll, click: () => sendToPython('rescue_delete') },
      ],
    }, { type: 'separator' });
  }

  // Clipboard history
  if (clipboardHistory.length > 0) {
    items.push({ label: T.history, enabled: false });
    clipboardHistory.slice(0, TRAY_HISTORY).forEach((entry) => {
      const preview = entry.text.length > 45 ? entry.text.slice(0, 45) + '…' : entry.text;
      const time = new Date(entry.time).toLocaleTimeString(T.locale, { hour: '2-digit', minute: '2-digit' });
      items.push({
        label: `  ${time}  ${preview}`,
        click: () => {
          require('electron').clipboard.writeText(entry.text);
        },
      });
    });
    items.push({ type: 'separator' });
  }

  items.push(
    { label: T.settings, click: () => openSettings() },
    { label: T.setup, click: () => openOnboarding() },
    {
      label: T.autostart, type: 'checkbox', checked: autostartEnabled(),
      click: (item) => {
        setAutostart(item.checked);
        writeConfigToDisk();
        sendToPython('save_config', { autostart: config.autostart });
        pushConfigToSettings();
      },
    },
    ...(autoUpdater ? [updateMenuItem(T)] : []),
    { type: 'separator' },
    { label: T.quit, click: () => quitApp() },
  );

  return Menu.buildFromTemplate(items);
}

// A window can paint ('ready-to-show') before its page has run its scripts.
// Whatever is sent in between is lost, so messages wait until it has loaded.
function whenLoaded(win, run) {
  const go = () => { if (!win.isDestroyed()) run(); };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', go);
  else go();
}
function whenShowable(win, run) {
  win.once('ready-to-show', () => { if (!win.isDestroyed()) whenLoaded(win, run); });
}

// ── Settings Window ──
// pane: optional section to land on ('speech', 'cleanup', 'system', …).
function openSettings(pane) {
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (pane) whenLoaded(settingsWin, () => settingsWin.webContents.send('show-pane', pane));
    settingsWin.focus();
    return;
  }

  const { workAreaSize: area } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  settingsWin = new BrowserWindow({
    width: Math.min(1280, area.width),
    height: Math.min(860, area.height),
    minWidth: 860,
    minHeight: 580,
    show: false,
    resizable: true,
    frame: false,
    backgroundColor: wallColor(),
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  settingsWin.loadFile(path.join(__dirname, 'settings.html'));
  whenShowable(settingsWin, () => {
    settingsWin.webContents.send('set-theme', currentTheme(), currentGas());
    settingsWin.show();
    pushConfigToSettings();
    // Sync model status
    if (modelLoaded && modelInfo) {
      settingsWin.webContents.send('model-ready', modelInfo);
    } else if (modelFailure) {
      settingsWin.webContents.send('model-failed', modelFailure);
    }
    if (pane) settingsWin.webContents.send('show-pane', pane);
  });

  settingsWin.on('closed', () => {
    settingsWin = null;
    // A hotkey capture may have been active – make sure the shortcut is back.
    if (!isRecording && !isTranscribing) registerHotkeys();
  });
}

// ── First-run wizard ──
// Mic → hotkey → model → live test → done. Also reachable later from the
// tray and the settings page. Saves each step immediately (partial config
// merges), so the test step dictates with the real, freshly chosen setup.
function openOnboarding() {
  if (onboardingWin && !onboardingWin.isDestroyed()) {
    onboardingWin.focus();
    return;
  }
  const { workAreaSize: area } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  onboardingWin = new BrowserWindow({
    width: Math.min(1240, area.width),
    height: Math.min(800, area.height),
    minWidth: 860,
    minHeight: 600,
    show: false,
    resizable: true,
    frame: false,
    backgroundColor: wallColor(),
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  onboardingWin.loadFile(path.join(__dirname, 'onboarding.html'));
  whenShowable(onboardingWin, () => {
    onboardingWin.webContents.send('set-theme', currentTheme(), currentGas());
    onboardingWin.show();
    onboardingWin.webContents.send('config', configForSettings(config));
    if (modelLoaded && modelInfo) onboardingWin.webContents.send('model-ready', modelInfo);
    else if (modelFailure) onboardingWin.webContents.send('model-failed', modelFailure);
  });
  onboardingWin.on('closed', () => {
    onboardingWin = null;
    markOnboardingDone();   // Alt+F4 counts as "skip" – don't nag next launch
    if (!isRecording && !isTranscribing) registerHotkeys();
  });
}

function markOnboardingDone() {
  if (config.first_run_complete) return;
  config.first_run_complete = true;
  writeConfigToDisk();
  if (pythonProcess && pythonProcess.stdin.writable) sendToPython('save_config', { first_run_complete: true });
  scheduleFirstUpdateCheck(config);
}

function sendToOnboarding(channel, data) {
  if (onboardingWin && !onboardingWin.isDestroyed()) {
    try { onboardingWin.webContents.send(channel, data); } catch (_) { /* window closing */ }
  }
}

// ── IPC from renderers ──
// Every channel answers only the windows of the pages that use it
// (lib/ipc-guard.js): a toast or a foreign page cannot save settings.
// Dropped messages log the channel and page name, never the payload.
const appWindows = () => ({
  'settings.html': settingsWin, 'onboarding.html': onboardingWin, 'toast.html': toastWin,
  'suggest.html': suggestWin, 'update.html': updateWin, 'overlay.html': overlayWin,
  'main-window.html': mainWin,
});

function fromApp(channel, event) {
  const page = senderPage(event, appWindows());
  if (allowSender(channel, page)) return true;
  console.warn(`IPC '${channel}' from ${page || '(not an app window)'} dropped`);
  return false;
}

function onIpc(channel, handler) {
  ipcMain.on(channel, (event, ...args) => {
    if (fromApp(channel, event)) handler(event, ...args);
    else event.returnValue = null;   // a page that waits (sendSync) must not hang
  });
}

// The same for the channels a page waits on: it gets null.
function handleIpc(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => (fromApp(channel, event) ? handler(event, ...args) : null));
}

// Settings need a config even when the backend is down – answer from our own
// copy then, instead of letting the form open blank.
function pushConfigToSettings() {
  if (pythonProcess && pythonProcess.stdin.writable) sendToPython('get_config');
  else sendConfigToSettings();
}
function sendConfigToSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('config', configForSettings(config));
}

// The settings save every change at once. What the backend answers is as old as
// the save it answers: the ones it has not seen yet are put on top again. One
// that got no answer (the backend could not write) counts for a few seconds.
let unconfirmedSaves = [];
function withUnconfirmed(data) {
  unconfirmedSaves = unconfirmedSaves.filter((s) => Date.now() - s.at < 10000);
  return Object.assign({}, data, ...unconfirmedSaves.map((s) => s.patch));
}
onIpc('save-config', (event, input) => {
  // Known keys with a fitting type only; the log names the rest, no values.
  const { config: newConfig, rejected } = filterConfig(input, extensionDefaults());
  if (rejected.length) console.warn(`save-config: ignored ${rejected.join(', ')}`);
  if (!newConfig || !Object.keys(newConfig).length) return;
  // 1) Persist FIRST, here in the main process. This used to only forward to
  //    the backend – and sendToPython() silently drops the message while the
  //    backend is dead or in restart back-off. So a user who picked a smaller
  //    model *because* the big one kept crashing lost exactly that change.
  const prevModel = config.model_size;
  const prevKeys = hotkeySignature(config);
  const autostartChanged = typeof newConfig.autostart === 'boolean' && newConfig.autostart !== autostartEnabled();
  const prevTheme = currentTheme();
  const prevGas = currentGas();
  const wasKeeping = keepDictations();
  config = { ...config, ...newConfig };
  syncThemeSource();
  if (currentTheme() !== prevTheme || currentGas() !== prevGas) broadcastTheme();
  if (newConfig.app_language) {
    sendToWindow(mainWin, 'app-lang', newConfig.app_language);
    askExtensions('look');
  }
  if (autostartChanged) {
    setAutostart(newConfig.autostart);
    updateTray(trayStatus);   // the tray menu's checkbox
  }
  writeConfigToDisk();
  if (hotkeySignature(config) !== prevKeys) registerHotkeys();
  // Switched off: what is stored goes now, not with the next dictation.
  if (wasKeeping && !keepDictations()) {
    clipboardHistory = [];
    saveHistory();
    updateTray(trayStatus);
    pushMainState({ history: clipboardHistory });
  }
  pushMainState(mainConfig());
  // Saved by the setup guide: the settings may be open behind it.
  if (!settingsWin || settingsWin.isDestroyed() || event.sender !== settingsWin.webContents) sendConfigToSettings();
  // The setup guide's last step saves first_run_complete before it closes.
  scheduleFirstUpdateCheck(config);

  const modelChanged = !!newConfig.model_size && newConfig.model_size !== prevModel;
  if (modelChanged) {
    pendingModelSwitch = newConfig.model_size;
    showModelLoading({ model: newConfig.model_size });
    showToast(trayT().modelLoading.replace('{model}', modelLabel(newConfig.model_size)), 'warning');
  }

  // 2) Tell a live backend; revive a dead one. A (re)started backend reads
  //    settings.json, so the change takes effect either way – and a model
  //    downgrade is precisely the fix for a backend that crashed on a model
  //    too big for the machine, so the circuit breaker gets a fresh start.
  //    One that is still ending restarts by itself and reads it as well.
  if (pythonProcess && pythonProcess.stdin.writable) {
    unconfirmedSaves.push({ patch: newConfig, at: Date.now() });
    sendToPython('save_config', newConfig);
  } else if (!pythonProcess && !quitRequested) {
    restartBackend();
  }
});
onIpc('get-config', () => pushConfigToSettings());
onIpc('list-devices', () => sendToPython('list_devices'));
onIpc('list-models', () => sendToPython('list_models'));
onIpc('retry-model', () => retryModelLoad());
onIpc('hotkey-capture', (_, active) => {
  // A page is recording a new key combo – the global shortcut must not fire
  // (and start a dictation) while the user presses keys to define it.
  if (active) globalShortcut.unregisterAll();
  else if (!isRecording && !isTranscribing) registerHotkeys();
});
// The overlay's stop button: is the pointer on it, and was it pressed.
onIpc('overlay-pointer', (_, on) => { if (isRecording && overlayHasButton()) overlayMouse(on ? 'take' : 'watch'); });
onIpc('overlay-stop', () => stopFromOverlay());
onIpc('open-onboarding', () => openOnboarding());
onIpc('open-settings', (_, pane) => openSettings(pane || undefined));
onIpc('close-onboarding', () => {
  // Finished or dismissed – either way, don't show the wizard again.
  markOnboardingDone();
  if (onboardingWin && !onboardingWin.isDestroyed()) onboardingWin.close();
});
// Settings "Send test": the backend posts a fixed test body to the URL and
// token from the form and answers with agent_result (test: true).
onIpc('agent-test', (_, cfg) => {
  const data = { url: String((cfg && cfg.url) || ''), token: String((cfg && cfg.token) || ''), version: app.getVersion() };
  if (pythonProcess && pythonProcess.stdin.writable) sendToPython('agent_test', data);
  else if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('agent-test-result', { test: true, ok: false, status: null, message: '', error: 'backend' });
  }
});
onIpc('ollama-status', () => sendToPython('ollama_status'));
onIpc('ollama-setup', () => sendToPython('ollama_setup'));
onIpc('ollama-update', () => sendToPython('ollama_update'));
onIpc('close-settings', () => {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.close();
});
onIpc('close-toast', () => {
  if (toastWin && !toastWin.isDestroyed()) toastWin.close();
});

// ── Correction suggestions (dictionary stage 2) ──
// The backend spotted a fix the user typed right after a dictation. The pill
// is clickable but never takes focus – the user keeps typing where they were.
const DICT_MAX = 500;

function closeSuggestion() {
  if (suggestTimer) { clearTimeout(suggestTimer); suggestTimer = null; }
  if (suggestWin && !suggestWin.isDestroyed()) suggestWin.close();
  suggestWin = null;
}

function armSuggestTimer(ms) {
  if (suggestTimer) clearTimeout(suggestTimer);
  suggestTimer = setTimeout(closeSuggestion, ms);
}

function showSuggestion(items) {
  items = (items || []).filter(it => it && it.from && it.to).slice(0, 3);
  if (!items.length) return;
  closeSuggestion();
  suggestItems = items;
  const win = new BrowserWindow({
    width: 620,
    height: 96,          // room for the pill's soft shadow
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    type: 'toolbar',
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  suggestWin = win;
  // Only the pill takes clicks; the transparent rest of the window passes
  // them through (toggled from the page's hover events).
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, 'suggest.html'));
  whenShowable(win, () => {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const { x, y, width, height } = display.workArea;
    const b = win.getBounds();
    win.setPosition(x + Math.round((width - b.width) / 2), y + height - b.height - 32);
    win.webContents.send('set-theme', currentTheme(), currentGas());
    win.webContents.send('suggest-data', { items, lang: appLang() });
    win.showInactive();
  });
  armSuggestTimer(10_000);
  win.on('closed', () => { if (suggestWin === win) closeSuggestion(); });
}

// Same rules as adding in the main window's dictionary: a new spelling for a known
// mistake replaces the old one, the exact reverse pair goes.
function learnDictionary(items) {
  let entries = Array.isArray(config.dictionary) ? config.dictionary.slice() : [];
  for (const { from, to } of items) {
    const fk = phraseKey(from), tk = phraseKey(to);
    if (!fk || !tk || from === to) continue;
    entries = entries.filter(e =>
      phraseKey(e.from) !== fk && !(phraseKey(e.from) === tk && phraseKey(e.to) === fk));
    if (entries.length >= DICT_MAX) break;
    entries.push({ from, to });
  }
  config.dictionary = entries;
  writeConfigToDisk();
  sendToPython('save_config', { dictionary: entries });
  pushMainState({ dictionary: entries });
}

onIpc('suggest-hover', (_, hovering) => {
  if (!suggestWin || suggestWin.isDestroyed()) return;
  suggestWin.setIgnoreMouseEvents(!hovering, { forward: true });
  // Reading or aiming at the pill keeps it; leaving gives a short grace.
  if (hovering) { if (suggestTimer) clearTimeout(suggestTimer); suggestTimer = null; }
  else armSuggestTimer(4000);
});

onIpc('suggest-answer', (_, learn) => {
  if (!learn) { closeSuggestion(); return; }
  learnDictionary(suggestItems);
  suggestItems = [];
  armSuggestTimer(1800);  // the pill shows "learned" first
});

// ── Stats Tracking ──
function trackStats(text, language) {
  // Reset today's bucket if the day has rolled over
  const tk = todayKey();
  if (todayStats.date !== tk) {
    todayStats = { date: tk, count: 0, words: 0 };
  }
  const words = text.trim().split(/\s+/).length;
  todayStats.count++;
  todayStats.words += words;
  if (language) {
    todayStats.langs = todayStats.langs || {};
    todayStats.langs[language] = (todayStats.langs[language] || 0) + words;
  }
  historySaver.schedule();  // also persists statsByDate
  pushMainState({ stats: mainStats() });
}

// ── Clipboard History ──
// `language`: the one Whisper heard ("de"), for the filter in the main window.
function addToHistory(text, language) {
  clipboardHistory.unshift({ text, time: Date.now(), ...(language ? { lang: String(language) } : {}) });
  pruneHistory();
  historySaver.schedule();
  updateTray('ready');  // Refresh menu with new history
  pushMainState({ history: clipboardHistory });
}

// ── Toast Notification ──
// Success toasts are a glance: 3 s, click-through. Warnings and errors say
// what happened and what to do, stay longer, hold still while the mouse is on
// them and can carry one button (action: 'restart' | 'settings:<pane>').
const TOAST_DWELL = { success: 3000, warning: 6000, error: 9000 };
let toastTimer = null;

function armToastTimer(ms) {
  if (toastTimer) clearTimeout(toastTimer);
  const win = toastWin;
  toastTimer = setTimeout(() => {
    toastTimer = null;
    if (win && !win.isDestroyed()) win.close();
  }, ms);
}

// Backend errors arrive as English developer text; the user gets the cause
// and the next step instead. Unknown messages keep their text as the detail.
// (A model that won't load: setModelFailed.)
function showBackendError(message) {
  const T = trayT();
  if (message === 'Not recording') return;   // stray stop, nothing for the user to do
  if (message.startsWith('Device listing failed')) showToast(T.devicesFailed, 'error');
  else showToast([T.unknownError, message], 'error');
}

// No model could be loaded. Unlike a 9-second toast this stays: tray,
// main window, settings and setup guide show it, and the hotkey answers with
// it, until a model loads (model_loading / model_ready clear it).
function setModelFailed(data, { toast = true } = {}) {
  modelLoaded = false;
  modelFailure = normalizeFailure(data);
  console.error(`Model failed (${modelFailure.code}): ${modelFailure.message}`);
  if (!isRecording && !isTranscribing) updateTray('ready');   // shown as 'failed'
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('model-failed', modelFailure);
  sendToOnboarding('model-failed', modelFailure);
  if (toast) showModelFailure();
}

// A (re)load is under way (model_loading, a model switch, a backend that
// starts again): no model, no failure, until it says how that went.
function showModelLoading(data = {}) {
  modelLoaded = false;
  modelFailure = null;
  if (!isRecording && !isTranscribing) updateTray('loading');
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('model-loading', data);
  sendToOnboarding('model-loading', data);
}

function showModelFailure() {
  // The toast's second line holds two lines of text: the next step only.
  // Settings and setup guide show the whole hint.
  const { title, step } = failureText(modelFailure, appLang());
  showToast([title, step], 'error', null, failureAction(modelFailure));
}

// "Try again" (toast, tray, main window, settings, setup guide): the backend
// loads the model once more, or a backend that gave up after crashing
// starts again. The answer is model_loading, then model_ready or model_failed.
function retryModelLoad() {
  if (modelLoaded || quitRequested) return;
  if (pythonProcess && pythonProcess.stdin.writable) {
    sendToPython('retry_model');
  } else if (backendGaveUp) {   // during a restart back-off one is coming anyway
    restartBackend();
  }
}

function showToast(msg, type = 'success', stats = null, action = null) {
  if (toastWin && !toastWin.isDestroyed()) toastWin.close();
  // msg: the dictated text (success), a one-liner, or [title, sub].
  const [title, sub] = Array.isArray(msg) ? msg : [String(msg || ''), ''];
  const T = trayT();
  const actionLabel = !action ? '' : action === 'restart' ? T.actRestart
    : action === 'model:retry' ? T.actRetry
    : action === 'settings:cleanup' ? T.actSetup
    : action === 'settings:system' || action === 'settings:general' ? T.actChange
    : action.startsWith('rescue:') ? T.actRescue : T.actOpen;
  const calm = type === 'success';
  const dwell = TOAST_DWELL[type] || TOAST_DWELL.success;

  // Local reference for all handlers below. The global `toastWin` can be
  // nulled/replaced while this window is still loading (a newer toast closes
  // this one; the async 'closed' handler then nulls the global) – handlers
  // touching the global raced that and crashed with "getBounds of null".
  const win = new BrowserWindow({
    width: calm ? 520 : 580,
    height: calm ? 96 : 112,   // room for the soft shadow
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    type: 'toolbar',
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  toastWin = win;
  // Errors and warnings forward the mouse so the page can tell when it's
  // hovered; only then does the window take clicks (see 'toast-hover').
  if (calm) win.setIgnoreMouseEvents(true);
  else win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, 'toast.html'));

  whenShowable(win, () => {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const { x, y, width, height } = display.workArea;
    const b = win.getBounds();
    win.setPosition(
      x + Math.round((width - b.width) / 2),
      y + height - b.height - (calm ? 30 : 42)
    );
    win.webContents.send('set-theme', currentTheme(), currentGas());
    win.showInactive();
    win.webContents.send('toast-data', {
      text: title, sub, type, stats, action, actionLabel, dwell,
      lang: appLang(),
    });
  });

  // The page fades itself out after `dwell`; this is the backstop.
  armToastTimer(dwell + 1500);

  win.on('closed', () => {
    if (toastWin !== win) return;
    toastWin = null;
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  });
}

onIpc('toast-hover', (_, hovering) => {
  if (!toastWin || toastWin.isDestroyed()) return;
  toastWin.setIgnoreMouseEvents(!hovering, { forward: true });
  if (hovering) { if (toastTimer) clearTimeout(toastTimer); toastTimer = null; }
  else armToastTimer(4000);
});

onIpc('toast-action', (_, action) => {
  if (toastWin && !toastWin.isDestroyed()) toastWin.close();
  if (action === 'restart') { app.relaunch(); quitApp(); }
  else if (action === 'model:retry') retryModelLoad();
  else if (typeof action === 'string' && action.startsWith('settings:')) openSettings(action.slice(9));
  else if (typeof action === 'string' && action.startsWith('rescue:')) runRescue(action.slice(7));
  else if (typeof action === 'string' && action.startsWith('ext:')) {
    const [, id, ...name] = action.split(':');
    askExtension(extensions.find((x) => x.id === id), 'action', name.join(':'));
  }
});

// ── Updates ──
// electron-updater reads latest.yml from the newest GitHub release: 20 s after
// start (on the first run 20 s after the setup guide), then every 6 hours (unless
// switched off in the setup or settings), and whenever the user asks from the
// tray or settings. Nothing downloads before a click. Only the NSIS install
// can replace itself; the portable ZIP and an unpacked build get a link to the
// release page instead.
const RELEASES_URL = 'https://github.com/MJM-DEVS/NoType/releases/latest';
const EXTENSION_GUIDE_URL = 'https://github.com/MJM-DEVS/NoType/blob/main/docs/extensions.md';
const UPDATE_FIRST_CHECK_MS = 20_000;
const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const CAN_SELF_UPDATE = IS_PACKAGED &&
  fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall NoType.exe'));
// The NSIS installer relaunches the app with --updated after an update.
const JUST_UPDATED = process.argv.includes('--updated');
let autoUpdater = null;          // electron-updater, only in a packaged build
// state: idle | checking | current | available | downloading | ready | error
let update = { state: 'idle', version: null, size: 0, percent: 0, checkedAt: 0 };
let updateManual = false;        // the running check was asked for → report the result
let updateOffered = null;        // version whose pill was shown this session
let updateOfferPending = false;
let updateWin = null;            // "NoType x.y.z ist da" pill
let updateWinTimer = null;
const scheduleFirstUpdateCheck = firstUpdateCheck(() => setTimeout(() => checkForUpdate(false), UPDATE_FIRST_CHECK_MS));

function initUpdater() {
  if (!IS_PACKAGED) return;      // a dev run has no app-update.yml
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (e) {
    console.error('Updater unavailable:', e.message);
    return;
  }
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = {
    info: (m) => console.log('[update]', m),
    warn: (m) => console.warn('[update]', m),
    error: (m) => console.error('[update]', m),
    debug: () => {},
  };

  autoUpdater.on('update-available', (info) => {
    const size = (info.files && info.files[0] && info.files[0].size) || 0;
    setUpdate({ state: 'available', version: info.version, size }, true);
    offerUpdate(updateManual);
  });
  autoUpdater.on('update-not-available', () => {
    setUpdate({ state: 'current', version: null }, true);
    if (updateManual) showToast(trayT().updCurrent.replace('{v}', app.getVersion()), 'success');
  });
  autoUpdater.on('download-progress', (p) => {
    const percent = Math.min(99, Math.floor(p.percent || 0));
    if (percent !== update.percent) setUpdate({ percent });
  });
  autoUpdater.on('update-downloaded', () => {
    setUpdate({ state: 'ready', percent: 100 });
    installWhenIdle();
  });
  autoUpdater.on('error', (err) => {
    console.error('[update] failed:', err && err.message);
    if (update.state === 'downloading') {
      setUpdate({ state: 'available', percent: 0 });   // the offer stays, retry works
      showUpdatePill('error');
    } else if (update.state === 'checking') {
      setUpdate({ state: 'error' });
      if (updateManual) showToast(trayT().updFailed, 'error');
    }
  });

  if (CAN_SELF_UPDATE) setTimeout(clearPendingUpdate, UPDATE_FIRST_CHECK_MS / 2);
  scheduleFirstUpdateCheck(config);   // on the first run: once the setup is done
  setInterval(() => checkForUpdate(false), UPDATE_INTERVAL_MS);
}

// electron-updater keeps the installer it ran (about 1 GB) in
// notype-updater\pending until the next download. By now that installer has
// exited, so the copy can go; a later update downloads only what changed.
function clearPendingUpdate() {
  if (['downloading', 'ready'].includes(update.state)) return;
  const local = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local');
  const dir = path.join(local, 'notype-updater', 'pending');
  fs.rm(dir, { recursive: true, force: true }, (err) => {
    if (err) console.warn('[update] could not clear', dir, err.message);
  });
}

function setUpdate(patch, checked = false) {
  update = { ...update, ...patch };
  if (checked) update.checkedAt = Date.now();
  updateTray(trayStatus);
  pushUpdateStatus();
}

function pushUpdateStatus() {
  if (!settingsWin || settingsWin.isDestroyed()) return;
  settingsWin.webContents.send('update-status', {
    supported: !!autoUpdater,
    canInstall: CAN_SELF_UPDATE,
    current: app.getVersion(),
    ...update,
  });
}

function checkForUpdate(manual) {
  if (!autoUpdater) return;
  if (!manual && (config.update_check === false || !config.first_run_complete)) return;
  if (['checking', 'downloading', 'ready'].includes(update.state)) return;
  if (manual && update.state === 'available') { offerUpdate(true); return; }
  updateManual = manual;
  setUpdate({ state: 'checking' });
  autoUpdater.checkForUpdates().catch(() => {});   // failures arrive as 'error'
}

function updateMenuItem(T) {
  switch (update.state) {
    case 'checking': return { label: T.updChecking, enabled: false };
    case 'available': return {
      label: (CAN_SELF_UPDATE ? T.updInstall : T.updDownload).replace('{v}', update.version),
      click: () => startUpdate(),
    };
    case 'downloading': return { label: T.updLoading.replace('{p}', update.percent), enabled: false };
    case 'ready': return { label: T.updInstalling, enabled: false };
    default: return { label: T.updCheck, click: () => checkForUpdate(true) };
  }
}

// The user said yes: download (installed app) or open the release page.
function startUpdate() {
  if (!autoUpdater || update.state !== 'available') return;
  if (!CAN_SELF_UPDATE) {
    shell.openExternal(RELEASES_URL);
    closeUpdatePill();
    return;
  }
  setUpdate({ state: 'downloading', percent: 0 });
  autoUpdater.downloadUpdate().catch(() => {});    // failures arrive as 'error'
}

const updateBusy = () => isRecording || isTranscribing || askExtensions('busy').length > 0;

function offerUpdate(force = false) {
  if (update.state !== 'available' || updateOfferPending) return;
  if (!force && updateOffered === update.version) return;
  // Not over a running dictation or a correction suggestion.
  if (updateBusy() || (suggestWin && !suggestWin.isDestroyed())) {
    updateOfferPending = true;
    setTimeout(() => { updateOfferPending = false; offerUpdate(force); }, 5000);
    return;
  }
  updateOffered = update.version;
  showUpdatePill('offer');
}

// Downloaded. Never pull the app away mid-dictation: wait for the hotkey to
// be idle, say what happens, then install.
function installWhenIdle() {
  if (updateBusy()) { setTimeout(installWhenIdle, 3000); return; }
  showUpdatePill('installing');
  setTimeout(() => {
    if (updateBusy()) { closeUpdatePill(); setTimeout(installWhenIdle, 3000); return; }
    installUpdate();
  }, 2500);
}

function installUpdate() {
  // Like quitApp(), but the backend has to be gone before the installer
  // starts: NSIS only closes NoType.exe and would find backend.exe still
  // holding its files.
  quitRequested = true;
  historySaver.flush();
  globalShortcut.unregisterAll();
  let started = false;
  const run = () => {
    if (started) return;
    started = true;
    for (const w of [overlayWin, settingsWin, onboardingWin, mainWin, suggestWin, toastWin, updateWin]) {
      if (w && !w.isDestroyed()) try { w.destroy(); } catch (_) {}
    }
    if (tray) try { tray.destroy(); } catch (_) {}
    autoUpdater.quitAndInstall(true, true);   // silent installer, NoType starts again afterwards
  };
  const need = askExtensions('quit');   // same say as in quitApp()
  const proc = pythonProcess;
  if (!proc) { run(); return; }
  proc.once('close', run);
  setTimeout(() => sendToPython('quit'), Math.max(0, ...need.map((n) => n.lead || 0)));
  const wait = Math.min(10_000, Math.max(4000, ...need.map((n) => n.wait || 0)));
  setTimeout(() => { try { proc.kill(); } catch (_) {} }, wait);
  setTimeout(run, wait + 2000);
}

function closeUpdatePill() {
  if (updateWinTimer) { clearTimeout(updateWinTimer); updateWinTimer = null; }
  if (updateWin && !updateWin.isDestroyed()) updateWin.close();
  updateWin = null;
}

function armUpdatePillTimer(ms) {
  if (updateWinTimer) clearTimeout(updateWinTimer);
  updateWinTimer = setTimeout(closeUpdatePill, ms);
}

// kind: offer | error | installing (same pill as the correction suggestion)
function showUpdatePill(kind) {
  closeUpdatePill();
  const win = new BrowserWindow({
    width: 620,
    height: 96,          // room for the pill's soft shadow
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    type: 'toolbar',
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  updateWin = win;
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, 'update.html'));
  whenShowable(win, () => {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const { x, y, width, height } = display.workArea;
    const b = win.getBounds();
    win.setPosition(x + Math.round((width - b.width) / 2), y + height - b.height - 32);
    win.webContents.send('set-theme', currentTheme(), currentGas());
    win.webContents.send('update-data', {
      kind, version: update.version, size: update.size, canInstall: CAN_SELF_UPDATE,
      lang: config.app_language === 'en' ? 'en' : 'de',
    });
    win.showInactive();
  });
  armUpdatePillTimer(kind === 'installing' ? 10_000 : 15_000);
  win.on('closed', () => { if (updateWin === win) closeUpdatePill(); });
}

onIpc('update-hover', (_, hovering) => {
  if (!updateWin || updateWin.isDestroyed()) return;
  updateWin.setIgnoreMouseEvents(!hovering, { forward: true });
  if (hovering) { if (updateWinTimer) clearTimeout(updateWinTimer); updateWinTimer = null; }
  else armUpdatePillTimer(5000);
});

onIpc('update-action', (_, action) => {
  if (action === 'check') checkForUpdate(true);
  else if (action === 'status') pushUpdateStatus();
  else if (action === 'dismiss') closeUpdatePill();
  else if (action === 'install') {
    startUpdate();
    // The pill confirms the download, then gets out of the way.
    if (updateWin && !updateWin.isDestroyed()) armUpdatePillTimer(3000);
  }
});

// ── Main Window ──
function sendToWindow(win, channel, ...args) {
  if (win && !win.isDestroyed()) {
    try { win.webContents.send(channel, ...args); } catch (_) { /* window closing */ }
  }
}

// NoType itself: what you work with, apart from the settings. view: 'start'
// (the default), 'dictations', 'dictionary' or a view an extension brings.
function openMain(view) {
  if (mainWin && !mainWin.isDestroyed()) {
    if (view) whenLoaded(mainWin, () => sendToWindow(mainWin, 'show-view', view));
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.show();
    mainWin.focus();
    return;
  }
  const area = screen.getPrimaryDisplay().workAreaSize;
  const win = new BrowserWindow({
    width: Math.min(1280, area.width),
    height: Math.min(820, area.height),
    minWidth: 1010,
    minHeight: 620,
    show: false,
    resizable: true,
    frame: false,
    backgroundColor: wallColor(),
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWin = win;
  win.loadFile(path.join(__dirname, 'main-window.html'), { query: { view: view || 'start' } });
  whenShowable(win, () => {
    sendToWindow(win, 'set-theme', currentTheme(), currentGas());
    sendToWindow(win, 'app-lang', config.app_language || 'de');
    win.show();
  });
  win.on('maximize', () => pushMainState({ maximized: true }));
  win.on('unmaximize', () => pushMainState({ maximized: false }));
  win.on('closed', () => { if (mainWin === win) mainWin = null; });
}

// The main window asks once for everything and then gets what changed.
function pushMainState(patch) { sendToWindow(mainWin, 'main-state', patch); }

function mainModel() {
  return modelLoaded && modelInfo ? { model: modelInfo.model, device: modelInfo.device } : null;
}

function mainRescue() {
  return { items: rescueItems.map(i => ({ id: i.id, started: i.started, seconds: i.seconds })), running: rescueRunning };
}

function mainStats() {
  return { ...statsByDate, [todayStats.date]: todayBucket() };
}

function mainConfig() {
  return {
    keep: keepDictations(), hotkey: dictateHotkey(), hold: (config.mode || 'hold_to_speak') === 'hold_to_speak',
    overlay: { style: config.overlay_style, accent: config.overlay_accent, color: config.overlay_color },
  };
}

onIpc('main-get-state', () => {
  pushMainState({
    ...mainConfig(),
    version: app.getVersion(),
    status: !modelLoaded && trayStatus === 'ready' ? (modelFailure ? 'failed' : 'loading') : trayStatus,
    model: mainModel(),
    failure: modelFailure,
    rescue: mainRescue(),
    history: clipboardHistory,
    stats: mainStats(),
    dictionary: Array.isArray(config.dictionary) ? config.dictionary : [],
    vocab: config.initial_prompt || '',
    learn: config.learn_corrections !== false,
    maximized: !!(mainWin && !mainWin.isDestroyed() && mainWin.isMaximized()),
  });
});

// The buttons in the title bar of the window they are in.
onIpc('main-window', (event, action) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  if (action === 'minimize') win.minimize();
  else if (action === 'maximize') { if (win.isMaximized()) win.unmaximize(); else win.maximize(); }
  else if (action === 'close') win.close();
});

handleIpc('dictations-count', () => clipboardHistory.length);
handleIpc('recordings-count', () => rescueItems.length);

// One dictation by its time, or all of them.
onIpc('dictation', (_, action, time) => {
  if (action === 'copy') {
    const entry = clipboardHistory.find(e => e.time === time);
    if (entry) clipboard.writeText(entry.text);
    return;
  }
  if (action === 'delete') clipboardHistory = clipboardHistory.filter(e => e.time !== time);
  else if (action === 'clear') clipboardHistory = [];
  else return;
  historySaver.schedule();
  updateTray(trayStatus);
  pushMainState({ history: clipboardHistory });
});

onIpc('rescue-action', (_, action, id) => {
  if (action === 'run') runRescue(String(id));
  else if (action === 'open') { if (rescueDir) shell.openPath(rescueDir); }
  else if (action === 'delete') sendToPython('rescue_delete');
});

// ── Extensions ──
// NoType itself dictates. What goes beyond that is an extension: a folder in
// userData/extensions with its own backend part, main process part and pages
// (lib/extensions.js knows the format, docs/extensions.md describes it). It
// runs with NoType's rights, and it never stands in the way of dictating:
// whatever it throws ends up in the log.
//
// The library is a folder of them that comes with NoType. They run from there,
// so an update of NoType is one of theirs too; `extensions_library` names the
// ones the user wants.
let extensions = [];              // running: { id, dir, manifest, hooks, on, handle }
let extensionFolders = [];        // every one that was there at the start: { dir, id, manifest | error, installed, library }
let extensionLibrary = [];        // what the library offers: { dir, id, manifest }
const extensionsBroken = new Set();
let extensionPack = '';           // the file picked in the settings, until it is confirmed

function extensionsRoot() { return path.join(USER_DATA_DIR, 'extensions'); }
function libraryRoot() {
  return IS_PACKAGED ? path.join(process.resourcesPath, 'library') : process.env.NOTYPE_LIBRARY || path.join(ROOT_DIR, 'library');
}

function loadExtensions() {
  const root = extensionsRoot();
  extensionFiles.settle(root);
  extensionLibrary = extensionFiles.scan(libraryRoot()).filter((x) => {
    if (x.error) console.error(`Library: ${x.id} can't run: ${x.error}`);
    return !x.error;
  });
  extensionFolders = extensionFiles.scan(root).map((x) => ({ ...x, installed: true }));
  // A run from the source folder takes the ones next to it, before installed ones.
  if (!IS_PACKAGED) {
    const own = extensionFiles.scan(process.env.NOTYPE_EXTENSIONS || path.join(ROOT_DIR, 'extensions'));
    extensionFolders = [...own, ...extensionFolders.filter((x) => !own.some((o) => o.id === x.id))];
  }
  // A name from the library is taken: nothing else runs in its place.
  extensionFolders = [
    ...extensionLibrary.filter((x) => libraryChosen().includes(x.id)).map((x) => ({ ...x, library: true })),
    ...extensionFolders.filter((x) => !extensionLibrary.some((l) => l.id === x.id)),
  ];
  const off = extensionsOff();
  for (const { id, dir, manifest, error } of extensionFolders) {
    if (error) { console.error(`Extension ${id} can't run: ${error}`); continue; }
    if (off.includes(id)) continue;
    const x = { id, dir, manifest, hooks: {}, on: {}, handle: {} };
    config = { ...manifest.config, ...config };
    try {
      if (manifest.main) x.hooks = require(path.join(dir, manifest.main)).activate(extensionHost(x)) || {};
      extensions.push(x);
      console.log(`✓ Extension ${id} ${manifest.version}`);
    } catch (e) {
      extensionsBroken.add(id);
      console.error(`Extension ${id} could not be loaded:`, e);
    }
  }
}

function extensionsOff() { return Array.isArray(config.extensions_off) ? config.extensions_off : []; }
function libraryChosen() { return Array.isArray(config.extensions_library) ? config.extensions_library : []; }

// An extension's own window lies outside the app folder once installed and
// cannot name NoType's fonts by itself: it gets them here.
function giveFonts(win) {
  if (!win || win.isDestroyed()) return;
  const face = (family, file) => `@font-face { font-family: '${family}'; font-weight: 100 900; font-display: block; `
    + `src: url('${pathToFileURL(path.join(__dirname, 'assets', 'fonts', file)).href}') format('woff2'); }`;
  whenLoaded(win, () => win.webContents
    .insertCSS(face('Geist', 'geist.woff2') + face('Geist Mono', 'geist-mono.woff2'))
    .catch(() => { /* closed meanwhile */ }));
}

// What NoType offers an extension in the main process.
function extensionHost(x) {
  const named = (which) => (which === 'main' ? mainWin : which === 'settings' ? settingsWin : which);
  return {
    api: extensionFiles.API,
    dir: x.dir,
    dataDir: USER_DATA_DIR,
    preload: PRELOAD,
    config: () => config,
    lang: appLang,
    modelFailed: () => !modelLoaded && !!modelFailure,
    // To its backend part.
    send: (command, data) => sendToPython(command, data),
    // To its scripts in a window: 'main', 'settings' or one of its own.
    sendTo: (win, type, data) => sendToWindow(named(win), 'ext', x.id, type, data),
    // From there: notype.extension(id).send(type, …) and .invoke(type, …).
    on: (type, fn) => { x.on[type] = fn; },
    handle: (type, fn) => { x.handle[type] = fn; },
    window: (which) => { const w = named(which); return w && !w.isDestroyed() ? w : null; },
    // Font, theme and language for a window of its own.
    dress: (win) => {
      giveFonts(win);
      sendToWindow(win, 'set-theme', currentTheme(), currentGas());
      sendToWindow(win, 'app-lang', config.app_language || 'de');
    },
    // Shows a window of its own once its page listens: messages sent earlier are lost.
    whenShowable: (win, run) => whenShowable(win, run),
    // message: [title, what to do now]; action: a name for its action() hook.
    toast: (message, kind, action) => showToast(message, kind, null, action ? `ext:${x.id}:${action}` : null),
    openMain: (view) => openMain(view),
    openSettings: (pane) => openSettings(pane),
    retryModel: () => retryModelLoad(),
    refreshTray: () => updateTray(trayStatus),
  };
}

function askExtension(x, hook, ...args) {
  if (!x || typeof x.hooks[hook] !== 'function') return null;
  try { return x.hooks[hook](...args) || null; } catch (e) {
    console.error(`Extension ${x.id}, ${hook}:`, e);
    return null;
  }
}

// Asks all of them, returns the answers there were.
function askExtensions(hook, ...args) {
  return extensions.map((x) => askExtension(x, hook, ...args)).filter(Boolean);
}

// Only the main window, the settings and the extension's own windows (pages
// from its folder, which the navigation guard keeps there) may talk to it.
function extensionFor(event, id) {
  const x = extensions.find((e) => e.id === id);
  if (!x) return null;
  if (allowSender('ext', senderPage(event, appWindows()))) return x;
  const frame = event.senderFrame;
  if (frame && !frame.parent && isAppFile(frame.url, x.dir)) return x;
  console.warn(`IPC to extension ${x.id} from a foreign window dropped`);
  return null;
}
ipcMain.on('ext', (event, id, type, ...args) => {
  const x = extensionFor(event, id);
  if (!x || !Object.hasOwn(x.on, type)) return;
  try { x.on[type](...args); } catch (e) { console.error(`Extension ${id}, ${type}:`, e); }
});
ipcMain.handle('ext-invoke', (event, id, type, ...args) => {
  const x = extensionFor(event, id);
  return x && Object.hasOwn(x.handle, type) ? x.handle[type](...args) : null;
});

// The settings the running extensions brought, with their defaults: what a
// page may save besides NoType's own.
function extensionDefaults() { return Object.assign({}, ...extensions.map((x) => x.manifest.config)); }

// The scripts and styles a page loads after its own.
onIpc('ext-assets', (event) => {
  const page = senderPage(event, appWindows()) === 'settings.html' ? 'settings' : 'main';
  const url = (x, rel) => pathToFileURL(path.join(x.dir, rel)).href;
  event.returnValue = extensions.filter((x) => x.manifest.ui[page]).map((x) => ({
    id: x.id,
    icon: extensionFiles.iconOf(x.dir, x.manifest),
    styles: x.manifest.ui[page].styles.map((rel) => url(x, rel)),
    scripts: x.manifest.ui[page].scripts.map((rel) => url(x, rel)),
  }));
});

// ── Extensions: the settings pane ──
// state: 'on' | 'off' | 'error' is what runs now, next: 'on' | 'off' |
// 'install' | 'update' | 'remove' what the next start changes.
function extensionsState() {
  const off = extensionsOff();
  const chosen = libraryChosen();
  const waiting = extensionFiles.pending(extensionsRoot());
  const isRunning = (id) => extensions.some((x) => x.id === id);
  // One from the library that was given up is gone at once, unless it still runs.
  const there = extensionFolders.filter((x) => !x.library || chosen.includes(x.id) || isRunning(x.id));
  const items = there.map(({ id, dir, manifest, error, installed, library }) => {
    const running = isRunning(id);
    const wanted = !off.includes(id);
    const later = installed && waiting[id];
    const shown = manifest || { name: id, description: '', version: '' };
    const broken = extensionsBroken.has(id);
    return {
      id, name: shown.name, description: shown.description, version: shown.version,
      state: error || broken ? 'error' : running ? 'on' : 'off',
      error: error || '',
      icon: extensionFiles.iconOf(dir, manifest),
      wanted, installed: !!(installed || library), library: !!library,
      view: running && manifest.ui.main.scripts.length > 0,
      next: library && !chosen.includes(id) ? 'remove'
        : later ? (later.remove ? 'remove' : 'update')
        : error || wanted === running || (broken && wanted) ? '' : wanted ? 'on' : 'off',
      nextVersion: later && later.manifest ? later.manifest.version : '',
    };
  });
  for (const [id, { manifest }] of Object.entries(waiting)) {
    if (!manifest || items.some((i) => i.id === id)) continue;
    items.push({
      id, name: manifest.name, description: manifest.description, version: manifest.version,
      icon: extensionFiles.iconOf(path.join(extensionsRoot(), `${id}.new`), manifest),
      state: 'off', error: '', wanted: !off.includes(id), installed: true, next: 'install', nextVersion: '',
    });
  }
  const library = [];
  for (const { id, dir, manifest } of extensionLibrary) {
    if (items.some((i) => i.id === id)) continue;
    const { name, description, version } = manifest;
    const shown = { id, name, description, version, icon: extensionFiles.iconOf(dir, manifest), library: true };
    if (!chosen.includes(id)) library.push(shown);
    else items.push({ ...shown, state: 'off', error: '', wanted: !off.includes(id), installed: true, next: 'install', nextVersion: '' });
  }
  return { items, library, restart: items.some((i) => i.next && !(i.next === 'install' && !i.wanted)) };
}

// In a list of ids in the settings or not.
function setExtension(key, id, isIn) {
  const list = (Array.isArray(config[key]) ? config[key] : []).filter((x) => x !== id);
  config[key] = isIn ? [...list, id] : list;
  writeConfigToDisk();
  sendToPython('save_config', { [key]: config[key] });
}
const inLibrary = (id) => extensionLibrary.some((x) => x.id === id);

handleIpc('extensions', async (_, action, id) => {
  const root = extensionsRoot();
  try {
    if (action === 'pick') {
      const options = {
        properties: ['openFile'],
        filters: [{ name: 'NoType', extensions: [extensionFiles.PACK_EXT, 'zip'] }],
      };
      const parent = settingsWin && !settingsWin.isDestroyed() ? settingsWin : null;
      const res = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
      if (res.canceled || !res.filePaths[0]) return null;
      const { manifest } = extensionFiles.openPack(res.filePaths[0]);
      if (inLibrary(manifest.id)) throw Object.assign(new Error(`${manifest.id} is in the library`), { code: 'library' });
      extensionPack = res.filePaths[0];
      const there = extensionFolders.find((x) => x.id === manifest.id && x.manifest);
      return {
        pack: {
          id: manifest.id, name: manifest.name, description: manifest.description,
          version: manifest.version, replaces: there ? there.manifest.version : '',
        },
      };
    }
    if (action === 'install' && extensionPack) {
      const file = extensionPack;
      extensionPack = '';
      setExtension('extensions_off', extensionFiles.install(file, root).id, false);
    } else if (action === 'on' || action === 'off') {
      setExtension('extensions_off', String(id), action === 'off');
    } else if (action === 'add' && inLibrary(String(id))) {
      setExtension('extensions_library', String(id), true);
      setExtension('extensions_off', String(id), false);
    } else if (action === 'remove') {
      if (inLibrary(String(id))) setExtension('extensions_library', String(id), false);
      else extensionFiles.remove(root, String(id));
      setExtension('extensions_off', String(id), false);
    } else if (action === 'keep') {
      if (inLibrary(String(id))) setExtension('extensions_library', String(id), true);
      else extensionFiles.keep(root, String(id));
    } else if (action === 'open') {
      openMain(String(id));
    } else if (action === 'guide') {
      shell.openExternal(EXTENSION_GUIDE_URL);
    }
    return extensionsState();
  } catch (e) {
    console.error(`Extensions, ${action}:`, e.message);
    return { ...extensionsState(), failed: e.code || 'write' };
  }
});
// Restarted from the settings: back to where the user was.
onIpc('restart-app', () => {
  app.relaunch({ args: [...process.argv.slice(1).filter((a) => !a.startsWith('--open=')), '--open=extensions'] });
  quitApp();
});

// ── App Lifecycle ──
function quitApp() {
  quitRequested = true;  // suppress backend auto-restart
  historySaver.flush();  // final synchronous write, drops the pending debounced one
  // An extension may have something to finish: `lead` ms before the backend
  // is told, `wait` ms until it has to be gone.
  const need = askExtensions('quit');
  setTimeout(() => sendToPython('quit'), Math.max(0, ...need.map((n) => n.lead || 0)));
  globalShortcut.unregisterAll();
  setTimeout(() => {
    if (pythonProcess) try { pythonProcess.kill(); } catch (e) {}
    if (overlayWin) try { overlayWin.close(); } catch (e) {}
    if (settingsWin) try { settingsWin.close(); } catch (e) {}
    if (tray) try { tray.destroy(); } catch (e) {}
    app.quit();
  }, Math.min(10_000, Math.max(500, ...need.map((n) => n.wait || 0))));
}

// ── Navigation & permissions ──
// Every window shows one local page and has no links out. Nothing may
// navigate it elsewhere or open new windows; the update pill's release page
// opens from the main process (shell.openExternal), not from a page.
app.on('web-contents-created', (_, contents) => {
  // DevTools (dev runs) load their own devtools:// pages.
  if (contents.getType() === 'devtools') return;
  contents.on('will-navigate', (e, url) => {
    if (!isSameDocument(contents.getURL(), url)) {
      e.preventDefault();
      console.warn('Blocked navigation away from the app page');
    }
  });
  // Sub-frames: only the settings page's overlay preview (overlay.html).
  contents.on('will-frame-navigate', (e) => {
    if (!e.isMainFrame && !isAppFile(e.url, __dirname)) e.preventDefault();
  });
  contents.setWindowOpenHandler(() => {
    console.warn('Blocked a new window from an app page');
    return { action: 'deny' };
  });
});

function installPermissionHandler() {
  // Permission requests: the microphone (audio only) for the mic tests in
  // settings and setup; every other request and every other page is refused.
  // Synchronous permission checks keep Electron's default.
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const pageUrl = (details && details.requestingUrl) || contents.getURL();
    callback(allowPermission(permission, pageUrl, details, __dirname));
  });
}

app.whenReady().then(() => {
  installPermissionHandler();
  initPaths();
  mainLog.start(USER_DATA_DIR);
  loadConfig();
  loadExtensions();
  syncThemeSource();
  loadHistory();
  // A PC that stays on still lets old dictations go on time.
  setInterval(() => {
    if (!pruneHistory()) return;
    historySaver.schedule();
    updateTray(trayStatus);
    pushMainState({ history: clipboardHistory });
  }, 3600 * 1000);
  // Overlay is created lazily on the first recording (showOverlay) so no
  // transparent always-on-top compositor surface exists until actually needed.
  createTrayWithRetry();
  startPython();
  startBackendWatchdog();
  initUpdater();
  // Register hotkeys immediately – globalShortcut doesn't depend on the Python backend.
  // The backend may later push an updated config that re-registers via `config_saved`.
  registerHotkeys();

  // First launch: guided setup (mic → hotkey → model → test). Tray and
  // backend are already starting, so the wizard's test step works for real.
  if (!config.first_run_complete) setTimeout(openOnboarding, 600);
  else if (process.argv.includes('--open=extensions')) openSettings('extensions');

  // React to system theme changes (Win11 light/dark switch)
  nativeTheme.on('updated', broadcastTheme);
  powerMonitor.on('suspend', onSuspend);
  powerMonitor.on('resume', onResume);
  powerMonitor.on('unlock-screen', onResume);
  // Push the initial theme once windows are ready
  setTimeout(broadcastTheme, 200);

  console.log('✓ NoType Electron app ready');
});

// When a second instance tries to launch, just open this one.
app.on('second-instance', () => openMain());

app.on('window-all-closed', (e) => e.preventDefault());
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('before-quit', () => sendToPython('quit'));
