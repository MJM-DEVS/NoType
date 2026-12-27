// Who may send what over IPC, and which settings a save may write. No
// electron import: unit-tested with `node --test`.

// Channel -> the pages (HTML files in the app folder) that send it. A message
// from any other window, or on a channel not listed here, is dropped.
const CHANNEL_PAGES = {
  'save-config': ['settings.html', 'onboarding.html', 'main-window.html'],
  'get-config': ['settings.html', 'onboarding.html'],
  'list-devices': ['settings.html', 'onboarding.html'],
  'list-models': ['settings.html', 'onboarding.html'],
  'hotkey-capture': ['settings.html', 'onboarding.html'],
  'overlay-pointer': ['overlay.html'],
  'overlay-stop': ['overlay.html'],
  'open-onboarding': ['settings.html'],
  'close-onboarding': ['onboarding.html'],
  'open-settings': ['onboarding.html', 'main-window.html'],
  'retry-model': ['settings.html', 'onboarding.html', 'main-window.html'],
  'main-get-state': ['main-window.html'],
  'main-window': ['main-window.html', 'settings.html'],
  'dictation': ['main-window.html'],
  'dictations-count': ['settings.html'],
  'recordings-count': ['settings.html'],
  'rescue-action': ['main-window.html'],
  'extensions': ['settings.html'],
  'ext-assets': ['settings.html', 'main-window.html'],
  // Plus an extension's own windows, see extensionFor() in main.js.
  'ext': ['settings.html', 'main-window.html'],
  'ext-invoke': ['settings.html', 'main-window.html'],
  'restart-app': ['settings.html'],
  'close-settings': ['settings.html'],
  'agent-test': ['settings.html'],
  'ollama-status': ['settings.html'],
  'ollama-setup': ['settings.html'],
  'ollama-update': ['settings.html'],
  'close-toast': ['toast.html'],
  'toast-hover': ['toast.html'],
  'toast-action': ['toast.html'],
  'suggest-hover': ['suggest.html'],
  'suggest-answer': ['suggest.html'],
  'update-hover': ['update.html'],
  'update-action': ['update.html', 'settings.html'],
};

const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// The page whose window sent an IPC message, else null. `windows` maps each
// page to the BrowserWindow (or null) main.js opened it in. Matching the
// sender's identity, not its URL, sidesteps how a file: URL spells the
// install folder (%, spaces, case). Only the top frame counts; that it still
// shows its page is the navigation guard's job (main.js, lib/guards.js).
function senderPage(event, windows) {
  try {
    const frame = event.senderFrame;
    if (!frame || frame.parent) return null;
    for (const [page, win] of Object.entries(windows)) {
      if (win && !win.isDestroyed() && win.webContents.id === event.sender.id) return page;
    }
  } catch (_) { /* frame or window torn down meanwhile */ }
  return null;
}

function allowSender(channel, page) {
  return !!page && has(CHANNEL_PAGES, channel) && CHANNEL_PAGES[channel].includes(page);
}

// Settings a page may save, with a rough type each: the defaults in main.js
// and config.py plus what settings.html and onboarding.html send.
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const T = {
  string: (v) => typeof v === 'string',
  bool: (v) => typeof v === 'boolean',
  number: (v) => Number.isFinite(v),
  stringOrNull: (v) => v === null || typeof v === 'string',
  numberOrNull: (v) => v === null || Number.isFinite(v),
  stringOrNumber: (v) => typeof v === 'string' || Number.isFinite(v),
  // [{ from, to }]
  dictionary: (v) => Array.isArray(v) && v.every((e) => isObj(e) && typeof e.from === 'string' && typeof e.to === 'string'),
  // [{ code, share? }]
  languages: (v) => Array.isArray(v) && v.every((e) => isObj(e) && typeof e.code === 'string'
    && (e.share === undefined || e.share === null || Number.isFinite(e.share))),
  strings: (v) => Array.isArray(v) && v.every((e) => typeof e === 'string'),
};

const CONFIG_TYPES = {
  language: T.string,
  languages: T.languages,
  app_language: T.string,
  model_size: T.string,
  hotkey: T.string,
  mode: T.string,
  autostart: T.bool,
  update_check: T.bool,
  auto_language_detect: T.bool,
  spoken_punctuation: T.bool,
  overlay_enabled: T.bool,
  overlay_style: T.string,
  overlay_position: T.string,
  overlay_accent: T.string,
  overlay_color: T.string,
  overlay_size: T.string,
  overlay_radio_case: T.string,
  overlay_theme: T.string,
  overlay_sounds: T.bool,
  initial_prompt: T.string,
  dictionary: T.dictionary,
  learn_corrections: T.bool,
  keep_dictations: T.bool,
  command_enabled: T.bool,
  command_hotkey: T.string,
  agent_enabled: T.bool,
  agent_hotkey: T.string,
  agent_url: T.string,
  agent_token: T.string,
  agent_send_context: T.bool,
  cleanup_mode: T.string,
  llm_model: T.string,
  llm_min_words: T.number,
  insert_method: T.string,
  mic_device_name: T.stringOrNull,
  mic_device_index: T.numberOrNull,
  mic_keep_ready: T.bool,
  extensions_library: T.strings,
  extensions_off: T.strings,
  mute_while_dictating: T.bool,
  rescue_audio: T.bool,
  ai_context: T.bool,
  live_preview_enabled: T.bool,
  success_toast: T.bool,
  gpu_safe_mode: T.bool,
  first_run_complete: T.bool,
  beam_size: T.stringOrNumber,   // the select sends 'auto' | '1' | '5' …
  compute_type: T.string,
  vad_sensitivity: T.number,
};

// A setting an extension brought: the same kind of value as its default.
// With null as the default it may be anything.
function likeDefault(value, def) {
  if (def === null) return value !== undefined;
  if (Array.isArray(def)) return Array.isArray(value);
  if (typeof def === 'object') return isObj(value);
  return typeof value === typeof def && (typeof value !== 'number' || Number.isFinite(value));
}

// Keeps the known keys with a fitting type. `extra` holds the settings of the
// running extensions with their defaults. `rejected` holds only key names
// (cut short): the values may be dictation text or a token.
function filterConfig(input, extra = {}) {
  if (!isObj(input)) return { config: null, rejected: [] };
  const config = {}, rejected = [];
  for (const key of Object.keys(input)) {
    const fits = has(CONFIG_TYPES, key) ? CONFIG_TYPES[key](input[key])
      : has(extra, key) && likeDefault(input[key], extra[key]);
    if (fits) config[key] = input[key];
    else rejected.push(key.slice(0, 40).replace(/[^\w.-]/g, '?'));
  }
  return { config, rejected };
}

module.exports = { CHANNEL_PAGES, CONFIG_TYPES, senderPage, allowSender, filterConfig };
