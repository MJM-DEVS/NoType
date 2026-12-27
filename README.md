<div align="center">

<img src="docs/assets/banner.png" alt="NoType: private voice dictation that runs on your PC" width="100%" />

**Hold a key. Say what you're thinking. Let go. Your words appear wherever your cursor is.**

Free voice dictation for Windows 11 that runs entirely on your own PC.<br/>
No cloud, no subscription, no account, no telemetry. What you say stays on your computer, unless you send it somewhere yourself.

<br/>

[![Download for Windows](https://img.shields.io/badge/Download-for%20Windows-0f8a80?style=for-the-badge&logo=windows11&logoColor=white)](https://github.com/MJM-DEVS/NoType/releases/latest)
&nbsp;
[![Made by mjmads.com](https://img.shields.io/badge/Made%20by-mjmads.com-24201c?style=for-the-badge)](https://mjmads.com)

[![Latest release](https://img.shields.io/github/v/release/MJM-DEVS/NoType?label=latest&color=0f8a80)](https://github.com/MJM-DEVS/NoType/releases/latest)
![Windows 11](https://img.shields.io/badge/Windows%2011-x64-4b5a58?logo=windows11&logoColor=white)
![Dictation runs locally](https://img.shields.io/badge/dictation-runs%20locally-0f8a80)
![No telemetry](https://img.shields.io/badge/telemetry-none-0f8a80)
![99 languages](https://img.shields.io/badge/languages-99-0f8a80)
[![License](https://img.shields.io/badge/license-MIT%20%2B%20Commons%20Clause-4b5a58)](#license)
[![GitHub stars](https://img.shields.io/github/stars/MJM-DEVS/NoType?style=social)](https://github.com/MJM-DEVS/NoType/stargazers)

<br/>

<img src="docs/assets/demo.gif" alt="NoType in action: dictating into an email" width="100%" />

</div>

<br/>

## What is NoType?

Most people speak about three times faster than they type. NoType turns that speed into text in your email, your chat, your documents and your code editor: any app where you can place a cursor.

You hold a shortcut, talk, and let go. A small overlay shows that NoType is listening and what it has understood so far. When you release the key, your words are written into the app you were using, with punctuation and without the "uhms". It usually takes less than a second.

What makes it different from cloud dictation tools:

- 🔒 **Private.** Speech recognition and AI cleanup run on your own graphics card. There is no NoType server, no telemetry and no account. The few things that do go online, like the update check, are [listed below](#your-privacy).
- 💸 **Free, no subscription.** Install it once and use it for as long as you like. The speech models are free and are downloaded once.
- ⚡ **Fast.** On a modern NVIDIA graphics card your text usually appears in well under a second.
- 🌍 **Works in any app and 99 languages,** including German with English terms mixed in (or the other way around).

Screenshots, a live preview of every overlay style and a guide to the speech models are on the **[NoType page at mjmads.com](https://mjmads.com/en/notype/)** (also in [German](https://mjmads.com/de/notype/) and [Polish](https://mjmads.com/pl/notype/)).

<br/>

## Download

| | Best for | How |
|---|---|---|
| 🟢 **Installer** (`NoType-Setup-x.y.z.exe`) | Most people | Run it, click through, done. Creates Start menu and desktop shortcuts. No admin rights needed. |
| 📦 **Portable ZIP** (`NoType-x.y.z-portable.zip`) | USB sticks, locked-down PCs, trying it out | Unzip anywhere and start `NoType.exe`. Nothing is installed. |

**→ [Get both from the latest release](https://github.com/MJM-DEVS/NoType/releases/latest)**

From version 2.9.0 on, the installed version keeps itself up to date: when a new version is out, NoType asks once and installs it with one click. Coming from an older version, run the new installer once by hand; your settings and dictionary stay.

**What you need**

- Windows 11, 64-bit.
- An NVIDIA graphics card (GTX 10 series or newer, ideally 6 GB video memory or more) for instant results. Without one, NoType still works on the processor; choose a smaller model in the setup guide.
- About 2 GB of disk space for the app, plus 0.1 to 3 GB for the speech model you pick.

> [!NOTE]
> **"Windows protected your PC"?** NoType is free and not code-signed, which costs several hundred euros a year. Windows SmartScreen therefore warns you on first launch. Click **More info → Run anyway**. For the ZIP, right-click it first, choose **Properties**, tick **Unblock** and then extract it.

> [!TIP]
> The download is large because it bundles NVIDIA's CUDA libraries. You don't have to install drivers, Python or anything else; it works right away.

<br/>

## How it works

1. **Hold your shortcut:** <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd> by default. The overlay appears and NoType listens.
2. **Speak naturally.** The overlay shows what is being recognized while you talk.
3. **Let go.** Your words are transcribed at full quality, cleaned up and typed where your cursor is.

On first launch a short setup guide walks you through five steps: language (English or German), microphone, shortcut, speech model and overlay. It recommends a model for your graphics card and ends with a test dictation. After the model download, everything works offline.

Prefer not to hold a key? Switch to **press once to start, press again to stop**.

<br/>

## Features

### Pick your overlay

<img src="docs/assets/overlay-styles.png" alt="The seventeen overlay styles in the Dark AMOLED and Frosted Light designs: Dynamic Pill, Compact Corner Chip, Polly, Buddy, Slime, Dragon, Mimic, AMOLED Bar, Island, Line, Pulse Line, Type Cursor, Neon, Radio, Precision VU, Dot Matrix and Halo" width="100%" />

Seventeen styles react to the actual sound of your voice. Two are the ones to start with:

- **Dynamic Pill** is small while it listens, grows with your words, and has a button to stop.
- **Compact Corner Chip** does the same in the bottom right corner, out of your way.

Five are little characters that talk along while you speak:

- **Polly**, a cockatoo that parrots you and raises its crest when you get loud.
- **Buddy**, an LED face that thinks while NoType works and grins when your text is in.
- **Slime**, a jelly blob that jiggles with every syllable and hops while your text is on its way.
- **Dragon**, a pixel dragon whose fire breath grows when you speak louder.
- **Mimic**, a treasure chest that chews on your words and spits out gold when it's done.

And ten keep it minimal or a little retro: **AMOLED Bar**, **Island**, **Line**, **Pulse Line**, **Type Cursor**, **Neon**, **Radio** (its case in black, white or walnut), **Precision VU** with segments and a red REC light, **Dot Matrix** and **Halo**.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/settings-overlay-dark.png"><img src="docs/assets/settings-overlay-frosted.png" alt="Overlay settings: a large live preview, the two favorites, characters and minimal styles, and one bar for accent, design, size and position" width="80%" /></picture></p>

**Make it yours.** Take one of seven accent colors or any color you like, choose one of three sizes, and place the overlay at the bottom, top or center of your screen. A large live preview in the settings shows every choice while it listens, while you speak and when it is done. Changes apply right away, there is nothing to save. Start and stop sounds are optional.

NoType comes in two designs. **Dark · AMOLED** is pure black with fine lines. **Frosted Light** is made for bright desktops, light like milk glass. Both keep the accent color you chose, on the overlay as well as in every window. Pick one, or let NoType follow your Windows theme with **Auto**.

### It learns your words

<img src="docs/assets/learns-your-words.png" alt="NoType notices a corrected word and offers to learn it" width="100%" />

Names, brands and technical terms are where dictation usually fails. With NoType, you fix a wrong word once, right where you dictated it. NoType notices the correction and asks whether it should learn it. One click, and every future dictation spells it right.

You can also click a word in one of your recent dictations and type the correct spelling, or add terms to your dictionary directly. Corrections also catch spacing and hyphen variants ("Kuber Netis", "Kuber-Netis", "Kubernetis"), and they work with or without AI cleanup.

### Command mode: rewrite text with your voice

<img src="docs/assets/command-mode.png" alt="Selected text rewritten by voice command" width="100%" />

Select text in any app, hold <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>Space</kbd> and say what should happen to it:

- *"Make this more formal"*
- *"Translate this to English"*
- *"Turn this into bullet points"*

The local AI rewrites your selection in place. With nothing selected, it writes new text at your cursor, for example *"Write a short note declining tomorrow's meeting"*.

### Show AI apps what you are talking about

Dictating a prompt into ChatGPT or Claude Code? Copy what you mean while you speak. Press <kbd>Win</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> for a screenshot, or select an error message and press <kbd>Ctrl</kbd> + <kbd>C</kbd>. Each copy appears as a small chip above the overlay and goes along with your sentence:

- **ChatGPT, Claude, Gemini and other AI apps and sites** get images pasted in and copied text quoted below your sentence.
- **Terminals** such as Claude Code or Codex get the file path in front of your sentence, so the agent can open the screenshot itself. Short one-line text goes in quoted after your sentence; longer text, or text with a line break, a double quote or a trailing backslash, is saved as a `.txt` file and passed by path the same way. Code editors like VS Code or Cursor get file paths as well.
- **Any other browser tab** gets images pasted in and text quoted, like an AI site.

Anything you copied up to a minute before you started counts too, so with hold-to-talk you can take the screenshot first and then speak. In AI apps and terminals this goes for text and images, everywhere else for images only. Up to five copies go along per dictation, three of them images.

Email, Word, WhatsApp and every other app are left alone. Command mode never takes anything along either. You can switch this off under **Settings → General**.

### Extensions: add what you need

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/extensions-dark.png"><img src="docs/assets/extensions-frosted.png" alt="The library of extensions in the settings" width="100%" /></picture>

NoType dictates, and stays small. What goes beyond that is an extension. Four come with NoType and are off until you click **Install** under **Settings → Extensions**:

| Extension | What it does |
|---|---|
| **Snippets** | Say a short phrase and NoType types the whole text behind it: your address, a reply you send every day, today's date. |
| **Voice commands** | "Open calendar" opens the page, folder or program you put behind that name. |
| **Notes** | "Note to self …" goes into a folder of Markdown files instead of the window in front, "New task …" becomes a task to tick off. Works with an Obsidian vault. |
| **Audio files** | Turns recordings and videos into text, on your PC. Copy it or save it as text or subtitles. |

You can also install an extension from a file somebody gave you, or write your own: the smallest one is two short files. An extension is a program and may do everything NoType may do, so install only what you trust. **[How extensions work and how to make one](docs/extensions.md)**

### AI cleanup that never slows you down

Raw speech is messy: "uhm", false starts, missing punctuation. NoType cleans it up in two steps:

| Mode | What happens | Extra wait |
|---|---|---|
| Off | The raw transcript is inserted as is | none |
| **Fast** (default) | Filler words and stutters are removed instantly, and sentences start with a capital letter | ~0 ms |
| AI | After the fast pass, a small local language model fixes grammar, punctuation and small recognition errors | usually 200 to 500 ms, with a hard time limit |

The AI engine ([Ollama](https://ollama.com/)) is installed **from inside NoType with one click**, without admin rights, into NoType's own folder. If the AI would take too long, or if it changes the meaning (for example by translating or answering your sentence), NoType inserts the fast version instead. You never wait on the AI.

### Your languages, your mix

Tell NoType which languages you speak under **Settings → Language & Model → My languages**, and how often if you like: for example 80 % German, 15 % English and 5 % Polish. Short sentences are where speech models most often pick the wrong language. NoType weighs what the model hears against your mix, so a quick "Okay, passt" stays German, while a full English sentence still comes out in English. Shares are optional. Leave one empty and it gets what is left of 100 %.

Other languages are still recognized when they are unmistakable. Switch **Also recognize other languages** off and NoType picks only from your list. With a single language it then skips detection completely.

### Say your punctuation

Say "question mark", "comma" or "new line" and you get the character, not the word. This works in German, English and Polish, in whichever of them you are dictating:

| You get | English | German | Polish |
|---|---|---|---|
| `?` | question mark | Fragezeichen | znak zapytania |
| `!` | exclamation mark, exclamation point | Ausrufezeichen | wykrzyknik |
| `,` | comma | Komma | przecinek |
| `.` | period, full stop | Punkt | kropka |
| `:` | colon | Doppelpunkt | dwukropek |
| `;` | semicolon | Semikolon, Strichpunkt | średnik |
| line break | new line, next line, line break | neue Zeile, nächste Zeile, Zeilenumbruch | nowa linia, nowy wiersz, następna linia |
| empty line | new paragraph, next paragraph | neuer Absatz, nächster Absatz | nowy akapit, następny akapit |
| `(` `)` | open bracket, close bracket (or parenthesis) | Klammer auf, Klammer zu | otwórz nawias, zamknij nawias |
| quotes | open quote, close quote, end quote | Anführungszeichen unten / oben (or auf / zu) | otwórz cudzysłów, zamknij cudzysłów |

Words that also have a normal meaning stay words where they are meant that way: "an important point", "the trial period" and "um Punkt acht" are left alone. "Period", "colon", "Punkt" and "kropka" count as punctuation when you say them on their own, at the very end, or right before another command ("period, new paragraph"). Switch the feature off under **Settings → Text Cleanup**.

### Agent hotkey: send your dictation to a URL

Off by default. Switch it on under **Settings → General → Agent hotkey** and enter a URL. From then on a second hotkey (<kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Alt</kbd> + <kbd>Space</kbd>, in the same hold or press mode as dictation) sends what you say to that URL instead of typing it, for example to an [n8n](https://n8n.io/) webhook or your own script or assistant. Whatever the URL answers shows in the overlay for a few seconds.

Your words go through the same steps as a normal dictation, dictionary and cleanup included. Nothing is typed, not even when the request fails, and agent dictations stay out of your history. **Send test** next to the URL checks the connection before you rely on it.

<details>
<summary><b>Request and response format</b></summary>

<br/>

One `POST` per dictation, with a JSON body:

```http
POST <your URL>
Content-Type: application/json
User-Agent: NoType/<version>
Authorization: Bearer <token>
```

The `Authorization` header is only sent when you entered a token. With a token, use an `https://` URL, or plain `http://` only to this PC or your local network (`localhost`, `192.168.x.x`, `10.x.x.x`, `nas.local`, a name without dots). NoType refuses to send a token over plain `http://` to any other host.

```json
{
  "text": "Add oat milk to the shopping list",
  "source": "notype",
  "language": "en",
  "timestamp": "2026-10-12T14:03:27+02:00",
  "context": {
    "app": "notepad.exe",
    "window_title": "todo.txt"
  }
}
```

- `language`: the language the speech model detected (or the one you set), as a short code such as `en` or `de`.
- `timestamp`: ISO 8601 with your local UTC offset.
- `context`: only there while **Include app and window title** is on (it is by default). The program name and the window title of what was in front when you started speaking. No screenshot, no clipboard, no selected text.

**Send test** posts `{"text": "NoType test", "source": "notype", "test": true, "timestamp": "…"}` with the same headers, using the URL and token as they are in the form, saved or not.

What the overlay shows:

| The URL answers | Overlay |
|---|---|
| 2xx with a JSON object | its `message`, else `reply`, else `text` field; **Sent** if none of them is there |
| 2xx with plain text or HTML | the start of the body (HTML without tags) |
| 2xx with an empty body | **Sent** |
| any other status, including redirects | **Error: HTTP** and the status code |
| nothing within 15 seconds | a timeout notice |
| no connection | **Unreachable** (or a TLS notice for certificate problems) |

Replies are cut to 200 characters on one line; a long one scrolls through once. Redirects are not followed, so your token never reaches another host. The token is stored in `settings.json` like your other settings. The log notes the host, status code and timing of each request, never the URL path, the token, your text or the reply.

</details>

### Everything in one place

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/main-window-dark.png"><img src="docs/assets/main-window-frosted.png" alt="Main window: words today, in 7 and in 30 days, words per day, and the latest dictations below" width="100%" /></picture>

Double-click the tray icon for the main window: today's numbers, the last 30 days, your dictations to search and copy, and the dictionary. The settings have a window of their own.

<table>
<tr>
<td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/settings-models-dark.png"><img src="docs/assets/settings-models-frosted.png" alt="Speech model cards next to the detected graphics card" /></picture></td>
<td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/settings-cleanup-dark.png"><img src="docs/assets/settings-cleanup-frosted.png" alt="Text cleanup settings" /></picture></td>
</tr>
<tr>
<td><sub><b>Speech models:</b> ten free models as cards, with a recommendation for your graphics card</sub></td>
<td><sub><b>Text cleanup:</b> Off, Fast or AI, plus spoken punctuation</sub></td>
</tr>
<tr>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/dictionary-dark.png"><img src="docs/assets/dictionary-frosted.png" alt="Dictionary with learned corrections" /></picture></td>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/audio-files-dark.png"><img src="docs/assets/audio-files-frosted.png" alt="A recording turned into text in the main window" /></picture></td>
</tr>
<tr>
<td><sub><b>Dictionary:</b> learned corrections and words NoType should know</sub></td>
<td><sub><b>Audio files:</b> one of the <a href="#extensions-add-what-you-need">extensions</a>, turns recordings into text</sub></td>
</tr>
</table>

**And also:**

- **Changed your mind? Press <kbd>Esc</kbd>.** The dictation is dropped and nothing is typed.
- **Your microphone stays put:** NoType remembers it by name, so plugging in a headset or a dock doesn't switch you to a different input. While it is unplugged, NoType tells you once and records from the Windows default.
- **Quiet while you talk:** if you like, NoType mutes music and videos while you dictate and brings the sound back right after. Switch it on under **Settings → System**.
- **Starts with Windows if you want:** NoType then waits in the tray after you sign in. Switch it on or off under **Settings → General** or right in the tray menu.
- **No invented words:** background noise does not turn into imaginary sentences. The phrases speech models like to make up from silence, such as "Thanks for watching!" or subtitle credits, are filtered out in ten languages, and repetitive or low-confidence output is dropped before it reaches your screen.
- **Long dictations, faster:** on an NVIDIA card, anything over 30 seconds is transcribed in parallel chunks. An 80 second dictation takes about 3.3 instead of 4.7 seconds, with the same text.
- **Works in stubborn apps:** if pasting is blocked (some terminals, remote desktops), NoType types the text key by key instead.
- **English or German interface:** switch any time under **Settings → General**.

<br/>

## Speech models

NoType ships a curated catalog of ten free, open speech models. Bigger models are more accurate, especially with mixed languages and technical terms. The setup guide recommends one for your hardware.

| Model | Languages | Memory | Best for |
|---|---|---|---|
| Whisper Tiny | 99 | ~1 GB | very old machines, quick notes |
| Whisper Base | 99 | ~1.5 GB | laptops without an NVIDIA card |
| Whisper Small | 99 | ~2 GB | laptops without an NVIDIA card, older cards |
| Whisper Medium | 99 | ~5 GB | mid-range graphics cards |
| Whisper Large v2 | 99 | ~10 GB | languages where v2 invents less than v3 |
| Whisper Large v3 | 99 | ~10 GB | maximum accuracy on high-end cards |
| **Whisper Large v3 Turbo** | 99 | ~6 GB | **any modern NVIDIA card (our recommendation)** |
| Distil-Whisper Large v3 | English | ~3 GB | fast English-only dictation |
| Distil-Whisper Large v3.5 | English | ~3 GB | the best fast English-only choice |
| Whisper Large v3 Turbo German | German | ~6 GB | pure German dictation (no English mixed in) |

<details>
<summary><b>Why no Parakeet, Canary, Nemotron or Voxtral?</b></summary>

<br/>

We benchmark alternative engines on real dictation before adding them. NVIDIA Parakeet TDT 0.6B (v3 and a German fine-tune, via ONNX Runtime) is genuinely fast: about 60 ms per sentence against about 450 ms for Whisper Large v3 Turbo on the same GPU. On German and mixed German/English dictation, though, it was at best as accurate as Whisper, and it can't take a custom vocabulary. With your dictionary terms, Whisper made about a fifth of the errors. Parakeet would also need a second CUDA runtime and about 4 GB more VRAM.

Canary 1B (v2 and Flash) was slower and less accurate in our tests and has the same vocabulary gap. CrisperWhisper's verbatim output doesn't fit clean dictation. Mistral's Voxtral has no practical local Windows runtime yet. We add engines as soon as they beat what we ship.

</details>

<br/>

## Your privacy

Dictation, AI cleanup and command mode are **fully offline**. Your audio is never sent anywhere, and there is no telemetry of any kind. Your dictated text stays on your PC too, unless you set up the agent hotkey to send it to a URL of your choice.

NoType goes online for these things only:

| Connection | When | To | How to avoid it |
|---|---|---|---|
| **Update check** | 20 seconds after start (on the first run, 20 seconds after the setup guide) and every 6 hours | GitHub | Switch off **Check for updates** in the setup guide or under **Settings → General**. The tray menu still lets you check by hand. |
| **NoType update** | Only after you click **Update now** | GitHub | Don't click it. The portable version opens the download page in your browser instead. |
| **Speech model** | The first time a model that is not on your PC yet is loaded: on first launch the preselected one, later any model you switch to | Hugging Face | Can't be skipped: NoType needs a model. Once downloaded, a model loads without contacting Hugging Face. |
| **AI engine** | Only when you click **Install** or **Update** under **Settings → Text Cleanup** | GitHub (Ollama releases) | Leave AI cleanup off and don't install it. |
| **AI model** | Only when you click **Install** there, for the model you picked | Ollama's model library | As above. |
| **Agent hotkey** | Each agent dictation and each **Send test** | The URL you entered | Off by default. Once on, it sends the text, its language, the time and, unless you switch it off, the name and title of the window in front ([format](#agent-hotkey-send-your-dictation-to-a-url)). What happens there is up to whoever runs that URL. |

None of these requests carry personal data except the agent hotkey; like any website, each server sees your IP address. The AI engine runs on your PC and NoType talks to it only at `127.0.0.1`, which never leaves your computer.

Everything else stays in `%APPDATA%\NoType\` on your PC:

| Data | Where it lives |
|---|---|
| Settings | `settings.json` (with automatic backups) |
| Dictation history & stats | `history.json`, the last 30 days. Switch it off under **Settings → System** |
| Diagnostic log | `notype.log`, rotating; timings and errors only, never your dictated text |
| AI engine & model | the `ollama\` subfolder |
| Extensions you installed | the `extensions\` subfolder. Notes go to the folder you choose, by default one in your documents |
| Screenshots and copied text for AI apps | the `attachments\` subfolder, each file deleted after roughly 24 hours |
| Safety copy of the running dictation | the `rescue\` subfolder as a WAV file, deleted as soon as the text is in. A recording that could not be transcribed stays until you transcribe or delete it, for 7 days at most. Switch it off under **Settings → System** |

**Uninstalling removes this whole folder** and NoType's autostart entry. The speech models are the exception: they live in the shared Hugging Face cache at `%USERPROFILE%\.cache\huggingface\hub\`, which other apps may use too, so the uninstaller leaves it alone. To free the space, delete the folders of the models you downloaded in NoType there; their names contain `whisper`, for example `models--mobiuslabsgmbh--faster-whisper-large-v3-turbo`. The portable version has no uninstaller: delete its folder and `%APPDATA%\NoType\` by hand.

NoType pastes through the clipboard, so the dictated text stays there afterwards and you can paste it again. If you use Windows clipboard history, it ends up there too, and with sync across devices turned on Windows can upload it to your Microsoft account and your other devices. To keep the clipboard out of it, choose **Always type** under **Settings → System**.

To send screenshots and copied text along to AI apps ([see above](#show-ai-apps-what-you-are-talking-about)), NoType notes when something is copied. It reads the clipboard only while you dictate into an AI app, a terminal, a code editor or a browser, and only copies made from a minute before the start until your text is in. Terminals and editors need a file to open, so those copies are saved to `attachments\` and cleaned up once they are older than 24 hours. The log only notes whether an item was an image or text, never its content. You can switch this off under **Settings → General**.

To suggest corrections, NoType reads the text field you dictated into for up to a minute afterwards and compares only the dictated part. It stops as soon as you switch fields or start a new dictation. It never reads password fields and keeps nothing unless you click **Learn**. You can switch this off in the **Dictionary** of the main window.

<br/>

## FAQ

<details>
<summary><b>Is it really free?</b></summary>

<br/>

Yes. No trial, no subscription, no account. If NoType saves you time, a ⭐ on GitHub is the best way to say thanks.

</details>

<details>
<summary><b>Can I use it at work?</b></summary>

<br/>

Yes. You can use NoType privately, at work, at school or anywhere else. You may not sell it; see [License](#license).

</details>

<details>
<summary><b>Does it work on macOS or Linux?</b></summary>

<br/>

Not at the moment. NoType is built for Windows 11.

</details>

<details>
<summary><b>Do I need an internet connection?</b></summary>

<br/>

Only once, to download the speech model (and the AI engine, if you want it). After that NoType works fully offline.

</details>

<details>
<summary><b>I don't have an NVIDIA graphics card. Will it work?</b></summary>

<br/>

Yes, NoType then runs on your processor. Pick **Small** or **Base** in the setup guide. Results take a little longer but are still very usable.

</details>

<br/>

## Troubleshooting

<details>
<summary><b>Nothing happens when I press the shortcut</b></summary>

<br/>

Wait until the model has finished loading; the tray icon's tooltip shows the status. Also check that no other app uses the same shortcut. Details are in `%APPDATA%\NoType\notype.log`.

</details>

<details>
<summary><b>Names or terms are spelled wrong</b></summary>

<br/>

Fix the word once where you dictated it, and click **Learn** when NoType asks. You can also add terms in the **Dictionary** of the main window, or click a word in a recent dictation under **Learn from recent dictations** and type the correct spelling.

</details>

<details>
<summary><b>Short sentences come out in the wrong language</b></summary>

<br/>

Add the languages you speak under **Settings → Language & Model → My languages**, with a share for the one you use most. If you never dictate in anything else, switch **Also recognize other languages** off.

</details>

<details>
<summary><b>Command mode writes new text instead of changing my selection</b></summary>

<br/>

Command mode reads your selection by copying it. Some fields don't allow copying (password fields, some remote desktops), so NoType sees no selection and writes at the cursor instead. Like dictation, the result goes through the clipboard, which holds the new text afterwards.

Command mode needs the AI engine from **Settings → Text Cleanup**; AI cleanup itself can stay off. For better rewrites and translations, choose a larger model there (Qwen 3.5 9B) if your graphics card has the memory.

</details>

<details>
<summary><b>Transcription is slow</b></summary>

<br/>

Without an NVIDIA card, choose a smaller model (Small or Base). With one, use Large v3 Turbo.

</details>

<details>
<summary><b>Pasting doesn't work in my terminal</b></summary>

<br/>

Set **Settings → System → Insert method** to **Always type**. NoType then types the text key by key.

</details>

<details>
<summary><b>Graphics glitches while NoType is running</b></summary>

<br/>

Turn on **Settings → System → GPU safe mode** and restart the app. This moves the app's own drawing to the processor. A graphics driver update usually fixes the underlying problem.

</details>

<br/>

---

## For developers

NoType is a hybrid app: a **Python backend** (audio, [faster-whisper](https://github.com/SYSTRAN/faster-whisper), text insertion, Ollama) and an **Electron frontend** (tray, overlay, settings, hotkeys) that talk JSON over stdin/stdout.

- **[Development guide](docs/development.md):** architecture, building from source on Windows (Python 3.12, Node.js 18+), what you can test on Linux, project structure.
- **[Configuration reference](docs/configuration.md):** every key in `settings.json`.
- **[Contributing](CONTRIBUTING.md):** bug reports, pull requests, commit style.
- **[Security](SECURITY.md):** how to report a problem, and what NoType does with the network, the clipboard and your settings.
- **[Releasing](RELEASING.md)** and the **[Changelog](CHANGELOG.md)**.

Bug reports and ideas are welcome. Please [open an issue](https://github.com/MJM-DEVS/NoType/issues) and include `%APPDATA%\NoType\notype.log` if something breaks (it contains no dictated text). Pull requests are welcome too; by submitting one, you agree that your contribution is licensed under the same terms as the project.

<br/>

## License

NoType is **source-available** under the [MIT License with the Commons Clause](LICENSE).

**In plain words:**

- ✅ Free for everyone to use: at home, at work, at school.
- ✅ Read, modify and share the code; fork it and build on it.
- ❌ You may not **sell** NoType, or a product or service whose value comes mainly from NoType. That includes paid hosting and paid support for it.

Because of the Commons Clause, this is not an OSI-approved open-source license.

<br/>

## Acknowledgements

NoType stands on the shoulders of great open projects: [OpenAI Whisper](https://github.com/openai/whisper), [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and [CTranslate2](https://github.com/OpenNMT/CTranslate2), [Distil-Whisper](https://github.com/huggingface/distil-whisper), [Ollama](https://github.com/ollama/ollama), the [Qwen](https://github.com/QwenLM) and [Gemma](https://ai.google.dev/gemma) model families, and [Electron](https://www.electronjs.org/). Models are downloaded from their original publishers and are subject to their own licenses.

<div align="center">
<br/>

**If NoType saves you some typing, please give it a ⭐. It helps other people find it.**

<sub>Built for people who think faster than they type · Made by Mijo Jurisic · <a href="https://mjmads.com">mjmads.com</a></sub>

</div>
