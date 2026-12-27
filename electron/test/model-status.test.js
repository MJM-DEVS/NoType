// A model that could not be loaded: classification (mirror of
// speech_engine.load_failure_code), the copy in both languages, and the
// settings defaults that caused it on machines without an NVIDIA GPU.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const {
  TEXT, CODES, RETRY_FIRST, failureCode, backendFailure, normalizeFailure, failureText, failureAction,
} = require('../lib/model-status');

const FLOAT16_ON_CPU = 'Requested float16 compute type, but the target device or backend do not '
  + 'support efficient float16 computation.';

test('error messages are classified like the backend does', () => {
  // Same cases as tests/test_speech_engine.py::test_load_failure_code.
  const cases = [
    ['Model download failed (Systran/faster-whisper-small): Name or service not known', 'download'],
    ['Loading the model got stuck (no progress for 600 s)', 'stuck'],
    ['Speech engine ended while loading (exit code 3221225477)', 'crashed'],
    ['Speech engine ended while loading (exit code 1)', 'crashed'],
    ['Speech engine is gone: [Errno 32] Broken pipe', 'crashed'],
    ['Speech engine ended while loading (exit code 3221225501)', 'cpu_unsupported'],
    ['Speech engine ended while loading (exit code -4)', 'cpu_unsupported'],
    ['Fatal Python error: Illegal instruction', 'cpu_unsupported'],
    ['Speech engine ended while loading (exit code 3221225781)', 'runtime'],
    ['DLL load failed while importing _ext: The specified module could not be found.', 'runtime'],
    ["No module named 'ctranslate2'", 'runtime'],
    ['Library cublas64_12.dll is not found or cannot be loaded', 'runtime'],
    ['Could not start the speech engine: [WinError 2]', 'runtime'],
    ['Applying the VAD filter requires the onnxruntime package', 'runtime'],
    ['[ONNXRuntimeError] : 3 : NO_SUCHFILE : Load model from ~/AppData/Local/Programs/NoType/'
      + "resources/backend/_internal/faster_whisper/assets/silero_vad_v6.onnx failed:File doesn't exist",
    'runtime'],
    [`${FLOAT16_ON_CPU} (model small on cpu, tried int8, float32)`, 'compute_type'],
    ['CUDA failed with error out of memory', 'memory'],
    ['std::bad_alloc', 'memory'],
    ["Speech engine failed while loading (KeyError: 'download')", 'other'],
    ['', 'other'],
    [null, 'other'],
  ];
  for (const [message, code] of cases) assert.strictEqual(failureCode(message), code, message);
  // Exit codes count whole, as on the Python side.
  assert.strictEqual(failureCode('Speech engine ended while loading (exit code 32212255010)'), 'crashed');
  assert.strictEqual(failureCode('Speech engine ended while loading (exit code -41)'), 'crashed');
});

test('the toast offers "Try again" where loading again helps, else the settings', () => {
  for (const code of ['download', 'stuck', 'crashed', 'runtime', 'backend']) {
    assert.strictEqual(failureAction({ code }), 'model:retry', code);
  }
  for (const code of ['compute_type', 'memory', 'cpu_unsupported', 'other']) {
    assert.strictEqual(failureAction({ code }), 'settings:speech', code);
  }
  assert.strictEqual(failureAction({ message: 'Loading the model got stuck' }), 'model:retry');
  assert.strictEqual(failureAction(null), 'settings:speech');
  assert.ok(RETRY_FIRST.every((code) => CODES.includes(code)));
});

test('hints that come with "Try again" mention it', () => {
  for (const code of ['download', 'stuck', 'crashed', 'backend']) {
    assert.ok(TEXT.de[code].includes(TEXT.de.retry), `de.${code}`);
    assert.ok(TEXT.en[code].includes(TEXT.en.retry), `en.${code}`);
  }
});

