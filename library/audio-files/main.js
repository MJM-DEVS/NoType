// The audio files' part of the main process: dialogs, the clipboard, the files
// that get written, and a word when everything is done.
const fs = require('fs');
const path = require('path');
const { clipboard, dialog } = require('electron');

const MEDIA = ['mp3', 'm4a', 'wav', 'ogg', 'opus', 'oga', 'flac', 'aac', 'wma', 'amr', 'aiff', 'aif', 'caf', 'mka',
  'mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'wmv', '3gp', 'mpg', 'mpeg', 'ts'];
const MOST = 200;       // a folder dropped by mistake must not queue a whole library

const TEXTS = {
  de: {
    media: 'Audio und Video', all: 'Alle Dateien', text: 'Text', subtitles: 'Untertitel',
    done: (name) => [`Fertig: ${name}`], doneMany: (n) => [`${n} Dateien sind verschriftet`],
    saveFailed: ['Nicht gespeichert', 'In diesen Ordner lässt sich nichts schreiben. Wähle einen anderen.'],
    nothing: ['Keine Audiodatei dabei', 'NoType nimmt Audio- und Videodateien, zum Beispiel MP3, M4A oder MP4.'],
  },
  en: {
    media: 'Audio and video', all: 'All files', text: 'Text', subtitles: 'Subtitles',
    done: (name) => [`Done: ${name}`], doneMany: (n) => [`${n} files transcribed`],
    saveFailed: ['Not saved', 'Nothing can be written to that folder. Choose another one.'],
    nothing: ['No audio file in there', 'NoType takes audio and video files, for example MP3, M4A or MP4.'],
  },
};

const isMedia = (file) => MEDIA.includes(path.extname(file).slice(1).toLowerCase());

// What was dropped, a folder standing for the recordings right inside it.
function mediaIn(paths) {
  const found = [];
  for (const p of paths) {
    try {
      if (!fs.statSync(p).isDirectory()) { found.push(p); continue; }
      const inside = fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isFile() && isMedia(e.name));
      found.push(...inside.map((e) => path.join(p, e.name)));
    } catch (_) { /* gone, or not ours to read */ }
  }
  return found.filter(isMedia).slice(0, MOST);
}

exports.activate = (host) => {
  const T = () => TEXTS[host.lang()] || TEXTS.en;
  let items = new Map();        // id → what the backend last said about it
  let finished = [];            // names since the list was last empty of work

  function add(paths) {
    const found = mediaIn(paths);
    if (found.length) host.send('files_add', { paths: found });
    else if (paths.length) host.toast(T().nothing, 'warning');
  }

  host.on('list', () => host.send('files_list'));
  host.on('get', (id) => host.send('files_get', { id }));
  host.on('remove', (id) => host.send('files_remove', { id }));
  host.on('retry', (id) => host.send('files_retry', { id }));
  host.on('copy', (text) => clipboard.writeText(String(text)));
  host.on('add', (paths) => add((Array.isArray(paths) ? paths : []).map(String)));
  host.on('pick', async () => {
    const res = await dialog.showOpenDialog(host.window('main'), {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: T().media, extensions: MEDIA }],
    });
    if (!res.canceled) add(res.filePaths);
  });
  host.on('save', async ({ id, text, srt } = {}) => {
    const item = items.get(id);
    if (!item) return;
    const res = await dialog.showSaveDialog(host.window('main'), {
      // Next to the recording, under its name.
      defaultPath: `${item.path.slice(0, item.path.length - path.extname(item.path).length)}.txt`,
      filters: [{ name: T().text, extensions: ['txt'] }, { name: T().subtitles, extensions: ['srt'] }],
    });
    if (res.canceled || !res.filePath) return;
    try {
      const subtitles = path.extname(res.filePath).toLowerCase() === '.srt';
      fs.writeFileSync(res.filePath, subtitles ? String(srt) : `${String(text).replace(/\n/g, '\r\n')}\r\n`, 'utf8');
    } catch (e) {
      console.error('A transcript could not be written:', e.code || e.name);
      host.toast(T().saveFailed, 'warning');
    }
  });

  // One word when the last file is through, unless the user is looking anyway.
  function tellDone() {
    const busy = [...items.values()].some((i) => i.state === 'waiting' || i.state === 'running');
    if (busy || !finished.length) return;
    const window = host.window('main');
    if (!(window && window.isFocused())) {
      host.toast(finished.length === 1 ? T().done(finished[0]) : T().doneMany(finished.length), 'success');
    }
    finished = [];
  }

  return {
    message(type, data) {
      if (type === 'files_items') items = new Map((data.items || []).map((i) => [i.id, i]));
      else if (type === 'files_item') {
        const before = items.get(data.id);
        items.set(data.id, data);
        if (data.state === 'done' && before && before.state !== 'done') finished.push(data.name);
      }
      host.sendTo('main', type, data);
      if (type !== 'files_text') tellDone();
    },
  };
};
module.exports.mediaIn = mediaIn;
