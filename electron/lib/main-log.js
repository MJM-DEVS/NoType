// What goes wrong in the main process ends up in main.log, next to the
// backend's notype.log: an installed NoType has no console, so until now a
// hotkey another program had taken left no trace. Only errors and warnings,
// the home folder as ~, never anything that was dictated.
const fs = require('fs');
const os = require('os');
const path = require('path');
const util = require('util');

const MAX_BYTES = 256 * 1024;

function scrubHome(text, home = os.homedir()) {
  if (!home) return text;
  for (const form of [home, home.replace(/\\/g, '/'), home.replace(/\\/g, '\\\\')]) {
    text = text.split(form).join('~');
  }
  return text;
}

// Starts writing; `target` is the console to listen to. Returns a function
// that ends it.
function start(dir, { target = console, maxBytes = MAX_BYTES } = {}) {
  const file = path.join(dir, 'main.log');
  const write = (level, args) => {
    try {
      const time = new Date();
      const stamp = new Date(time - time.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace('T', ' ');
      const line = `${stamp} ${level}: ${scrubHome(util.format(...args))}\n`;
      let size = 0;
      try { size = fs.statSync(file).size; } catch (_) { /* first line */ }
      if (size + line.length > maxBytes) fs.renameSync(file, file + '.1');
      fs.appendFileSync(file, line, 'utf8');
    } catch (_) { /* a log that can't be written must not break anything */ }
  };
  const { error, warn } = target;
  target.error = (...args) => { write('ERROR', args); error.apply(target, args); };
  target.warn = (...args) => { write('WARNING', args); warn.apply(target, args); };
  // Only listens: what Electron does with such an error stays as it is.
  const onCrash = (err) => write('CRITICAL', [err]);
  process.on('uncaughtExceptionMonitor', onCrash);
  return () => {
    Object.assign(target, { error, warn });
    process.off('uncaughtExceptionMonitor', onCrash);
  };
}

module.exports = { start, scrubHome };
