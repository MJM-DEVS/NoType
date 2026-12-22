// Extensions: what NoType can do beyond dictating comes as a folder with an
// extension.json, installed from one file (a zip) into
// %APPDATA%\NoType\extensions\<id>. This module knows the folder and the
// manifest, main.js runs what is in there, extensions.py does the same for
// the backend.
//
// Installing and removing only leaves a note ("<id>.new", "<id>.remove"). It
// is carried out at the next start, before anything is loaded: a running
// extension holds its own files.
const fs = require('fs');
const path = require('path');
const { unzip } = require('./unzip');

const API = 1;                      // same number as in extensions.py
const MANIFEST = 'extension.json';
const PACK_EXT = 'notypeext';
const ID = /^[a-z][a-z0-9-]{1,39}$/;
const PAGES = ['main', 'settings'];

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function textOf(value, lang) {
  if (isObject(value)) return String(value[lang] || value.de || value.en || '');
  return String(value || '');
}

// A path inside the extension's folder, as it stands in a manifest.
function insidePath(rel) {
  return typeof rel === 'string' && rel.length > 0
    && rel.split('/').every((part) => part && part !== '.' && part !== '..' && !/[\\:]/.test(part));
}

// What the manifest says, checked. Throws with a code: 'manifest' (not an
// extension or a broken one) or 'api' (made for another NoType).
function checkManifest(raw) {
  const fail = (code, why) => Object.assign(new Error(`${MANIFEST}: ${why}`), { code });
  if (!isObject(raw)) throw fail('manifest', 'not an object');
  if (typeof raw.id !== 'string' || !ID.test(raw.id)) throw fail('manifest', 'bad id');
  if (raw.api !== API) throw fail('api', `made for API ${raw.api}, this is ${API}`);
  const prefix = raw.prefix === undefined ? `${raw.id}_` : raw.prefix;
  if (typeof prefix !== 'string' || !/^[a-z][a-z0-9-]*_$/.test(prefix)) throw fail('manifest', 'bad prefix');
  for (const entry of ['backend', 'main']) {
    if (raw[entry] !== undefined && !insidePath(raw[entry])) throw fail('manifest', `bad ${entry}`);
  }
  const ui = {};
  for (const page of PAGES) {
    const part = isObject(raw.ui) && isObject(raw.ui[page]) ? raw.ui[page] : {};
    ui[page] = { scripts: part.scripts || [], styles: part.styles || [] };
    for (const list of Object.values(ui[page])) {
      if (!Array.isArray(list) || !list.every(insidePath)) throw fail('manifest', `bad ui.${page}`);
    }
  }
  if (raw.icon !== undefined && !(insidePath(raw.icon) && raw.icon.endsWith('.svg'))) throw fail('manifest', 'bad icon');
  const config = raw.config === undefined ? {} : raw.config;
  // Only its own settings: an extension's defaults never stand in for NoType's.
  if (!isObject(config) || !Object.keys(config).every((k) => k.startsWith(prefix))) throw fail('manifest', 'bad config');
  return {
    id: raw.id, version: String(raw.version || ''), name: raw.name || raw.id,
    description: raw.description || '', icon: raw.icon, prefix, backend: raw.backend, main: raw.main, ui, config,
  };
}

function readManifest(dir) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'));
  } catch (e) {
    throw Object.assign(new Error(`${MANIFEST}: ${e.code || 'not JSON'}`), { code: 'manifest' });
  }
  return checkManifest(raw);
}

// Its icon as a data: address, '' without one. The pages draw it as a mask in
// their own colour, and a mask from another folder is something they may not load.
function iconOf(dir, manifest) {
  if (!manifest || !manifest.icon) return '';
  try {
    const svg = fs.readFileSync(path.join(dir, manifest.icon));
    return svg.length <= 32 * 1024 ? `data:image/svg+xml;base64,${svg.toString('base64')}` : '';
  } catch (_) { return ''; }
}

