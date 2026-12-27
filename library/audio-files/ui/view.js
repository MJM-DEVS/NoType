// The audio files in the main window: drop them in, read the text, take it along.
(() => {
  const { el, fill, fmtClock, dayLabel, iconButton, ask, icons, addTexts, addView, on, texts } = window.NoTypeWindow;
  const format = window.NoTypeAudioFormat;
  const ext = window.notype.extension('audio-files');

  addTexts({
    de: {
      afTitle: 'Audiodateien', afSub: 'Aus Aufnahmen und Videos wird Text, auf diesem PC', afPick: 'Dateien auswählen', afHint: 'Weitere Dateien hierher ziehen',
      afEmpty: 'Zieh eine Aufnahme hierher',
      afEmptyDesc: 'Sprachnachricht, Interview oder Video: NoType schreibt auf, was gesagt wird. Alles bleibt auf diesem PC, und diktieren kannst du währenddessen weiter.',
      afDrop: 'Loslassen zum Verschriften', afFormats: 'MP3, WAV, M4A, OGG, FLAC, MP4 und andere',
      afWaiting: 'Wartet', afStarting: 'Fängt an', afNothing: 'Keine Sprache gefunden',
      afAudio: 'In dieser Datei ist kein Ton, den NoType lesen kann.',
      afGone: 'Die Datei liegt nicht mehr dort, wo sie war.',
      afEngine: 'Das Modell ist daran gescheitert.',
      afRetry: 'Nochmal versuchen', afSave: 'Speichern unter', afCancel: 'Abbrechen',
      afAskTitle: 'Text löschen?', afAskDesc: 'Der Text zu „{name}“ ist danach weg. Die Datei selbst bleibt, wo sie ist.',
    },
    en: {
      afTitle: 'Audio files', afSub: 'Turns recordings and videos into text, on this PC', afPick: 'Choose files', afHint: 'Drop more files here',
      afEmpty: 'Drop a recording here',
      afEmptyDesc: 'A voice message, an interview or a video: NoType writes down what is said. Everything stays on this PC, and you can keep dictating meanwhile.',
      afDrop: 'Let go to transcribe', afFormats: 'MP3, WAV, M4A, OGG, FLAC, MP4 and others',
      afWaiting: 'Waiting', afStarting: 'Starting', afNothing: 'No speech found',
      afAudio: 'There is no sound in this file that NoType can read.',
      afGone: 'The file is no longer where it was.',
      afEngine: 'The model could not handle it.',
      afRetry: 'Try again', afSave: 'Save as', afCancel: 'Cancel',
      afAskTitle: 'Delete the text?', afAskDesc: 'The text of “{name}” will be gone. The file itself stays where it is.',
    },
  });

  const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5.5 6.5 6.5L9 18.5"/></svg>';
  const SAVE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/></svg>';

  const WAVES = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 7.5v9M20 10v4"/></svg>';

  // Two sizes of the same place to drop files: the whole view while there are
  // none, a bar above the list afterwards.
  const section = addView({
    name: 'audio-files', title: 'afTitle', sub: 'afSub',
    markup: `
      <div class="af-bar" id="afBar">
        <span class="af-mark">${WAVES}</span>
        <div class="af-words"><strong data-t="afHint"></strong><span data-t="afFormats"></span></div>
        <button class="btn-sm" type="button" data-af="pick" data-t="afPick"></button>
      </div>
      <div class="af-list" id="afList"></div>
      <div class="af-empty" id="afEmpty">
        <span class="af-mark">${WAVES}</span>
        <h3 data-t="afEmpty"></h3>
        <p data-t="afEmptyDesc"></p>
        <button class="btn-primary" type="button" data-af="pick" data-t="afPick"></button>
        <span class="af-formats" data-t="afFormats"></span>
      </div>
      <div class="af-drop" aria-hidden="true"><span class="af-mark">${WAVES}</span><span data-t="afDrop"></span></div>`,
  });
  section.classList.add('af');
  const [bar, list, empty] = ['#afBar', '#afList', '#afEmpty'].map((id) => section.querySelector(id));

  let items = [];
  let open = '';                  // the file whose text is unfolded
  const rows = new Map();         // id → its row
  const asked = new Map();        // id → who waits for its text

  const textOf = (id) => new Promise((resolve) => {
    if (asked.has(id)) { asked.get(id).push(resolve); return; }
    asked.set(id, [resolve]);
    ext.send('get', id);
  });

  function language(code) {
    if (!code) return '';
    try { return new Intl.DisplayNames([texts().locale], { type: 'language' }).of(code); } catch (_) { return code; }
  }
  function meta(item) {
    const L = texts();
    if (item.state === 'failed') return { audio: L.afAudio, gone: L.afGone }[item.error] || L.afEngine;
    const facts = [dayLabel(item.added), item.seconds ? `${fmtClock(item.seconds)} min` : '', language(item.language)];
    if (item.state === 'done' && !item.start) facts.push(L.afNothing);
    return facts.filter(Boolean).join(' · ');
  }

  function flash(button, icon, label, was) {
    button.innerHTML = icon;
    button.title = label;
    setTimeout(() => { button.innerHTML = was; button.title = texts().copy; }, 1200);
  }

  function actions(item) {
    const L = texts();
    const box = [];
    if (item.state === 'done' && item.start) {
      const copy = iconButton(icons.copy, L.copy, async () => {
        ext.send('copy', format.toText(await textOf(item.id)));
        flash(copy, icons.check, texts().copied, icons.copy);
      });
      box.push(copy, iconButton(SAVE, L.afSave, async () => {
        const segments = await textOf(item.id);
        ext.send('save', { id: item.id, text: format.toText(segments), srt: format.toSrt(segments) });
      }));
    }
    if (item.state === 'failed' && item.error !== 'audio') {
      const again = el('button', 'btn-sm', L.afRetry);
      again.type = 'button';
      again.onclick = () => ext.send('retry', item.id);
      box.push(again);
    }
    const remove = () => ext.send('remove', item.id);
    if (item.state === 'done' && item.start) {
      box.push(iconButton(icons.trash, L.remove, () => ask(L.afAskTitle, fill(L.afAskDesc, { name: item.name }), remove)));
    } else {
      box.push(iconButton(icons.x, item.state === 'failed' || item.state === 'done' ? L.remove : L.afCancel, remove));
    }
    return box;
  }

  async function showText(id) {
    const segments = await textOf(id);
    const row = rows.get(id);
    if (!row || open !== id) return;
    const box = row.querySelector('.af-text');
    box.replaceChildren(...format.paragraphs(segments).map(({ start, text }) => {
      const part = el('div', 'af-part');
      part.append(el('time', '', format.clock(start)), el('p', '', text));
      return part;
    }));
    box.hidden = false;
  }

  function toggle(id) {
    const before = open;
    open = open === id ? '' : id;
    for (const other of [before, id]) {
      const item = items.find((i) => i.id === other);
      if (item) paint(item);
    }
    if (open) showText(open);
  }

  // Fills the row of a file, a new one or the one that is there.
  function paint(item) {
    const L = texts();
    let row = rows.get(item.id);
    if (!row) {
      row = el('article', 'af-row');
      const head = el('div', 'af-head');
      const button = el('button', 'af-open');
      button.type = 'button';
      button.innerHTML = CHEVRON;
      const words = el('span');
      words.append(el('span', 'af-name'), el('span', 'af-meta'));
      button.append(words);
      button.onclick = () => toggle(item.id);
      head.append(button, el('div', 'af-side'));
      const track = el('div', 'af-track');
      track.append(el('i'));
      const text = el('div', 'af-text');
      text.hidden = true;
      row.append(head, track, text);
      rows.set(item.id, row);
    }
    const isOpen = open === item.id;
    const part = item.seconds ? Math.min(1, item.done / item.seconds) : 0;
    row.dataset.state = item.state;
    row.classList.toggle('open', isOpen);
    const button = row.querySelector('.af-open');
    button.disabled = !item.start;
    if (item.start) button.setAttribute('aria-expanded', String(isOpen));
    else button.removeAttribute('aria-expanded');
    const name = row.querySelector('.af-name');
    name.textContent = item.name;
    name.title = item.name;
    row.querySelector('.af-meta').textContent = meta(item);
    row.querySelector('.af-track').hidden = item.state !== 'running';
    row.querySelector('.af-track i').style.setProperty('--p', part);
    if (!isOpen) row.querySelector('.af-text').hidden = true;
    const state = item.state === 'waiting' ? L.afWaiting
      : item.state !== 'running' ? ''
      : part ? new Intl.NumberFormat(L.locale, { style: 'percent' }).format(part) : L.afStarting;
    const side = row.querySelector('.af-side');
    // The buttons only change with the state: the one under the pointer stays.
    const looks = `${item.state} ${!!item.start} ${item.error} ${L.locale}`;
    if (side.dataset.looks !== looks) {
      side.dataset.looks = looks;
      side.replaceChildren(el('span', 'af-state'), ...actions(item));
    }
    side.firstChild.textContent = state;
    side.firstChild.hidden = !state;
    return row;
  }

  function render() {
    for (const id of [...rows.keys()]) if (!items.some((i) => i.id === id)) rows.delete(id);
    if (!items.some((i) => i.id === open)) open = '';
    list.replaceChildren(...items.map(paint));
    bar.hidden = list.hidden = !items.length;
    empty.hidden = !!items.length;
  }

  ext.on((type, data) => {
    if (type === 'files_items') {
      items = data.items || [];
      render();
    } else if (type === 'files_item') {
      const at = items.findIndex((i) => i.id === data.id);
      if (at < 0) return;
      const more = items[at].done !== data.done;
      items[at] = data;
      paint(data);
      if (open === data.id && more) showText(data.id);
    } else if (type === 'files_text') {
      const waiting = asked.get(data.id) || [];
      asked.delete(data.id);
      waiting.forEach((resolve) => resolve(data.segments || []));
    }
  });

  section.addEventListener('click', (e) => { if (e.target.closest('[data-af="pick"]')) ext.send('pick'); });

  // Files can be dropped anywhere in the view.
  let inside = 0;
  const files = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  section.addEventListener('dragenter', (e) => { if (files(e)) { inside += 1; section.classList.add('over'); } });
  section.addEventListener('dragleave', (e) => { if (files(e) && --inside <= 0) { inside = 0; section.classList.remove('over'); } });
  section.addEventListener('dragover', (e) => { if (files(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  section.addEventListener('drop', (e) => {
    if (!files(e)) return;
    e.preventDefault();
    inside = 0;
    section.classList.remove('over');
    ext.send('add', [...e.dataTransfer.files].map((file) => window.notype.filePath(file)).filter(Boolean));
  });

  on('language', render);
  on('day', render);
  render();
  ext.send('list');
})();