test('the toast gets the next step without the CPU note', () => {
  const text = failureText({ code: 'stuck', device: 'cpu', gpu: null }, 'de');
  assert.strictEqual(text.step, TEXT.de.stuck);
  assert.strictEqual(text.hint, `${TEXT.de.cpu} ${TEXT.de.stuck}`);
  assert.strictEqual(text.retry, 'Erneut versuchen');
  assert.strictEqual(failureText({ code: 'stuck' }, 'en').retry, 'Try again');
  // A backend that keeps crashing is not about the GPU.
  assert.strictEqual(failureText({ code: 'backend', gpu: null }, 'de').hint, TEXT.de.backend);
});

test('a backend that gave up is worded by how it ended', () => {
  // backend.exe quarantined by a virus scanner: the start fails (ENOENT on
  // Windows, close code -4058), restarting it never helps.
  assert.deepStrictEqual(backendFailure(-4058, 'ENOENT'),
    { code: 'runtime', message: 'Backend could not be started (ENOENT)' });
  assert.strictEqual(backendFailure(-4092, 'EACCES').code, 'runtime');   // blocked from running
  assert.strictEqual(backendFailure(null, 'EPERM').code, 'runtime');     // thrown by spawn()
  assert.strictEqual(backendFailure(null, 'UNKNOWN').code, 'runtime');   // e.g. ERROR_VIRUS_INFECTED
  // Exit codes as Node reports them on Windows (unsigned NTSTATUS).
  assert.deepStrictEqual(backendFailure(3221225781, null),                // 0xC0000135, DLL not found
    { code: 'runtime', message: 'Backend exited (exit code 3221225781)' });
  assert.strictEqual(backendFailure(3221225501, null).code, 'cpu_unsupported');   // 0xC000001D, no AVX
  assert.strictEqual(backendFailure(1, null).code, 'backend');            // a Python exception
  assert.strictEqual(backendFailure(3221225477, null).code, 'backend');   // 0xC0000005, access violation
  assert.strictEqual(backendFailure(null, 'EMFILE').code, 'backend');
  for (const exit of [[-4058, 'ENOENT'], [3221225501, null], [1, null]]) {
    const failure = normalizeFailure(backendFailure(...exit));
    assert.ok(CODES.includes(failure.code));
    assert.ok(!failureText(failure, 'de').hint.startsWith(TEXT.de.cpu));   // not about the GPU
  }
});

test('every code has copy in German and English', () => {
  assert.deepStrictEqual(Object.keys(TEXT.de).sort(), Object.keys(TEXT.en).sort());
  for (const lang of ['de', 'en']) {
    for (const code of CODES) assert.ok(TEXT[lang][code], `${lang}.${code}`);
  }
});

test('the hint is a next step, not only "pick another model"', () => {
  for (const lang of ['de', 'en']) {
    assert.match(TEXT[lang].compute_type, /Auto/);
    assert.match(TEXT[lang].other, /Auto/);
    assert.match(TEXT[lang].other, /notype\.log/);
  }
});

test('model_failed data is kept, a bare error message is classified', () => {
  const sent = { code: 'download', message: 'x', model: 'small', device: 'cpu', gpu: null };
  assert.deepStrictEqual(normalizeFailure(sent),
    { code: 'download', message: 'x', model: 'small', device: 'cpu', gpu: null, noGpu: true });
  const bare = normalizeFailure({ message: 'Loading the model got stuck' });
  assert.strictEqual(bare.code, 'stuck');
  assert.strictEqual(bare.noGpu, false);   // a bare error says nothing about the GPU
  assert.strictEqual(normalizeFailure({ code: 'nonsense', message: 'std::bad_alloc' }).code, 'memory');
  assert.strictEqual(normalizeFailure(null).code, 'other');
  // Normalizing twice changes nothing (main.js passes it on to the windows).
  assert.deepStrictEqual(normalizeFailure(normalizeFailure(sent)), normalizeFailure(sent));
  assert.deepStrictEqual(normalizeFailure(bare), bare);
});

