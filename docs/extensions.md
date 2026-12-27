# Extensions

NoType dictates. Everything beyond that is an extension: a folder that brings its own part for the backend, the main process and the windows. NoType runs the same with none installed, and nothing in its own code knows what an extension does.

There are three ways to one:

| | Where it comes from | How it gets in |
|---|---|---|
| **Library** | ships with NoType, updated with NoType | **Settings → Extensions → Install** |
| **From a file** | somebody else wrote it and gave you a `.notypeext` or `.zip` | **Settings → Extensions → Choose file** |
| **Your own** | a folder you write, see [below](#making-one) | the same way, or straight from the source folder |

Installing, switching on or off and removing take effect at the next start. The pane shows what is waiting and has a button for the restart.

## The library

| Extension | What it does |
|---|---|
| **Snippets** (`snippets`) | You say a short phrase, NoType types the whole text behind it. Several lines are fine, and `{date}`, `{time}` and `{weekday}` are filled in. |
| **Voice commands** (`launch`) | "Open calendar" opens the page, folder or program you put behind that name. Only a dictation that is nothing but the command counts. |
| **Notes** (`notes`) | A dictation that starts with "Note to self" goes into a folder of Markdown files, "New task" makes it a task to tick off. Works with an Obsidian vault. |
| **Audio files** (`audio-files`) | Turns recordings and videos into text, on your PC. Copy it, or save it as text or subtitles (`.srt`). |

What goes in: something many people can use, that needs no account, sends nothing anywhere and records nobody but the person who dictates. Anything else can still be an extension, passed on as a file. Suggestions and pull requests are welcome.

## Installing from a file

- Installed extensions live in `%APPDATA%\NoType\extensions\<id>`.
- Removing one deletes that folder. Its settings and its data stay.
- An extension is a program. It may do everything NoType may do, there is no sandbox. Install only what comes from somebody you trust, and pass on only what you wrote or checked yourself.

## Making one

The smallest one is two files. This one puts a dictation in quotation marks when it starts with "Quote":

`quote/extension.json`

```json
{
  "id": "quote",
  "api": 1,
  "version": "1.0.0",
  "name": "Quote",
  "description": "Starts a dictation with “Quote”? The rest goes in quotation marks.",
  "backend": "backend/quote.py"
}
```

`quote/backend/quote.py`

```python
class Quote:
    def text(self, text, info):
        first, _, rest = text.partition(" ")
        if first.strip(",:.").lower() != "quote" or not rest:
            return None             # not meant for us: the dictation stays as it is
        return f"“{rest}”"


def activate(host):
    return Quote()
```

Zip the folder `quote`, choose the file in the settings, restart. That's all. The extensions in [library/](../library) show the rest: settings of their own, a view in the main window, a folder dialog.

An extension with everything looks like this:

```
extensions/<id>/
├── extension.json     # what it is and which files belong to it
├── pack.json          # what goes into the pack, for tools/pack_extension.js
├── backend/…          # Python, optional
├── main.js            # main process, optional
├── ui/…               # icon, scripts and styles for the windows, optional
└── tests/…            # run by pytest and npm test, never packed
```

A run from the source folder (`npm start`) loads everything in `extensions/` by itself and offers what is in `library/`. `NOTYPE_EXTENSIONS=<folder>` and `NOTYPE_LIBRARY=<folder>` take other folders instead, an empty one gives the bare NoType. The installed app ignores both.

Pack it with:

```bash
node tools/pack_extension.js extensions/<id>      # → dist/NoType-<Name>-<version>.notypeext
```

### extension.json

| Key | Meaning |
|---|---|
| `id` | lower case letters, digits and `-`, same as the folder name |
| `api` | the version of this interface, `1` right now |
| `version`, `name`, `description` | shown in the settings; `name` and `description` are a text or `{ "de": …, "en": … }` |
| `prefix` | what its messages, commands and settings start with, `<id>_` if left out |
| `backend` | Python file with `activate(host)` |
| `main` | JavaScript file with `exports.activate = (host) => hooks` |
| `icon` | an `.svg` in the extension's folder. Drawn in one colour, so shapes count and colours don't. Shown in the settings and next to its views |
| `ui.main`, `ui.settings` | `{ "scripts": […], "styles": […] }`, loaded into that window in this order |
| `config` | defaults for its settings, every key with the prefix |

### pack.json

`files` lists files and folders that go in as they are. `from` maps a name in the pack to a file in the source folder, for things that get built: `{ "bin/tool.exe": "tool/target/release/tool.exe" }`. Everything else stays out.

## The parts

### Backend

`activate(host)` returns an object with any of these methods: `start()`, `shutdown()`, `config_changed()`, `dictation(speaking)`, `text(text, info)`, `dictation_done()`, `handle(cmd, data)`. The host offers `folder`, `data_dir`, `send(type, data)`, `config`, `lang()`, `take(message)`, `engine` (`idle()`, `when_idle(audio, opts)`), `piece_opts` and `spell`. See [extensions.py](../extensions.py).

`start()` runs once the speech model is loading, on the thread that also takes the hotkey's commands, so anything slow belongs in a thread of its own. Starting an unsigned program counts as slow: right after the PC's start Windows can hold it back for 10 seconds.

`text(text, info)` gets every finished dictation before it is typed, `info` has its `language`. What it returns decides:

- `None`: nothing changes.
- another text: that gets typed. The next extension sees the new one.
- `host.take("Note saved")`: nothing gets typed, the message shows in the overlay. The dictation still goes into the history.

The user is waiting at this point, so be quick. From 150 ms on, the log says who took how long. Never write the text itself to the log.

Dictating always goes first: `when_idle()` returns `None` when the engine is taken, and a dictation that starts cancels the piece that is running. An exception in a hook ends up in `notype.log` and nowhere else.

In the installed app, an extension can import its own modules, the ones of NoType, numpy and what `for_extensions` in [backend.spec](../backend.spec) lists. Bring anything else along in the folder. All extensions share one Python, so give your modules names nobody else picks: `quote_rules.py`, not `utils.py`.

### Main process

`activate(host)` returns hooks, all optional:

| Hook | When |
|---|---|
| `message(type, data)` | its backend part sent something |
| `backendReady()`, `backendEnded()` | the backend is up, or gone (it may restart) |
| `tray()` | the menu is being built: `{ running, items }`; a text in `running` keeps the red dot and shows in the tooltip |
| `busy()` | an update wants to be installed: `true` puts it off until it is `false` again |
| `status()` | the model or the dictation changed state |
| `look()` | theme or language changed, `host.dress(win)` its own windows |
| `action(name)` | the button of one of its toasts was pressed |
| `quit()` | NoType is closing: `{ lead, wait }` in ms, before the backend is told and until it has to be gone |

The host has `dir`, `dataDir`, `preload`, `config()`, `lang()`, `modelFailed()`, `send(cmd, data)`, `sendTo('main' | 'settings' | win, type, data)`, `on(type, fn)`, `handle(type, fn)`, `window(name)`, `whenShowable(win, fn)`, `dress(win)`, `retryModel()`, `toast([title, text], kind, action)`, `openMain(view)`, `openSettings(pane)` and `refreshTray()`.

### Windows

A script talks to its main part through `window.notype.extension(id)`: `send(type, …)`, `invoke(type, …)`, `on((type, data) => …)`. It runs after the window's own script and before the first view is shown.

- **Main window:** `window.NoTypeWindow` with `addView()` (`title` and `sub` name the texts above the view), `addToStart()` (a panel to the right of the dictations), `addTexts()`, `on('language' | 'status' | 'day', run)` and the small helpers of the page.
- **Settings:** `window.NoTypeSettings` with `addPane()`, `addTexts()`, `markDirty()`, `listEditor()` and `on('load' | 'save' | 'language', run)`. There is no Save button: every change is stored on its own. `save` gets the object with what the window shows right now, add your keys to it. It is asked at every change and only what differs from before is stored, so reading your controls must not change anything. Call `markDirty()` when a value changes without an `input` or `change` event. `listEditor(root, columns)` is a table the user fills in row by row, it returns `{ set(list), get() }`; [snippets](../library/snippets/ui/settings.js) uses it.

Texts belong to a language: `addTexts({ de: { 'my.title': … }, en: { … } })`. A key NoType already uses keeps NoType's text. In the markup, `data-t` (main window) and `data-i18n` (settings) name the text of an element. The settings also know `data-i18n-placeholder` and `data-i18n-title`, the latter for buttons that are only an icon.

## Changing the interface

Adding something keeps `api` at 1. When an old extension could not run any more, raise `API` in `extensions.py` and `electron/lib/extensions.js` together. Extensions made for another number are listed in the settings and not loaded.
