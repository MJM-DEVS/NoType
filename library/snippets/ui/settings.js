// The settings of the snippets: what the user says and what gets typed.
(() => {
  const { $, addTexts, addPane, listEditor, markDirty, on, lang } = window.NoTypeSettings;

  addTexts({
    de: {
      'nav.snippets': 'Textbausteine',
      'pane.snippets': 'Du sagst ein Stichwort, NoType schreibt den Text dahinter.',
      'snippets.title': 'Deine Textbausteine',
      'snippets.lead': 'Das Stichwort wirkt überall im Diktat, auch mitten im Satz: „Viele Grüße, meine Signatur“.',
      'snippets.say': 'Du sagst', 'snippets.text': 'NoType schreibt',
      'snippets.say.ex': 'meine Signatur', 'snippets.text.ex': 'Alex Muster, Telefon 030 123456',
      'snippets.fill': 'Wird beim Schreiben ausgefüllt:',
    },
    en: {
      'nav.snippets': 'Snippets',
      'pane.snippets': 'You say a short phrase, NoType types the text behind it.',
      'snippets.title': 'Your snippets',
      'snippets.lead': 'The phrase works anywhere in a dictation, also in the middle: “Best regards, my signature”.',
      'snippets.say': 'You say', 'snippets.text': 'NoType types',
      'snippets.say.ex': 'my signature', 'snippets.text.ex': 'Alex Sample, phone 555 0123',
      'snippets.fill': 'Filled in while typing:',
    },
  });

  const pane = addPane({
    name: 'snippets', title: 'nav.snippets',
    markup: `
      <header class="pane-head"><h2 data-i18n="nav.snippets"></h2><p data-i18n="pane.snippets"></p></header>
      <div class="card">
        <div class="card-title" data-i18n="snippets.title"></div>
        <p class="card-lead" data-i18n="snippets.lead"></p>
        <div id="snippetsRows"></div>
        <div class="rows-foot"><div class="field-desc" data-i18n="snippets.fill"></div><div class="rows-foot" id="snippetsFill" style="margin: 0; gap: 6px"></div></div>
      </div>`,
  });
  const editor = listEditor($('snippetsRows'), [
    { key: 'say', title: 'snippets.say', example: 'snippets.say.ex', width: 'minmax(0, 2fr)' },
    { key: 'text', title: 'snippets.text', example: 'snippets.text.ex', width: 'minmax(0, 3fr)', lines: true },
  ]);

  // A placeholder goes where the cursor was last, else into the last snippet.
  let last = null;
  pane.addEventListener('focusin', (e) => { if (e.target.matches('textarea')) last = e.target; });
  function chips() {
    const names = lang() === 'de' ? ['datum', 'uhrzeit', 'wochentag'] : ['date', 'time', 'weekday'];
    $('snippetsFill').replaceChildren(...names.map((name) => {
      const chip = document.createElement('button');
      chip.type = 'button'; chip.className = 'chip-btn'; chip.textContent = `{${name}}`;
      chip.onclick = () => {
        const into = last && last.isConnected ? last : [...pane.querySelectorAll('textarea')].pop();
        into.setRangeText(`{${name}}`, into.selectionStart, into.selectionEnd, 'end');
        into.focus();
        markDirty();
      };
      return chip;
    }));
  }

  on('load', (cfg) => { editor.set(cfg.snippets_list); chips(); });
  on('language', chips);
  on('save', (out) => { out.snippets_list = editor.get(); });
})();
