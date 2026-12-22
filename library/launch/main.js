// The file dialog for the voice commands' settings.
const path = require('path');
const { dialog } = require('electron');

exports.activate = (host) => {
  host.handle('pick', async () => {
    const res = await dialog.showOpenDialog(host.window('settings'), {
      // Where Windows keeps the shortcuts of the installed programs.
      defaultPath: path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      properties: ['openFile'],
    });
    return res.canceled ? '' : res.filePaths[0] || '';
  });
  return {};
};
