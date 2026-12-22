// npm run check: does every script of the app and its extensions parse?
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const files = ['electron', 'extensions', 'library', 'tools'].flatMap((top) => {
  const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []).flatMap((e) => {
    if (e.name === 'node_modules') return [];
    const at = path.join(dir, e.name);
    return e.isDirectory() ? walk(at) : e.name.endsWith('.js') ? [at] : [];
  });
  return walk(path.join(root, top));
});
const bad = files.filter((file) => spawnSync(process.execPath, ['--check', file], { stdio: ['ignore', 'ignore', 'inherit'] }).status !== 0);
console.log(`${files.length - bad.length} of ${files.length} scripts parse`);
process.exit(bad.length ? 1 : 0);
