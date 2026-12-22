"""Notes: "Notiz an mich, …" lands in a Markdown file instead of the window
in front. "Aufgabe an mich, …" does the same with a box to tick off.

Plain text files the user can open, sync and search with anything, Obsidian
included. Nothing is ever rewritten, only added at the end.
"""

import ctypes
import datetime
import logging
import os
import re
import sys
import threading
import uuid

logger = logging.getLogger("NoType.Notes")

DAILY, SINGLE = "daily", "single"
FOLDER = {"de": "NoType Notizen", "en": "NoType Notes"}
SINGLE_NAME = {"de": "Notizen.md", "en": "Notes.md"}


def documents() -> str:
    """The user's documents, also when OneDrive or a policy moved them."""
    if sys.platform.startswith("win"):
        try:
            guid = (ctypes.c_byte * 16).from_buffer_copy(uuid.UUID("{FDD39AD0-238F-46AF-ADB4-6C85480369C7}").bytes_le)
            path = ctypes.c_wchar_p()
            if ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(guid), 0, None, ctypes.byref(path)) == 0:
                try:
                    return path.value
                finally:
                    ctypes.windll.ole32.CoTaskMemFree(path)
        except Exception as e:
            logger.debug(f"No documents folder: {e}")
    return os.path.join(os.path.expanduser("~"), "Documents")


def phrases_of(value) -> list:
    """"Notiz an mich, neue Notiz" → both, the longer one first."""
    parts = [p.strip() for p in str(value or "").split(",")]
    return sorted((p for p in parts if re.search(r"\w", p)), key=len, reverse=True)


def after_phrase(text: str, phrases) -> str | None:
    """What follows one of the phrases at the start of a dictation, or None
    when it doesn't start with any."""
    for phrase in phrases:
        words = r"[^\w]{1,3}".join(re.escape(w) for w in re.findall(r"\w+", phrase))
        match = re.match(rf"^\W*{words}(?!\w)[\s.,:;!?…-]*", text, re.IGNORECASE)
        if match:
            rest = text[match.end():].strip()
            return rest[:1].upper() + rest[1:]
    return None


def line_of(text: str, task: bool, now) -> str:
    """One entry of the list. Further lines are indented, so they stay in it."""
    text = "\n  ".join(line.strip() for line in text.splitlines() if line.strip())
    return f"- [ ] {text}\n" if task else f"- {now:%H:%M} {text}\n"


class Extension:
    def __init__(self, host, now=datetime.datetime.now):
        self._host = host
        self._now = now
        self._lock = threading.Lock()

    def folder(self) -> str:
        chosen = str(self._host.config.get("notes_folder") or "").strip()
        return chosen or os.path.join(documents(), FOLDER[self._host.lang()])

    def path(self) -> str:
        if self._host.config.get("notes_file") == SINGLE:
            return os.path.join(self.folder(), SINGLE_NAME[self._host.lang()])
        return os.path.join(self.folder(), f"{self._now():%Y-%m-%d}.md")

    def text(self, text, info):
        config = self._host.config
        german = self._host.lang() == "de"
        task, note = after_phrase(text, phrases_of(config.get("notes_task"))), None
        if task is None:
            note = after_phrase(text, phrases_of(config.get("notes_note")))
            if note is None:
                return None
        if not (task or note):
            return self._host.take("Die Notiz war leer" if german else "The note was empty")
        # Anything that goes wrong here raises: the words are typed then, and
        # the message says why.
        try:
            self._add(task or note, task is not None)
        except OSError as e:
            self._host.send("notes_failed", {"code": e.errno})
            raise
        if task:
            return self._host.take("Aufgabe notiert" if german else "Task noted")
        return self._host.take("Notiz gespeichert" if german else "Note saved")

    def _add(self, text: str, task: bool):
        now = self._now()
        path = self.path()
        with self._lock:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            start = ""
            if self._host.config.get("notes_file") == SINGLE:
                start = self._day_heading(path, now)
            elif not os.path.exists(path) or os.path.getsize(path) == 0:
                start = f"# {now:%Y-%m-%d}\n\n"
            elif not self._ends_line(path):
                start = "\n"
            with open(path, "a", encoding="utf-8", newline="\n") as f:
                f.write(start + line_of(text, task, now))
        logger.info(f"{'Task' if task else 'Note'} saved ({len(text)} chars)")

    def _day_heading(self, path: str, now) -> str:
        """The one long file has a heading per day."""
        heading = f"## {now:%Y-%m-%d}"
        try:
            with open(path, encoding="utf-8") as f:
                there = f.read()
        except FileNotFoundError:
            there = ""
        found = re.findall(r"^## .*$", there, re.MULTILINE)
        gap = "" if not there or there.endswith("\n") else "\n"
        if found and found[-1].strip() == heading:
            return gap
        return f"{gap}\n{heading}\n\n" if there else f"{heading}\n\n"

    @staticmethod
    def _ends_line(path: str) -> bool:
        with open(path, "rb") as f:
            f.seek(-1, os.SEEK_END)
            return f.read(1) == b"\n"

    def handle(self, cmd, data):
        if cmd == "notes_where":
            self._host.send("notes_where", {"folder": self.folder(), "path": self.path()})


def activate(host):
    return Extension(host)
