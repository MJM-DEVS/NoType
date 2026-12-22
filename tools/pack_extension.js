// Makes the one file that NoType installs an extension from (a zip).
//
//   node tools/pack_extension.js extensions/quote            into dist/
//   node tools/pack_extension.js extensions/quote <folder>
//
// What goes in stands in the extension's pack.json, everything else stays out:
//   files   files and folders, as they are
//   from    { name in the pack: file in the source folder }, for built things
// extension.json always goes in, and gets checked the way NoType does it.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { crc32, safeName } = require('../electron/lib/unzip');
const { PACK_EXT, checkManifest, openPack, textOf } = require('../electron/lib/extensions');

// files: [{ name, data }]. The same input gives the same bytes: no clock.
function zip(files) {
  const DAY = 0x21;   // 1980-01-01, the first day a zip knows
  const parts = [], directory = [];
  let at = 0;
  for (const { name, data } of files) {
    const id = Buffer.from(name, 'utf8');
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x800, 6);   // the name is UTF-8
    head.writeUInt16LE(8, 8);
    head.writeUInt16LE(DAY, 12);
    head.writeUInt32LE(crc32(data), 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(id.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    head.copy(entry, 6, 4, 30);     // the same fields, two bytes further on
    entry.writeUInt32LE(at, 42);
    parts.push(head, id, packed);
    directory.push(entry, id);
    at += head.length + id.length + packed.length;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}

function collect(dir) {
  const recipe = JSON.parse(fs.readFileSync(path.join(dir, 'pack.json'), 'utf8'));
  const names = [];
  const walk = (rel) => {
    const full = path.join(dir, rel);
    if (!fs.statSync(full).isDirectory()) { names.push([rel, full]); return; }
    for (const name of fs.readdirSync(full).sort()) {
      if (name !== '__pycache__' && !name.startsWith('.')) walk(`${rel}/${name}`);
    }
  };
  for (const rel of ['extension.json', ...(recipe.files || [])]) walk(rel);
  for (const [name, rel] of Object.entries(recipe.from || {})) names.push([name, path.join(dir, rel)]);
  return names.map(([name, full]) => {
    if (!safeName(name)) throw new Error(`NoType would not take this name: ${name}`);
    return { name, data: fs.readFileSync(full) };
  });
}

// Returns { file, manifest, files }.
function pack(dir, outDir) {
  const files = collect(dir);
  const manifest = checkManifest(JSON.parse(files[0].data.toString('utf8')));
  const has = new Set(files.map((f) => f.name));
  const named = [manifest.backend, manifest.main, ...Object.values(manifest.ui).flatMap((p) => [...p.scripts, ...p.styles])];
  for (const rel of named.filter(Boolean)) {
    if (!has.has(rel)) throw new Error(`extension.json names ${rel}, pack.json leaves it out`);
  }
  fs.mkdirSync(outDir, { recursive: true });
  const title = textOf(manifest.name, 'en').replace(/[^\w-]+/g, '-');
  const file = path.join(outDir, `NoType-${title}-${manifest.version}.${PACK_EXT}`);
  fs.writeFileSync(file, zip(files));
  openPack(file).files.forEach((f) => f.data());   // reads back whole
  return { file, manifest, files: [...has] };
}

module.exports = { zip, pack };

if (require.main === module) {
  const [dir, out = path.join(__dirname, '..', 'dist')] = process.argv.slice(2);
  if (!dir) { console.error('node tools/pack_extension.js <extension folder> [output folder]'); process.exit(2); }
  const made = pack(path.resolve(dir), path.resolve(out));
  console.log(`${made.file} (${(fs.statSync(made.file).size / 1024).toFixed(0)} KB)`);
  for (const name of made.files) console.log(`  ${name}`);
}
