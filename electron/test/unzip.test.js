const test = require('node:test');
const assert = require('node:assert');
const { unzip, safeName } = require('../lib/unzip');
const { zip } = require('../../tools/pack_extension');

const file = (name, text = 'x') => ({ name, data: Buffer.from(text) });

test('reads back what the pack tool wrote', () => {
  const long = 'Umlaute: äöü ß\n'.repeat(5000);
  const files = unzip(zip([file('extension.json', '{}'), file('backend/ä.py', long), file('leer.txt', '')]));
  assert.deepStrictEqual(files.map((f) => f.name), ['extension.json', 'backend/ä.py', 'leer.txt']);
  assert.strictEqual(files[1].data().toString('utf8'), long);
  assert.strictEqual(files[2].data().length, 0);
});

test('no name leads out of the folder', () => {
  for (const name of ['../a', 'a/../../b', '/a', 'C:/a', 'a\\b', '..', 'a/./b', 'a//b', 'a:b', 'a/b ', 'a.', 'a\x00b', '']) {
    assert.strictEqual(safeName(name), false, JSON.stringify(name));
    if (name) assert.throws(() => unzip(zip([file(name)])), /unsafe name/, JSON.stringify(name));
  }
  for (const name of ['a', 'a/b.c', '.hidden', 'ui/main-window.js', 'a b/ä.txt']) assert.ok(safeName(name), name);
});

test('two names that are one file on Windows', () => {
  assert.throws(() => unzip(zip([file('Main.js'), file('main.js')])), /a name twice/);
});

test('what is no zip, damaged, cut off or too large', () => {
  assert.throws(() => unzip(Buffer.from('not a zip')), /no directory/);
  assert.throws(() => unzip(Buffer.alloc(0)), /no directory/);
  const whole = zip([file('a.txt', 'Hallo zusammen, das ist ein Text.')]);
  const damaged = Buffer.from(whole);
  damaged[30 + 5 + 4] ^= 0xff;
  assert.throws(() => unzip(damaged)[0].data());
  assert.throws(() => unzip(whole.subarray(0, whole.length - 30)));
  assert.throws(() => unzip(zip([file('a', '12345'), file('b', '12345')]), { maxBytes: 9 }), /too large/);
  assert.throws(() => unzip(zip([file('a'), file('b')]), { maxFiles: 1 }), /too many files/);
});

test('a size that lies does not unpack more than it says', () => {
  const buf = zip([file('a.txt', 'A'.repeat(100_000))]);
  const entry = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  buf.writeUInt32LE(10, entry + 24);
  assert.throws(() => unzip(buf)[0].data());
});
