const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Every on* subscription returns its unsubscribe function (callers that
// ignore it keep working as before).
function sub(channel, listener) {
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('notype', {
  // Receive messages from main process
  onAmplitude: (callback) => sub('amplitude', (_, val, bands) => callback(val, bands)),
  onRecordingStarted: (callback) => sub('recording-started', (_, opts) => callback(opts || {})),
  onRecordingLive: (callback) => sub('recording-live', () => callback()),
  onRecordingStopped: (callback) => sub('recording-stopped', () => callback()),
  onRecordingCancelled: (callback) => sub('recording-cancelled', () => callback()),
  onRecordingPaused: (callback) => sub('recording-paused', () => callback()),
  onRecordingResumed: (callback) => sub('recording-resumed', () => callback()),
  onTranscribing: (callback) => sub('transcribing', () => callback()),
  onTranscriptionDone: (callback) => sub('transcription-done', (_, data) => callback(data)),
  onSetTheme: (callback) => sub('set-theme', (_, theme, gas) => callback(theme, gas)),
  onSetStyle: (callback) => sub('set-style', (_, style, opts) => callback(style, opts || {})),
  onStatus: (callback) => sub('status', (_, msg) => callback(msg)),
  onModelReady: (callback) => sub('model-ready', (_, data) => callback(data)),
  // No model could be loaded ({ code, message, model, device, gpu, noGpu }),
  // and a (re)load that started.
  onModelFailed: (callback) => sub('model-failed', (_, data) => callback(data || {})),
  onModelLoading: (callback) => sub('model-loading', (_, data) => callback(data || {})),
  onConfig: (callback) => sub('config', (_, data) => callback(data)),
  onDevices: (callback) => sub('devices', (_, data) => callback(data)),
  onToastData: (callback) => sub('toast-data', (_, data) => callback(data)),
  // Settings: jump to a section (from a toast's "open" button).
  onShowPane: (callback) => sub('show-pane', (_, pane) => callback(String(pane || ''))),
  onOllamaStatus: (callback) => sub('ollama-status', (_, data) => callback(data)),
  onOllamaProgress: (callback) => sub('ollama-progress', (_, data) => callback(data)),
  onPreviewText: (callback) => sub('preview-text', (_, text) => callback(text)),
  onTranscribeStatus: (callback) => sub('transcribe-status', (_, data) => callback(data)),
  onPreviewEnabled: (callback) => sub('preview-enabled', (_, enabled) => callback(enabled)),
  onAppLang: (callback) => sub('app-lang', (_, lang) => callback(lang)),
  onModels: (callback) => sub('models', (_, data) => callback(data)),
  onBusy: (callback) => sub('busy', () => callback()),
  onOverlayLeaving: (callback) => sub('overlay-leaving', () => callback()),
  onAttachment: (callback) => sub('attachment', (_, data) => callback(data || {})),
  onSuggestData: (callback) => sub('suggest-data', (_, data) => callback(data)),
  onUpdateData: (callback) => sub('update-data', (_, data) => callback(data)),
  onUpdateStatus: (callback) => sub('update-status', (_, status) => callback(status)),
  // Agent hotkey: the text is on its way, the URL's answer, the settings test.
  onAgentSending: (callback) => sub('agent-sending', (_, data) => callback(data || {})),
  onAgentResult: (callback) => sub('agent-result', (_, data) => callback(data || {})),
  onAgentTestResult: (callback) => sub('agent-test-result', (_, data) => callback(data || {})),
  // Main window: its state (once in full, then what changed) and which view to show.
  onMainState: (callback) => sub('main-state', (_, patch) => callback(patch || {})),
  onShowView: (callback) => sub('show-view', (_, view) => callback(String(view || 'start'))),
  // Extensions: what this page loads on top ('main' | 'settings'), and an
  // extension's line to its own part in the main process.
  extensionAssets: (page) => ipcRenderer.sendSync('ext-assets', String(page)),
  extension: (id) => ({
    send: (type, ...args) => ipcRenderer.send('ext', String(id), String(type), ...args),
    invoke: (type, ...args) => ipcRenderer.invoke('ext-invoke', String(id), String(type), ...args),
    on: (callback) => sub('ext', (_, from, type, data) => {
      if (from === String(id)) callback(String(type), data === undefined || data === null ? {} : data);
    }),
  }),
  // Where a file dropped on the page or picked in it is.
  filePath: (file) => webUtils.getPathForFile(file),
  // Settings: 'list' | 'pick' | 'install' | 'add' | 'on' | 'off' | 'remove' | 'keep' | 'open' | 'guide'.
  extensions: (action, id) => ipcRenderer.invoke('extensions', String(action), id == null ? '' : String(id)),
  restartApp: () => ipcRenderer.send('restart-app'),

  // Send messages to main process
  // Title bar of the main window and the settings: 'minimize' | 'maximize' | 'close'.
  getMainState: () => ipcRenderer.send('main-get-state'),
  mainWindow: (action) => ipcRenderer.send('main-window', String(action)),
  // Dictations: 'copy' | 'delete' by their time, 'clear' for all of them.
  dictation: (action, time) => ipcRenderer.send('dictation', String(action), Number(time) || 0),
  // Saved recordings: 'run' by id, 'open' their folder, 'delete' all of them.
  rescueAction: (action, id) => ipcRenderer.send('rescue-action', String(action), id == null ? '' : String(id)),
  saveConfig: (config) => ipcRenderer.send('save-config', config),
  dictationsCount: () => ipcRenderer.invoke('dictations-count'),
  recordingsCount: () => ipcRenderer.invoke('recordings-count'),
  getConfig: () => ipcRenderer.send('get-config'),
  listDevices: () => ipcRenderer.send('list-devices'),
  listModels: () => ipcRenderer.send('list-models'),
  // No model could be loaded: load it once more ("Try again").
  retryModel: () => ipcRenderer.send('retry-model'),
  // While a page captures a new hotkey, the global shortcut must not fire.
  setHotkeyCapture: (active) => ipcRenderer.send('hotkey-capture', !!active),
  // The overlay lets clicks through, except on its stop button.
  overlayPointer: (on) => ipcRenderer.send('overlay-pointer', !!on),
  stopRecording: () => ipcRenderer.send('overlay-stop'),
  openOnboarding: () => ipcRenderer.send('open-onboarding'),
  closeOnboarding: () => ipcRenderer.send('close-onboarding'),
  openSettings: (pane) => ipcRenderer.send('open-settings', pane ? String(pane) : null),
  closeSettings: () => ipcRenderer.send('close-settings'),
  closeToast: () => ipcRenderer.send('close-toast'),
  // Error toasts: hovered (holds it open, takes clicks) and their one button.
  toastHover: (hovering) => ipcRenderer.send('toast-hover', !!hovering),
  toastAction: (action) => ipcRenderer.send('toast-action', String(action)),
  // Correction suggestion: learn the shown pairs, or dismiss (false).
  suggestAnswer: (learn) => ipcRenderer.send('suggest-answer', !!learn),
  suggestHover: (hovering) => ipcRenderer.send('suggest-hover', !!hovering),
  // Updates: 'check' | 'install' | 'dismiss' | 'status'
  updateAction: (action) => ipcRenderer.send('update-action', String(action)),
  updateHover: (hovering) => ipcRenderer.send('update-hover', !!hovering),
  ollamaStatus: () => ipcRenderer.send('ollama-status'),
  ollamaSetup: () => ipcRenderer.send('ollama-setup'),
  ollamaUpdate: () => ipcRenderer.send('ollama-update'),
  // Agent hotkey: POST a test body to { url, token } from the settings form.
  agentTest: (cfg) => ipcRenderer.send('agent-test', {
    url: String((cfg && cfg.url) || ''), token: String((cfg && cfg.token) || ''),
  }),
});
