const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ext = require('../lib/extensions');
const { zip, pack } = require('../../tools/pack_extension');

const quiet = { error() {} };
const settle = (root, options) => ext.settle(root, { tries: 2, wait: 5, log: quiet, ...options });
const manifest = (more = {}) => ({ id: 'probe', api: ext.API, version: '1.0.0', name: 'Probe', main: 'main.js', ...more });

function room(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notype-ext-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'extensions');
  return {
    dir, root,
    packed(name, files) {
      const file = path.join(dir, `${name}.${ext.PACK_EXT}`);
      fs.writeFileSync(file, zip(Object.entries(files).map(([n, text]) => ({ name: n, data: Buffer.from(typeof text === 'string' ? text : JSON.stringify(text)) }))));
      return file;
    },
    read: (...rel) => fs.readFileSync(path.join(root, ...rel), 'utf8'),
    list: () => (fs.existsSync(root) ? fs.readdirSync(root).sort() : []),
  };
}

test('both halves speak the same API version', () => {
  const python = fs.readFileSync(path.join(__dirname, '..', '..', 'extensions.py'), 'utf8');
  assert.strictEqual(Number(/^API = (\d+)/m.exec(python)[1]), ext.API);
});

test('a manifest is checked before anything of it runs', () => {
  assert.strictEqual(ext.checkManifest(manifest()).prefix, 'probe_');
  const fails = (raw, code) => assert.throws(() => ext.checkManifest(raw), (e) => e.code === code, JSON.stringify(raw));
  fails(null, 'manifest');
  fails([], 'manifest');
  fails(manifest({ id: '../weg' }), 'manifest');
  fails(manifest({ id: 'Groß' }), 'manifest');
  fails(manifest({ api: ext.API + 1 }), 'api');
  fails(manifest({ api: undefined }), 'api');
  fails(manifest({ main: '../../main.js' }), 'manifest');
  fails(manifest({ backend: 'C:/x.py' }), 'manifest');
  fails(manifest({ prefix: 'Oha' }), 'manifest');
  fails(manifest({ ui: { main: { scripts: ['ok.js', '../weg.js'] } } }), 'manifest');
  fails(manifest({ ui: { settings: { styles: 'x.css' } } }), 'manifest');
  // Its defaults never stand in for one of NoType's own settings.
  fails(manifest({ config: { probe_a: 1, hotkey: 'ctrl+q' } }), 'manifest');
});

test('installing takes effect at the next start', (t) => {
  const r = room(t);
  assert.deepStrictEqual(ext.scan(r.root), []);
  ext.install(r.packed('a', { 'extension.json': manifest(), 'main.js': 'eins', 'ui/x.js': 'x' }), r.root);
  assert.deepStrictEqual(r.list(), ['probe.new']);
  assert.deepStrictEqual(ext.scan(r.root), [], 'not running yet');
  assert.strictEqual(ext.pending(r.root).probe.manifest.version, '1.0.0');
  settle(r.root);
  assert.deepStrictEqual(r.list(), ['probe']);
  assert.deepStrictEqual(ext.scan(r.root).map((x) => [x.id, x.manifest.version]), [['probe', '1.0.0']]);
  assert.strictEqual(r.read('probe', 'ui', 'x.js'), 'x');
  assert.deepStrictEqual(ext.pending(r.root), {});
});

test('an update replaces everything of the old version', (t) => {
  const r = room(t);
  ext.install(r.packed('a', { 'extension.json': manifest(), 'main.js': 'eins', 'alt.js': 'x' }), r.root);
  settle(r.root);
  ext.install(r.packed('b', { 'extension.json': manifest({ version: '1.1.0' }), 'main.js': 'zwei' }), r.root);
  assert.strictEqual(r.read('probe', 'main.js'), 'eins', 'the running version stays whole');
  settle(r.root);
  assert.deepStrictEqual(fs.readdirSync(path.join(r.root, 'probe')).sort(), ['extension.json', 'main.js']);
  assert.strictEqual(r.read('probe', 'main.js'), 'zwei');
  assert.deepStrictEqual(r.list(), ['probe']);
});

