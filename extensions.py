"""
NoType – Extensions, the backend's side.

NoType itself dictates. Anything beyond that comes as an extension: a folder
with an extension.json, which Electron checks and hands over at the start
(`--extension <folder>`, one per extension that is installed and switched on).

The manifest's "backend" names a Python file with `activate(host)`. What that
returns may have any of these, all of them optional:

    start()               the backend is up
    shutdown()            the backend ends, called once
    config_changed()      the settings were saved, host.config has them already
    dictation(speaking)   a dictation starts (True) or its recording ends (False)
    text(text, info)      a finished dictation, right before it is typed: returns
                          another text to type instead, host.take(message) to keep
                          it (nothing is typed, the overlay shows the message), or
                          None to leave it alone
    dictation_done()      its text is out, the speech engine is free again
    handle(cmd, data)     a command that starts with the manifest's "prefix"

Dictating always goes first: whatever an extension raises ends up in the log
and never reaches the caller.
"""

import importlib.util
import json
import logging
import os
import sys
import time

logger = logging.getLogger("NoType.Extensions")

API = 1                      # raise when an old extension can't run any more
MANIFEST = "extension.json"
SLOW_MS = 150                # a text() hook the user would notice, noted in the log


def folders_from(argv: list) -> list:
    """The folders behind every `--extension`."""
    return [argv[i + 1] for i, arg in enumerate(argv[:-1]) if arg == "--extension"]


class Taken:
    """A dictation an extension kept for itself."""

    def __init__(self, message: str = ""):
        self.message = str(message or "")


class Host:
    """What NoType offers an extension."""

    api = API

    def __init__(self, folder, send, config, engine, piece_opts, spell, data_dir):
        self.folder = folder            # the extension's own folder, read only
        self.data_dir = data_dir        # %APPDATA%\\NoType
        self.send = send                # send(type, data) to Electron, type starts with the prefix
        self.config = config            # the live settings
        self.engine = engine            # idle() and when_idle(audio, opts)
        self.piece_opts = piece_opts    # options for a longer recording, piece by piece
        self.spell = spell              # the learned spellings, applied to a text

    def lang(self) -> str:
        """The language NoType speaks to the user, "de" or "en"."""
        return "en" if self.config.get("app_language") == "en" else "de"

    @staticmethod
    def take(message: str = "") -> Taken:
        """What a text() hook returns to keep a dictation. The message shows in
        the overlay, a short one like "Note saved"."""
        return Taken(message)


class Extension:
    def __init__(self, folder: str, manifest: dict, hooks):
        self.id = manifest["id"]
        self.prefix = manifest.get("prefix") or self.id + "_"
        self.version = manifest.get("version", "")
        self.folder = folder
        self.hooks = hooks

    def call(self, name: str, *args) -> bool:
        hook = getattr(self.hooks, name, None)
        if hook is None:
            return False
        try:
            hook(*args)
        except Exception as e:
            logger.error(f"Extension {self.id}, {name}: {e}", exc_info=True)
        return True


class Extensions:
    def __init__(self, folders, make_host, config: dict):
        self.failed = []
        self._active = []
        for folder in folders:
            name = os.path.basename(os.path.normpath(folder))
            try:
                extension = self._load(folder, make_host, config)
            except Exception as e:
                logger.error(f"Extension {name} could not be loaded: {e}", exc_info=True)
                self.failed.append(name)
                continue
            if extension:
                self._active.append(extension)
                logger.info(f"Extension {extension.id} {extension.version} loaded")

    def _load(self, folder, make_host, config):
        with open(os.path.join(folder, MANIFEST), encoding="utf-8") as f:
            manifest = json.load(f)
        if manifest.get("api") != API:
            raise RuntimeError(f"made for extension API {manifest.get('api')}, this is {API}")
        entry = manifest.get("backend")
        if not entry:
            return None
        for key, value in (manifest.get("config") or {}).items():
            config.setdefault(key, value)
        path = os.path.join(folder, *entry.split("/"))
        # Its modules import each other by name. Behind our own folder, so that
        # none of them can take the place of one of NoType's.
        sys.path.append(os.path.dirname(path))
        spec = importlib.util.spec_from_file_location(f"notype_extension_{manifest['id']}", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return Extension(folder, manifest, module.activate(make_host(folder)))

    def call(self, name: str, *args):
        for extension in self._active:
            extension.call(name, *args)

    def edit(self, text: str, info: dict):
        """The dictation goes through every text() hook, each gets what the one
        before made of it. Returns (text, Taken or None). A hook that fails
        leaves the text as it was: the words of the user never get lost here."""
        for extension in self._active:
            hook = getattr(extension.hooks, "text", None)
            if hook is None:
                continue
            started = time.monotonic()
            try:
                answer = hook(text, dict(info))
            except Exception as e:
                # Not the exception's words: they can hold the dictation.
                logger.error(f"Extension {extension.id}, text: {type(e).__name__}, the dictation stays as it was")
                continue
            ms = (time.monotonic() - started) * 1000
            if ms > SLOW_MS:
                logger.warning(f"Extension {extension.id} took {ms:.0f} ms for a dictation")
            if isinstance(answer, Taken):
                logger.info(f"Extension {extension.id} took the dictation")
                return text, answer
            if isinstance(answer, str) and answer.strip():
                text = answer
        return text, None

    def shutdown(self):
        """Once, however often the backend gets here on its way out."""
        active, self._active = self._active, []
        for extension in active:
            extension.call("shutdown")

    def handle(self, cmd: str, data: dict) -> bool:
        """True when the command belongs to an extension."""
        for extension in self._active:
            if cmd.startswith(extension.prefix):
                extension.call("handle", cmd, data)
                return True
        return False
