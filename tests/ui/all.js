// npm run test:ui: the UI runs, all at the same time, each in an Electron of its
// own with its own userData. One line per run, plus whatever failed.
//
//   npm run test:ui -- core wizard     only these
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const RUNS = ['core', 'wizard', 'library'];
const wanted = process.argv.slice(2);
const unknown = wanted.filter((m) => !RUNS.includes(m));
if (unknown.length) { console.error(`No such run: ${unknown.join(', ')}. There are: ${RUNS.join(', ')}`); process.exit(2); }

const electron = require(require.resolve('electron', { paths: [path.join(__dirname, '..', '..', 'electron')] }));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;   // VS Code's terminal sets it

const run = (mode) => new Promise((done) => {
  const at = Date.now();
  const child = spawn(electron, [path.join(__dirname, 'ui_harness.js'), `--${mode}`], { env, cwd: path.join(__dirname, '..', '..', 'electron') });
  let out = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { out += d; });
  child.on('close', (code) => {
    const count = (word) => (out.match(new RegExp(`^  ${word}  `, 'gm')) || []).length;
    console.log(`${code ? 'FAILED' : 'ok    '}  ${mode.padEnd(10)} ${count('PASS')} passed, ${count('FAIL')} failed, ${Math.round((Date.now() - at) / 1000)} s`);
    if (code) console.log(out.split('\n').filter((l) => /^ {2}(FAIL|CONSOLE|UNCAUGHT|UNHANDLED)|^(CRASHED|TIMEOUT|STOP)/.test(l)).join('\n') || out.slice(-2000));
    fs.writeFileSync(path.join(__dirname, 'out', `${mode}.log`), out);
    done(code);
  });
});
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
Promise.all((wanted.length ? wanted : RUNS).map(run)).then((codes) => process.exit(codes.some(Boolean) ? 1 : 0));