// Every extension in a folder: [{ dir, id, manifest }], or `error` instead of
// a manifest for one that can't run.
function scan(root) {
  let names = [];
  try {
    names = fs.readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && ID.test(d.name)).map((d) => d.name).sort();
  } catch (_) { return []; }
  return names.map((name) => {
    const dir = path.join(root, name);
    try {
      const manifest = readManifest(dir);
      if (manifest.id !== name) throw Object.assign(new Error('folder and id differ'), { code: 'manifest' });
      return { dir, id: name, manifest };
    } catch (e) {
      return { dir, id: name, error: e.code || 'manifest' };
    }
  });
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Carries out the notes from the last run. After a restart the old backend
// may hold its files for a moment longer: a few tries, then the note stays
// for the next start and the old version keeps running.
function settle(root, { tries = 20, wait = 150, log = console } = {}) {
  let names = [];
  try { names = fs.readdirSync(root); } catch (_) { return; }
  const patiently = (what, fn) => {
    for (let i = 1; ; i++) {
      try { fn(); return true; } catch (e) {
        if (i >= tries) { log.error(`Extensions: ${what} has to wait for the next start (${e.code || e.message})`); return false; }
        sleep(wait);
      }
    }
  };
  for (const name of names) {
    const id = name.replace(/\.(new|old|remove)$/, '');
    if (id === name || !ID.test(id)) continue;
    const dir = path.join(root, id);
    const old = `${dir}.old`;
    // Moved aside first, in one step: a folder that is still in use stays
    // whole instead of losing half its files.
    const aside = () => {
      if (!fs.existsSync(dir)) return;
      fs.rmSync(old, { recursive: true, force: true });
      fs.renameSync(dir, old);
    };
    if (name.endsWith('.new')) {
      if (patiently(`the new version of ${id}`, () => { aside(); fs.renameSync(`${dir}.new`, dir); })) {
        fs.rmSync(`${dir}.remove`, { force: true });
      } else if (!fs.existsSync(dir) && fs.existsSync(old)) {
        try { fs.renameSync(old, dir); } catch (_) { /* the next start tries again */ }
      }
    } else if (name.endsWith('.remove') && !names.includes(`${id}.new`)) {
      if (patiently(`removing ${id}`, aside)) fs.rmSync(`${dir}.remove`, { force: true });
    }
    try { fs.rmSync(old, { recursive: true, force: true }); } catch (_) { /* next start */ }
  }
}

// What is in a pack, without installing it. Throws 'pack' (not a zip) or what
// checkManifest() says.
function openPack(file) {
  let files;
  try {
    files = unzip(fs.readFileSync(file));
  } catch (e) {
    throw Object.assign(new Error(e.message), { code: 'pack' });
  }
  // Zipped with its folder around it, as Windows and GitHub do it.
  const top = files.length ? files[0].name.split('/')[0] + '/' : '';
  if (files.some((f) => f.name === top + MANIFEST) && files.every((f) => f.name.startsWith(top))) {
    files = files.map((f) => ({ name: f.name.slice(top.length), data: () => f.data() }));
  }
  const manifest = files.find((f) => f.name === MANIFEST);
  if (!manifest) throw Object.assign(new Error(`no ${MANIFEST}`), { code: 'manifest' });
  let raw;
  try {
    raw = JSON.parse(manifest.data().toString('utf8'));
  } catch (_) {
    throw Object.assign(new Error(`${MANIFEST}: not JSON`), { code: 'manifest' });
  }
  return { manifest: checkManifest(raw), files };
}

// Unpacks into "<id>.new", ready for the next start.
function install(file, root) {
  const { manifest, files } = openPack(file);
  const target = path.join(root, `${manifest.id}.new`);
  const part = path.join(root, `${manifest.id}.part`);
  fs.rmSync(part, { recursive: true, force: true });
  try {
    for (const f of files) {
      const to = path.join(part, ...f.name.split('/'));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, f.data());
    }
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(part, target);
  } catch (e) {
    fs.rmSync(part, { recursive: true, force: true });
    throw Object.assign(new Error(e.message), { code: 'write' });
  }
  fs.rmSync(path.join(root, `${manifest.id}.remove`), { force: true });
  return manifest;
}

// Leaves the note. One that was never started (only "<id>.new") just goes.
function remove(root, id) {
  if (!ID.test(id)) return;
  fs.rmSync(path.join(root, `${id}.new`), { recursive: true, force: true });
  if (fs.existsSync(path.join(root, id))) fs.writeFileSync(path.join(root, `${id}.remove`), '');
}

// Takes the removal back, as long as it hasn't happened.
function keep(root, id) {
  if (ID.test(id)) fs.rmSync(path.join(root, `${id}.remove`), { force: true });
}

// What waits for the next start: { id: { manifest } | { remove: true } }.
function pending(root) {
  const out = {};
  let names = [];
  try { names = fs.readdirSync(root); } catch (_) { return out; }
  for (const name of names) {
    const id = name.replace(/\.(new|remove)$/, '');
    if (id === name || !ID.test(id)) continue;
    if (name.endsWith('.remove')) { if (!out[id]) out[id] = { remove: true }; continue; }
    try { out[id] = { manifest: readManifest(path.join(root, name)) }; } catch (_) { /* half a folder */ }
  }
  return out;
}

module.exports = { API, PACK_EXT, checkManifest, readManifest, iconOf, scan, settle, openPack, install, remove, keep, pending, textOf };