test('without an NVIDIA GPU the hint says NoType runs on the processor', () => {
  const noGpu = failureText({ code: 'stuck', device: 'cpu', gpu: null }, 'de');
  assert.ok(noGpu.hint.startsWith(TEXT.de.cpu));
  assert.strictEqual(noGpu.title, TEXT.de.title);
  const en = failureText({ code: 'stuck', device: null, gpu: null }, 'en');
  assert.ok(en.hint.startsWith(TEXT.en.cpu));
  const withGpu = failureText({ code: 'stuck', device: 'cpu', gpu: 'RTX 4070' }, 'en');
  assert.strictEqual(withGpu.hint, TEXT.en.stuck);
  const onCuda = failureText({ code: 'other', device: 'cuda', gpu: null }, 'en');
  assert.strictEqual(onCuda.hint, TEXT.en.other);
  assert.strictEqual(failureText({ message: 'x' }, 'en').hint, TEXT.en.other);
});

test('an unknown language falls back to German', () => {
  assert.strictEqual(failureText({ code: 'memory' }, 'fr').hint, TEXT.de.memory);
});

// ── settings.html: the quantization default ──

const settings = fs.readFileSync(path.join(__dirname, '..', 'settings.html'), 'utf-8').replace(/\r\n/g, '\n');

test('quantization offers Auto first and never defaults to float16', () => {
  const select = settings.match(/<select id="computeSelect">([\s\S]*?)<\/select>/);
  assert.ok(select, 'computeSelect not found');
  const values = [...select[1].matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
  assert.strictEqual(values[0], 'auto');
  assert.ok(values.includes('float16') && values.includes('int8'));
  assert.doesNotMatch(settings, /compute_type \|\| 'float16'/);
  assert.match(settings, /const want = cfg\.compute_type \|\| 'auto';/);
});

test('the new strings exist in both languages of each page', () => {
  for (const key of ['speech.quant.auto', 'speech.quant.f16', 'speech.quant.i8f16', 'speech.quant.desc']) {
    assert.strictEqual(settings.split(`'${key}':`).length - 1, 2, key);
  }
  const onboarding = fs.readFileSync(path.join(__dirname, '..', 'onboarding.html'), 'utf-8').replace(/\r\n/g, '\n');
  assert.strictEqual(onboarding.split("'s.failed':").length - 1, 2);
  const mainWindow = fs.readFileSync(path.join(__dirname, '..', 'main-window.html'), 'utf-8').replace(/\r\n/g, '\n');
  assert.strictEqual(mainWindow.split('stFailed:').length - 1, 2);
  for (const page of [settings, onboarding, mainWindow]) {
    assert.match(page, /<script src="lib\/model-status\.js"><\/script>/);
  }
});

test('settings and setup guide offer "Try again" while the model failed', () => {
  assert.match(settings, /<button class="btn-sm" id="modelRetryBtn" type="button" hidden>/);
  assert.match(settings, /retry\.hidden = state !== 'failed';/);
  assert.match(settings, /window\.notype\.retryModel\(\)/);
  const onboarding = fs.readFileSync(path.join(__dirname, '..', 'onboarding.html'), 'utf-8').replace(/\r\n/g, '\n');
  assert.match(onboarding, /<button class="btn-sm" id="retryBtn" type="button" hidden>/);
  assert.match(onboarding, /\$\('retryBtn'\)\.hidden = testState !== 'failed'/);
  assert.match(onboarding, /window\.notype\.retryModel\(\)/);
});

test('main.js wires "Try again" to the backend, the toast and the tray', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf-8').replace(/\r\n/g, '\n');
  assert.match(main, /onIpc\('retry-model', \(\) => retryModelLoad\(\)\);/);
  assert.match(main, /else if \(action === 'model:retry'\) retryModelLoad\(\);/);
  assert.match(main, /sendToPython\('retry_model'\)/);
  assert.match(main, /\{ label: T\.failedRetry, click: \(\) => retryModelLoad\(\) \}/);
  assert.strictEqual(main.split('actRetry:').length - 1, 2);
  assert.strictEqual(main.split('failedRetry:').length - 1, 2);
  // A backend that gave up after crashing is a failure, not "loading".
  assert.match(main, /const failure = backendFailure\(code, spawnError\);/);
  // Too little graphics memory is worded as such, in both languages.
  assert.match(main, /data\.code === 'memory' \? trayT\(\)\.gpuFallbackMemory : trayT\(\)\.gpuFallback/);
  assert.strictEqual(main.split('gpuFallbackMemory:').length - 1, 2);
  // The backend handles the command.
  const backend = fs.readFileSync(path.join(__dirname, '..', '..', 'backend.py'), 'utf-8').replace(/\r\n/g, '\n');
  assert.match(backend, /elif cmd == "retry_model":\n\s+self\.handle_retry_model\(\)/);
});

