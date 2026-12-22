// The notes' folder: choosing and opening it, and saying when it can't be written.
const fs = require('fs');
const { dialog, shell } = require('electron');

const TEXTS = {
  de: ['Notiz nicht gespeichert', 'Sie steht jetzt dort, wo du gerade schreibst. Prüfe den Notizordner in den Einstellungen.'],
  en: ['Note not saved', 'It was typed where you are writing instead. Check the notes folder in the settings.'],
};

exports.activate = (host) => {
  host.handle('pick', async (folder) => {
    const res = await dialog.showOpenDialog(host.window('settings'), {
      defaultPath: folder ? String(folder) : undefined,
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? '' : res.filePaths[0] || '';
  });
  host.handle('open', async (folder) => {
    try {
      fs.mkdirSync(String(folder), { recursive: true });
      return !(await shell.openPath(String(folder)));
    } catch (_) { return false; }
  });
  host.on('where', () => host.send('notes_where'));
  return {
    message(type, data) {
      if (type === 'notes_where') host.sendTo('settings', type, data);
      else if (type === 'notes_failed') host.toast(TEXTS[host.lang()] || TEXTS.en, 'warning', 'settings');
    },
    action() { host.openSettings('notes'); },
  };
};