test('removing, and taking it back', (t) => {
  const r = room(t);
  const file = r.packed('a', { 'extension.json': manifest(), 'main.js': 'eins' });
  ext.install(file, r.root);
  settle(r.root);
  ext.remove(r.root, 'probe');
  assert.deepStrictEqual(ext.pending(r.root), { probe: { remove: true } });
  ext.keep(r.root, 'probe');
  assert.deepStrictEqual(ext.pending(r.root), {});
  settle(r.root);
  assert.deepStrictEqual(r.list(), ['probe']);
  ext.remove(r.root, 'probe');
  settle(r.root);
  assert.deepStrictEqual(r.list(), []);
  // One that never started just goes, and installing takes a removal back.
  ext.install(file, r.root);
  ext.remove(r.root, 'probe');
  assert.deepStrictEqual(r.list(), []);
  ext.install(file, r.root);
  settle(r.root);
  ext.remove(r.root, 'probe');
  ext.install(file, r.root);
  settle(r.root);
  assert.deepStrictEqual(r.list(), ['probe']);
  // Nothing but an id ever reaches the disk.
  fs.writeFileSync(path.join(r.dir, 'wichtig'), 'x');
  ext.remove(r.root, '../wichtig');
  assert.ok(fs.existsSync(path.join(r.dir, 'wichtig')));
});

test('a folder still in use: the old version stays whole and runs on', (t) => {
  const r = room(t);
  ext.install(r.packed('a', { 'extension.json': manifest(), 'main.js': 'eins' }), r.root);
  settle(r.root);
  ext.install(r.packed('b', { 'extension.json': manifest({ version: '2.0.0' }), 'main.js': 'zwei' }), r.root);
  const real = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (path.basename(from) === 'probe') throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return real(from, to);
  };
  try { settle(r.root); } finally { fs.renameSync = real; }
  assert.strictEqual(ext.scan(r.root)[0].manifest.version, '1.0.0');
  assert.strictEqual(ext.pending(r.root).probe.manifest.version, '2.0.0');
  settle(r.root);
  assert.strictEqual(ext.scan(r.root)[0].manifest.version, '2.0.0');
  assert.deepStrictEqual(r.list(), ['probe']);
});

test('files that are no extension say which kind of wrong they are', (t) => {
  const r = room(t);
  const fails = (file, code) => {
    assert.throws(() => ext.install(file, r.root), (e) => e.code === code, code);
    assert.deepStrictEqual(r.list(), [], 'nothing is left behind');
  };
  const text = path.join(r.dir, 'x.notypeext');
  fs.writeFileSync(text, 'Hallo');
  fails(text, 'pack');
  fails(path.join(r.dir, 'fehlt'), 'pack');
  fails(r.packed('b', { 'liesmich.txt': 'x' }), 'manifest');
  fails(r.packed('c', { 'extension.json': '{' }), 'manifest');
  fails(r.packed('d', { 'extension.json': manifest({ api: 99 }) }), 'api');
});

test('a broken folder is listed, not loaded', (t) => {
  const r = room(t);
  for (const name of ['probe', 'anders', 'leer', 'Ignoriert']) fs.mkdirSync(path.join(r.root, name), { recursive: true });
  for (const name of ['probe', 'anders']) fs.writeFileSync(path.join(r.root, name, 'extension.json'), JSON.stringify(manifest()));
  assert.deepStrictEqual(ext.scan(r.root).map((x) => [x.id, x.error || 'ok']), [['anders', 'manifest'], ['leer', 'manifest'], ['probe', 'ok']]);
});