test('the model status badge is not reset by the i18n pass', () => {
  // applyI18n rewrites every [data-i18n] element: with that attribute the
  // badge went back to "Lädt …" after the model was ready.
  assert.match(settings, /<span class="status-badge loading" id="modelStatus">/);
});

// ── Main window, red dot, packaging ──

test('the main window shows a failed model, not "Ready"', () => {
  // renderStatus() falls back to "Ready" for a status it doesn't know.
  const mainWindow = fs.readFileSync(path.join(__dirname, '..', 'main-window.html'), 'utf-8').replace(/\r\n/g, '\n');
  assert.match(mainWindow, /failed: L\.stFailed/);
  assert.match(mainWindow, /\.status\[data-state="failed"\] \.status-dot \{ background: var\(--danger\); \}/);
  assert.match(mainWindow, /<button class="btn-sm" id="statusRetry" type="button" hidden><\/button>/);
  assert.match(mainWindow, /api\.retryModel\(\)/);
  // Any of the three alone brings the line up to date.
  const render = /if \(\[([^\]]*)\]\.some\(\(k\) => k in p\)\) renderStatus\(\);/.exec(mainWindow);
  for (const key of ['status', 'model', 'failure']) assert.ok(render[1].includes(`'${key}'`), key);
  // main.js hands it on: at the first request and with every tray change.
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf-8').replace(/\r\n/g, '\n');
  assert.match(main, /status: !modelLoaded && trayStatus === 'ready' \? \(modelFailure \? 'failed' : 'loading'\) : trayStatus,/);
  assert.match(main, /pushMainState\(\{ status, model: mainModel\(\), failure: modelFailure, rescue: mainRescue\(\) \}\);/);
  const preload = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf-8').replace(/\r\n/g, '\n');
  assert.match(preload, /retryModel: \(\) => ipcRenderer\.send\('retry-model'\)/);
  assert.match(preload, /onModelFailed: \(callback\) => sub\('model-failed'/);
  assert.match(preload, /onModelLoading: \(callback\) => sub\('model-loading'/);
});

test('what runs in an extension keeps the red tray dot, also while the model failed', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf-8').replace(/\r\n/g, '\n');
  const update = /function updateTray\(status\) \{([\s\S]*?)\n\}/.exec(main)[1];
  assert.match(update, /if \(!modelLoaded && status === 'ready'\) status = modelFailure \? 'failed' : 'loading';/);
  assert.match(update, /const dot = status === 'recording' \|\| running\.length \? colors\.recording : status === 'failed' \? colors\.failed : null;/);
  // The order matters: the extensions are asked before the failure shows.
  assert.ok(update.indexOf("askExtensions('tray')") < update.indexOf('const dot ='));
});

test('the packaged app carries lib/', () => {
  // main.js requires ./lib/…; without it in build.files the installed app
  // does not start.
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf-8'));
  assert.ok(pkg.build.files.includes('lib/**'));
  assert.ok(pkg.build.files.includes('extension-loader.js'));
});
