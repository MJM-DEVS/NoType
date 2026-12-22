// The settings of the voice commands: a name and what it opens.
(() => {
  const { $, t, addTexts, addPane, listEditor, markDirty, on } = window.NoTypeSettings;
  const ext = window.notype.extension('launch');

  addTexts({
    de: {
      'nav.launch': 'Sprachbefehle',
      'pane.launch': 'Du sagst „Öffne …“, und es geht auf, statt geschrieben zu werden.',
      'launch.title': 'Was du öffnen kannst',
      'launch.lead': 'Die Adresse einer Seite, der Pfad eines Ordners oder ein Programm. Zählt nur, wenn das Diktat aus nichts als dem Befehl besteht.',
      'launch.say': 'Name', 'launch.open': 'Öffnet',
      'launch.say.ex': 'Kalender', 'launch.open.ex': 'https://…',
      'launch.pick': 'Programm oder Datei auswählen',
      'launch.ex1': '„Öffne Kalender“', 'launch.ex2': '„Starte den Kalender“', 'launch.ex3': '„Mach bitte den Kalender auf“',
    },
    en: {
      'nav.launch': 'Voice commands',
      'pane.launch': 'You say “Open …” and it opens instead of being typed.',
      'launch.title': 'What you can open',
      'launch.lead': 'The address of a page, the path of a folder or a program. Only counts when the dictation is nothing but the command.',
      'launch.say': 'Name', 'launch.open': 'Opens',
      'launch.say.ex': 'Calendar', 'launch.open.ex': 'https://…',
      'launch.pick': 'Choose a program or file',
      'launch.ex1': '“Open calendar”', 'launch.ex2': '“Start the calendar”', 'launch.ex3': '“Please open my calendar”',
    },
  });

  addPane({
    name: 'launch', title: 'nav.launch',
    markup: `
      <header class="pane-head"><h2 data-i18n="nav.launch"></h2><p data-i18n="pane.launch"></p></header>
      <div class="card">
        <div class="card-title" data-i18n="launch.title"></div>
        <p class="card-lead" data-i18n="launch.lead"></p>
        <div id="launchRows"></div>
        <div class="cmd-examples"><span data-i18n="launch.ex1"></span><span data-i18n="launch.ex2"></span><span data-i18n="launch.ex3"></span></div>
      </div>`,
  });

  const FOLDER = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 9.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/></svg>';
  function pickButton(input) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn-sm'; b.innerHTML = FOLDER;
    b.dataset.i18nTitle = 'launch.pick';
    b.title = t('launch.pick');
    b.setAttribute('aria-label', b.title);
    b.onclick = async () => {
      const path = await ext.invoke('pick');
      if (!path) return;
      input.value = path;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      markDirty();
    };
    return b;
  }
  const editor = listEditor($('launchRows'), [
    { key: 'say', title: 'launch.say', example: 'launch.say.ex', width: 'minmax(0, 2fr)' },
    { key: 'open', title: 'launch.open', example: 'launch.open.ex', width: 'minmax(0, 4fr)', tool: pickButton },
  ]);

  on('load', (cfg) => editor.set(cfg.launch_list));
  on('save', (out) => { out.launch_list = editor.get(); });
})();
