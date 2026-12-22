// settings.json edited by hand on Windows: read like config.py's
// decode_settings() does (tests/test_config.py has the Python side).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { decodeSettings, readSettings } = require('../lib/settings-decode');

const SETTINGS = { hotkey: 'ctrl+shift+space', initial_prompt: 'Jürgen Müller, Straße „Zitat“' };
const json = JSON.stringify(SETTINGS, null, 2);

const encoded = {
  utf8: Buffer.from(json, 'utf-8'),
  'utf8-bom': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(json, 'utf-8')]),
  'utf16-le': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(json, 'utf16le')]),
  'utf16-be': Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(json, 'utf16le').swap16()]),
  // Set-Content in Windows PowerShell: the ANSI code page (cp1252 here).
  cp1252: Buffer.from(json.replace('„', '\x84').replace('“', '\x93'), 'latin1'),
};

for (const [name, buf] of Object.entries(encoded)) {
  test(`${name} is read with its umlauts`, () => {
    assert.deepStrictEqual(JSON.parse(decodeSettings(buf)), SETTINGS);
  });
}

test('UTF-16 of odd length is broken, as config.py sees it', () => {
  const le = Buffer.concat([encoded['utf16-le'], Buffer.from([0])]);
  const be = Buffer.concat([encoded['utf16-be'], Buffer.from([0])]);
  assert.throws(() => decodeSettings(le), TypeError);
  assert.throws(() => decodeSettings(be), TypeError);
});

test('readSettings parses the file and throws for a broken one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notype-settings-'));
  try {
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, encoded['utf16-le']);
    assert.deepStrictEqual(readSettings(file), SETTINGS);
    fs.writeFileSync(file, '{not json');
    assert.throws(() => readSettings(file), SyntaxError);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('settings.json is only read through the decoder', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf-8');
  assert.match(main, /require\('\.\/lib\/settings-decode'\)/);
  assert.match(main, /readSettings\(_cfgPath\)/);        // GPU safe mode, at module load
  assert.match(main, /loadSettingsFile\(CONFIG_FILE\)/);       // the same decoder, plus the backups
  const { loadSettingsFile } = require('../lib/settings-file');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notype-decode-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, Buffer.from(JSON.stringify({ hotkey: 'f9', initial_prompt: 'Grüße' }), 'latin1'));
  const r = loadSettingsFile(file);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.strictEqual(r.source, file);
  assert.strictEqual(r.config.initial_prompt, 'Grüße');
  assert.doesNotMatch(main, /JSON\.parse\(fs\.readFileSync\((_cfgPath|CONFIG_FILE)/);
});
