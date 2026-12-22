// The settings of the notes: where they go and how a dictation becomes one.
(() => {
  const { $, t, addTexts, addPane, markDirty, on } = window.NoTypeSettings;
  const ext = window.notype.extension('notes');

  addTexts({
    de: {
      'nav.notes': 'Notizen',
      'pane.notes': 'Diktate, die in deinem Notizordner landen, egal welches Fenster vorn ist.',
      'notes.where': 'Ablage', 'notes.folder': 'Ordner', 'notes.pick': 'Ändern', 'notes.open': 'Öffnen',
      'notes.open.failed': 'Der Ordner lässt sich nicht öffnen. Wähle einen anderen.',
      'notes.file': 'Aufteilung', 'notes.file.desc': 'Markdown-Dateien, die auch Obsidian und jeder Texteditor lesen.',
      'notes.file.daily': 'Jeden Tag eine neue Datei', 'notes.file.single': 'Alles in einer Datei',
      'notes.words': 'Stichwörter',
      'notes.words.lead': 'Beginnt ein Diktat damit, wird der Rest gespeichert statt geschrieben. Mehrere durch Komma trennen.',
      'notes.note': 'Notiz', 'notes.task': 'Aufgabe', 'notes.task.desc': 'Bekommt ein Kästchen zum Abhaken.',
      'notes.ex1': '„Notiz an mich, der Schlüssel liegt im Büro“', 'notes.ex2': '„Neue Aufgabe, Angebot schicken“',
    },
    en: {
      'nav.notes': 'Notes',
      'pane.notes': 'Dictations that go into your notes folder, whichever window is in front.',
      'notes.where': 'Storage', 'notes.folder': 'Folder', 'notes.pick': 'Change', 'notes.open': 'Open',
      'notes.open.failed': 'The folder can’t be opened. Choose another one.',
      'notes.file': 'Files', 'notes.file.desc': 'Markdown, which Obsidian and any text editor can read too.',
      'notes.file.daily': 'A new file every day', 'notes.file.single': 'Everything in one file',
      'notes.words': 'Phrases',
      'notes.words.lead': 'When a dictation starts with one, the rest is saved instead of typed. Separate several with commas.',
      'notes.note': 'Note', 'notes.task': 'Task', 'notes.task.desc': 'Gets a box to tick off.',
      'notes.ex1': '“Note to self, the key is at the office”', 'notes.ex2': '“New task, send the offer”',
    },
  });

  addPane({
    name: 'notes', title: 'nav.notes',
    markup: `
      <header class="pane-head"><h2 data-i18n="nav.notes"></h2><p data-i18n="pane.notes"></p></header>
      <div class="card">
        <div class="card-title" data-i18n="notes.where"></div>
        <div class="field">
          <div>
            <div class="field-label" data-i18n="notes.folder"></div>
            <div class="field-desc" id="notesFolder" role="status"></div>
          </div>
          <div class="ext-actions">
            <button class="btn-sm" id="notesOpen" type="button" data-i18n="notes.open"></button>
            <button class="btn-sm" id="notesPick" type="button" data-i18n="notes.pick"></button>
          </div>
        </div>
        <div class="field">
          <div>
            <div class="field-label" data-i18n="notes.file"></div>
            <div class="field-desc" data-i18n="notes.file.desc"></div>
          </div>
          <select id="notesFile">
            <option value="daily" data-i18n="notes.file.daily"></option>
            <option value="single" data-i18n="notes.file.single"></option>
          </select>
        </div>
      </div>
      <div class="card">
        <div class="card-title" data-i18n="notes.words"></div>
        <p class="card-lead" data-i18n="notes.words.lead"></p>
        <div class="field">
          <div><div class="field-label" data-i18n="notes.note"></div></div>
          <input type="text" class="text-input" id="notesNote" style="flex: 0 1 360px; max-width: none" spellcheck="false" autocomplete="off">
        </div>
        <div class="field">
          <div>
            <div class="field-label" data-i18n="notes.task"></div>
            <div class="field-desc" data-i18n="notes.task.desc"></div>
          </div>
          <input type="text" class="text-input" id="notesTask" style="flex: 0 1 360px; max-width: none" spellcheck="false" autocomplete="off">
        </div>
        <div class="cmd-examples"><span data-i18n="notes.ex1"></span><span data-i18n="notes.ex2"></span></div>
      </div>`,
  });

  let chosen = '';        // '' is the folder NoType makes in the documents
  let where = '';         // which one that is, from the backend
  function render(problem = '') {
    $('notesFolder').textContent = problem || chosen || where;
    $('notesFolder').classList.toggle('warn', !!problem);
    $('notesOpen').disabled = !(chosen || where);
  }
  $('notesPick').onclick = async () => {
    const folder = await ext.invoke('pick', chosen || where);
    if (!folder || folder === chosen) return;
    chosen = folder;
    markDirty();
    render();
  };
  $('notesOpen').onclick = async () => {
    if (!await ext.invoke('open', chosen || where)) render(t('notes.open.failed'));
  };
  ext.on((type, data) => {
    if (type === 'notes_where') { where = String(data.folder || ''); render(); }
  });

  on('load', (cfg) => {
    chosen = String(cfg.notes_folder || '');
    $('notesFile').value = cfg.notes_file === 'single' ? 'single' : 'daily';
    $('notesNote').value = cfg.notes_note || '';
    $('notesTask').value = cfg.notes_task || '';
    render();
    ext.send('where');
  });
  on('language', () => render());
  on('save', (out) => {
    out.notes_folder = chosen;
    out.notes_file = $('notesFile').value;
    out.notes_note = $('notesNote').value.trim();
    out.notes_task = $('notesTask').value.trim();
  });
})();
