const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { start, scrubHome } = require('../lib/main-log');

test('errors and warnings land in main.log, plain output does not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notype-log-'));
  const shown = [];
  const target = { log: () => {}, warn: (...a) => shown.push(a), error: (...a) => shown.push(a) };
  const stop = start(dir, { target });
  target.error('Hotkey is taken:', 'Ctrl+X');
  target.warn(path.join(os.homedir(), 'x'));
  target.log('nothing');
  stop();
  target.error('after the end');
  const log = fs.readFileSync(path.join(dir, 'main.log'), 'utf8').trim().split('\n');
  assert.strictEqual(log.length, 2);
  assert.match(log[0], /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d ERROR: Hotkey is taken: Ctrl\+X$/);
  assert.ok(log[1].endsWith(`WARNING: ~${path.sep}x`));
  assert.strictEqual(shown.length, 3);
  fs.rmSync(dir, { recursive: true });
});

test('the log starts over when it is full and keeps one old file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notype-log-'));
  const target = { log() {}, warn() {}, error() {} };
  const stop = start(dir, { target, maxBytes: 300 });
  for (let i = 0; i < 40; i++) target.error('line', i);
  stop();
  assert.ok(fs.statSync(path.join(dir, 'main.log')).size <= 300);
  assert.ok(fs.statSync(path.join(dir, 'main.log.1')).size <= 300);
  assert.match(fs.readFileSync(path.join(dir, 'main.log'), 'utf8'), /line 39/);
  fs.rmSync(dir, { recursive: true });
});

test('a log that cannot be written breaks nothing', () => {
  const target = { log() {}, warn() {}, error() {} };
  const stop = start(path.join(os.tmpdir(), 'notype-not-there', 'x'), { target });
  assert.doesNotThrow(() => target.error('x'));
  stop();
});

test('the home folder is ~ in every spelling', () => {
  const home = 'C:\\Users\\Somebody';
  assert.strictEqual(scrubHome('C:\\Users\\Somebody\\a C:/Users/Somebody/b "C:\\\\Users\\\\Somebody"', home), '~\\a ~/b "~"');
});
