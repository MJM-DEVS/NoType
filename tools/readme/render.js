'use strict';
// Makes the pictures in docs/assets from the app itself. Needs ffmpeg for the
// demo, and on Linux a display (xvfb-run). From electron/:
//
//   npx electron ../tests/ui/ui_harness.js --pictures     the windows and pills
//   npx electron ../tools/readme/render.js                all pictures
//   npx electron ../tools/readme/render.js banner demo    only these
//
// The scenes are in scenes.html. social-preview.png has to be uploaded by hand
// in the repository's settings on GitHub.
const { app, BrowserWindow } = require('electron');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

app.commandLine.appendSwitch('force-device-scale-factor', '2');
const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(ROOT, 'docs', 'assets');
const SHOTS = path.join(ROOT, 'tests', 'ui', 'out', 'pictures');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'notype-readme-'));
app.setPath('userData', path.join(ROOT, 'tests', 'ui', 'out', `userdata-readme-${process.pid}`));   // locked until we are gone
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// scene → file, width in pixels. The windows come in both designs: the README
// shows the one that fits the reader's GitHub theme.
const STILLS = {
  banner: ['banner.png', 1600],
  social: ['social-preview.png', 1280],
  styles: ['overlay-styles.png', 1600],
  learn: ['learns-your-words.png', 1600],
  command: ['command-mode.png', 1600],
};
const WINDOWS = {
  'main-window': 'main-start', 'settings-models': 'settings-speech', 'settings-overlay': 'settings-overlay',
  'settings-cleanup': 'settings-cleanup', dictionary: 'main-dictionary', extensions: 'settings-extensions',
  'audio-files': 'main-audio-files',
};

// Runs inside overlay.html: its own drawing, with a voice that keeps talking.
const PLAY = (o) => `(() => {
  let t = 0;
  window.voice = 1;
  demoTick = (dt) => {
    t += dt;
    const talk = (t % 1.9) < 1.62 ? 1 : 0;
    const env = window.voice * (${o.idle || o.stop ? 'talk * Math.pow(Math.abs(Math.sin(t * 13)), 1.4)' : '0.86 + 0.14 * Math.sin(t * 9)'});
    const f1 = 4 + 1.5 * Math.sin(t * 1.7), f2 = 9 + 2 * Math.sin(t * 1.1 + 1);
    for (let i = 0; i < NB; i++) {
      bandsIn[i] = clamp01(env * (0.95 * Math.exp(-((i - f1) ** 2) / 6) + 0.7 * Math.exp(-((i - f2) ** 2) / 8) + 0.25 * Math.exp(-((i - 14) ** 2) / 10) + 0.12) * (0.85 + 0.3 * Math.random()));
    }
    haveBands = true; levelIn = env * 0.4;
    ${o.stop ? `if (t > ${o.stop}) D.paused = true;` : ''}
  };
  ${o.idle ? '' : "timerText = () => '0:07';"}
  setState('idle');
  ${o.idle ? 'leaving();' : `recordingStarted({ command: ${!!o.command} }); setText(${JSON.stringify(o.text)}, 'live');`}
  return 0;
})()`;

async function open(scene, w, h) {
  const win = new BrowserWindow({
    width: w, height: h, useContentSize: true, show: false, frame: false, transparent: true, enableLargerThanScreen: true,
    webPreferences: { offscreen: true, backgroundThrottling: false },
  });
  win.webContents.setFrameRate(30);
  win.webContents.on('console-message', (_e, level, message) => { if (level > 2) console.error(message); });
  win.shot = null;
  win.webContents.on('paint', (_e, _r, img) => { win.shot = img; if (win.onframe) win.onframe(img); });
  await win.loadFile(path.join(__dirname, 'scenes.html'), { hash: scene });
  const box = await win.webContents.executeJavaScript(`document.fonts.ready.then(() => { const r = document.querySelector('.scene.on').getBoundingClientRect(); return [Math.ceil(r.width), Math.ceil(r.height)]; })`);
  win.setContentSize(...box);
  win.overlays = win.webContents.mainFrame.frames;
  for (const f of win.overlays) await f.executeJavaScript(PLAY(JSON.parse(f.name)));
  return win;
}

function save(img, file, width) {
  const size = img.getSize();
  const out = width && width !== size.width ? img.resize({ width, quality: 'best' }) : img;
  fs.writeFileSync(path.join(OUT, file), out.toPNG());
  console.log(file, out.getSize(), `${Math.round(fs.statSync(path.join(OUT, file)).size / 1024)} KB`);
}