test('the pack tool only takes what pack.json names', (t) => {
  const r = room(t);
  const src = path.join(r.dir, 'probe');
  fs.mkdirSync(path.join(src, 'backend', '__pycache__'), { recursive: true });
  fs.mkdirSync(path.join(src, 'bau'), { recursive: true });
  const put = (rel, text) => fs.writeFileSync(path.join(src, rel), text);
  put('extension.json', JSON.stringify(manifest({ backend: 'backend/x.py' })));
  put('pack.json', JSON.stringify({ files: ['main.js', 'backend'], from: { 'bin/h.exe': 'bau/h.exe' } }));
  put('main.js', '1'); put('backend/x.py', '2'); put('backend/__pycache__/x.pyc', '3'); put('bau/h.exe', '4'); put('privat.md', '5');
  const made = pack(src, r.dir);
  assert.deepStrictEqual(made.files, ['extension.json', 'main.js', 'backend/x.py', 'bin/h.exe']);
  assert.strictEqual(path.basename(made.file), 'NoType-Probe-1.0.0.notypeext');
  const first = fs.readFileSync(made.file);
  assert.ok(first.equals(fs.readFileSync(pack(src, r.dir).file)), 'the same bytes every time');
  put('pack.json', JSON.stringify({ files: ['main.js'] }));
  assert.throws(() => pack(src, r.dir), /pack\.json leaves it out/);
});

test('a zip with the folder around it installs the same', (t) => {
  const r = room(t);
  const around = r.packed('around', { 'probe-main/': '', 'probe-main/extension.json': manifest(), 'probe-main/main.js': 'eins', 'probe-main/ui/x.js': 'x' });
  ext.install(around, r.root);
  settle(r.root);
  assert.strictEqual(r.read('probe', 'main.js'), 'eins');
  assert.strictEqual(r.read('probe', 'ui', 'x.js'), 'x');
  // Something next to the folder: then it isn't one around everything.
  const beside = r.packed('beside', { 'probe/extension.json': manifest(), 'probe/main.js': 'eins', 'readme.txt': 'x' });
  assert.throws(() => ext.openPack(beside), (e) => e.code === 'manifest');
});

test('an icon is an SVG inside the folder, and a small one', (t) => {
  const r = room(t);
  const dir = path.join(r.dir, 'probe');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'icon.svg'), '<svg/>');
  assert.strictEqual(ext.iconOf(dir, manifest({ icon: 'icon.svg' })), `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`);
  assert.strictEqual(ext.iconOf(dir, manifest()), '');
  assert.strictEqual(ext.iconOf(dir, manifest({ icon: 'gone.svg' })), '');
  fs.writeFileSync(path.join(dir, 'big.svg'), 'x'.repeat(33 * 1024));
  assert.strictEqual(ext.iconOf(dir, manifest({ icon: 'big.svg' })), '');
  for (const icon of ['../icon.svg', 'icon.png']) {
    assert.throws(() => ext.checkManifest(manifest({ icon })), (e) => e.code === 'manifest', icon);
  }
});

test('the library is complete: every one runs, and all it names is there', () => {
  const root = path.join(__dirname, '..', '..', 'library');
  const found = ext.scan(root);
  assert.ok(found.length);
  const prefixes = new Set();
  for (const { id, dir, manifest: m, error } of found) {
    assert.ok(!error, `${id}: ${error}`);
    assert.ok(!prefixes.has(m.prefix), `${id} shares its prefix`);
    prefixes.add(m.prefix);
    const parts = [m.icon, m.main, m.backend, ...Object.values(m.ui || {}).flatMap((u) => [...(u.scripts || []), ...(u.styles || [])])];
    for (const file of parts.filter(Boolean)) assert.ok(fs.existsSync(path.join(dir, file)), `${id}: ${file}`);
    for (const lang of ['de', 'en']) {
      assert.ok(m.name[lang] && m.description[lang], `${id} without ${lang}`);
      assert.ok(!/[–—]/.test(m.name[lang] + m.description[lang]), `${id}: a dash in ${lang}`);
    }
  }
});
