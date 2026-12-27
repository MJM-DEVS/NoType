// Reading and writing history.json. No electron import: unit-tested with
// `node --test`.
//
// Stored shape:
//   {
//     "history": [ { text, time, lang }, ... the last days, newest first ],
//                  (lang: "de", "en", … as recognized; missing before 3.7)
//     "stats":   { "Mon May 14 2026": { count, words, langs: { de: 120 } }, ... }
//   }
// Written atomically (tmp + rename). Robust to corrupt files: if the JSON
// can't be parsed, the caller starts fresh and keeps going.
// With keep_dictations off (`enabled` false) the dictations stay in memory
// until quit and the file keeps the stats only (counts, no text).
const fs = require('fs');

const STATS_DAYS = 90;

// The dictations of the last `days` days, at most `max`.
function keepRecent(list, { days = Infinity, max = Infinity, now = Date.now() } = {}) {
  const cutoff = now - days * 24 * 3600 * 1000;
  return list.filter((e) => e && typeof e.text === 'string' && !(e.time < cutoff)).slice(0, max);
}

// Returns { history, stats, rewrite, error }. `rewrite` is true when the file
// holds dictation text it should not hold any more (too old, stored before
// saving was switched off, or a broken file whose text can't be told apart):
// the caller writes it again without that text.
function loadHistoryFile(file, { enabled, max, days, now }) {
  const result = { history: [], stats: {}, rewrite: false, error: null };
  if (!fs.existsSync(file)) return result;
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf-8');
  } catch (e) {
    // Locked or unreadable: leave it alone, the next save writes it anyway.
    return { ...result, error: (e && e.code) || 'unreadable' };
  }
  try {
    const data = JSON.parse(raw);
    const stored = Array.isArray(data.history) ? data.history : [];
    if (enabled) result.history = keepRecent(stored, { days, max, now });
    if (data.stats && typeof data.stats === 'object') result.stats = data.stats;
    result.rewrite = result.history.length !== stored.length;
    return result;
  } catch (e) {
    // Only the error name: a SyntaxError message quotes the file's content,
    // which can be dictated text.
    return { ...result, rewrite: !enabled, error: (e && e.name) || 'unreadable' };
  }
}

// Drops stats older than STATS_DAYS (in place) to keep the file small.
function pruneStats(stats, now = Date.now()) {
  const cutoff = now - STATS_DAYS * 24 * 3600 * 1000;
  for (const key of Object.keys(stats)) {
    const t = Date.parse(key);
    if (!isNaN(t) && t < cutoff) delete stats[key];
  }
  return stats;
}

// Throws when the file can't be written; the caller logs it.
function saveHistoryFile(file, { history, stats, enabled, now }) {
  pruneStats(stats, now);
  const data = { history: enabled ? history : [], stats };
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, file);
}

// Debounced save: each transcription changes both history and stats, i.e.
// two writes back-to-back. schedule() coalesces them into one write `delay`
// ms later; flush() writes now and drops the pending one.
function debouncedSave(save, delay) {
  let timer = null;
  return {
    schedule() {
      if (timer) return;
      timer = setTimeout(() => { timer = null; save(); }, delay);
    },
    flush() {
      if (timer) { clearTimeout(timer); timer = null; }
      save();
    },
  };
}

module.exports = { loadHistoryFile, keepRecent, saveHistoryFile, pruneStats, debouncedSave, STATS_DAYS };