async function still(scene, file, width) {
  const win = await open(scene, 1600, 900);
  await sleep(2600);                       // the characters need a moment to get going
  win.webContents.invalidate();
  await sleep(150);
  save(win.shot, file, width);
  win.destroy();
}

async function demo() {
  const win = await open('demo', 1200, 560);
  const [overlay] = win.overlays;
  const page = (code) => win.webContents.executeJavaScript(`${code}; 0`);
  const over = (code) => overlay.executeJavaScript(`${code}; 0`);
  await sleep(500);
  const frames = [];
  const t0 = Date.now();
  win.onframe = (img) => {
    const name = `f${String(frames.length).padStart(4, '0')}.jpg`;
    frames.push([name, Date.now() - t0]);
    fs.writeFileSync(path.join(TMP, name), img.toJPEG(97));
  };
  const said = 'The new design is done, I will send you the links this afternoon'.split(' ');
  win.webContents.invalidate();
  await sleep(900);
  await page(`document.getElementById('keys').classList.add('down')`);
  await over(`recordingStarted()`);
  await sleep(700);
  for (let i = 1; i <= said.length; i++) {
    await over(`setText(${JSON.stringify(said.slice(0, i).join(' '))}, 'live')`);
    await sleep(270);
  }
  await sleep(350);
  await page(`document.getElementById('keys').classList.remove('down')`);
  await over(`window.voice = 0, recordingStopped()`);
  await sleep(650);
  const text = 'The new design is done. I’ll send you the links this afternoon.';
  await page(`document.getElementById('typed').textContent = ${JSON.stringify(text)}`);
  await over(`transcriptionDone({ ok: true, text: ${JSON.stringify(text)} })`);
  await sleep(1500);
  await over(`leaving()`);
  await sleep(2300);
  win.onframe = null;
  const end = Date.now() - t0;
  win.destroy();
  save(require('electron').nativeImage.createFromPath(path.join(TMP, frames[Math.floor(frames.length * 0.5)][0])), 'hero.png', 1600);
  const list = frames.map(([f, t], i) => `file '${f}'\nduration ${(((frames[i + 1] || [0, end])[1] - t) / 1000).toFixed(3)}`).join('\n');
  fs.writeFileSync(path.join(TMP, 'list.txt'), `${list}\nfile '${frames[frames.length - 1][0]}'\n`);
  const EXACT = 'lanczos+accurate_rnd+full_chroma_int+full_chroma_inp';   // or the dark wall turns purple
  const ff = (...args) => { const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', 'list.txt', ...args], { cwd: TMP, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr || String(r.error)); };
  ff('-vf', `fps=15,scale=1200:-1:flags=${EXACT},format=rgb24,split[a][b];[a]palettegen=max_colors=160:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, path.join(OUT, 'demo.gif'));
  ff('-vf', `fps=30,scale=1600:-2:flags=${EXACT},format=yuv420p`, '-c:v', 'libx264', '-crf', '20', '-preset', 'slow', '-movflags', '+faststart', path.join(OUT, 'demo.mp4'));
  for (const f of ['demo.gif', 'demo.mp4']) console.log(f, `${(end / 1000).toFixed(1)} s, ${frames.length} frames,`, `${Math.round(fs.statSync(path.join(OUT, f)).size / 1024)} KB`);
}

async function main() {
  const only = process.argv.slice(2).filter((a) => !a.startsWith('-') && !a.endsWith('render.js'));
  const want = (name) => !only.length || only.includes(name);
  for (const [scene, [file, width]] of Object.entries(STILLS)) if (want(scene)) await still(scene, file, width);
  if (want('windows')) {
    for (const [file, shot] of Object.entries(WINDOWS)) {
      for (const look of ['dark', 'frosted']) {
        const png = path.join(SHOTS, `${shot}-${look}-en.png`);
        const win = await open(`shot=${encodeURIComponent('file:///' + png.replace(/\\/g, '/'))}`, 1400, 900);
        await sleep(400);
        const box = await win.webContents.executeJavaScript(`(() => { const r = document.getElementById('shotImg').getBoundingClientRect(); return [r.width, r.height]; })()`);
        win.setContentSize(...box.map(Math.round));
        await sleep(350);
        save(win.shot, `${file}-${look}.png`, 0);
        win.destroy();
      }
    }
  }
  if (want('demo')) await demo();
}

app.on('window-all-closed', () => {});
app.whenReady().then(main).then(() => 0, (e) => { console.error(e); return 1; }).then((code) => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { console.error(e.message); }
  app.exit(code);
});
