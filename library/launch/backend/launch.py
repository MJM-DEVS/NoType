"""Voice commands: "Öffne Kalender" opens the calendar instead of typing it.

Only a dictation that is nothing but the command counts, and only for a name
from the user's own list. Everything else is typed as always.
"""

import ctypes
import logging
import os
import re
import sys
import threading

logger = logging.getLogger("NoType.Launch")

FILLER = r"(?:(?:bitte|mal|mir|doch|please|den|die|das|dem|der|mein|meine|meinen|the|my)\s+)*"
BEFORE = re.compile(rf"^(?:öffnen?|oeffne|starten?|open|start|launch)\s+{FILLER}(.+)$", re.IGNORECASE)
AROUND = re.compile(rf"^mache?\s+{FILLER}(.+?)\s+auf$", re.IGNORECASE)      # "Mach den Kalender auf"
POLITE = re.compile(r"[\s,]+(?:bitte|please)$", re.IGNORECASE)
WAIT = 1.5      # how long the overlay waits to hear that something didn't open


def plain(name: str) -> str:
    """What a name comes down to: letters and digits, however it was written."""
    return "".join(re.findall(r"\w+", name)).casefold()


def wanted(text: str) -> list:
    """The names the dictation may ask to open, the shortest reading last.
    Empty when it is no command. "Öffne meine Seite" can mean "meine Seite"
    as well as "Seite"."""
    said = POLITE.sub("", re.sub(r"[\s.!?…]+$", "", text.strip()))
    found = []
    for pattern in (BEFORE, AROUND):
        match = pattern.match(said)
        if match:
            tail = said[re.match(r"\S+\s+", said).end():]
            if pattern is AROUND:
                tail = re.sub(r"\s+auf$", "", tail, flags=re.IGNORECASE)
            while tail:
                found.append(tail)
                if len(tail) <= len(match.group(1)):
                    break
                tail = re.sub(r"^\S+\s+", "", tail)
    return found


def entries_of(value) -> dict:
    """{plain name: (name, target)} from the settings."""
    out = {}
    for entry in value if isinstance(value, list) else []:
        if not isinstance(entry, dict):
            continue
        say, target = str(entry.get("say") or "").strip(), str(entry.get("open") or "").strip().strip('"')
        if plain(say) and target:
            out.setdefault(plain(say), (say, target))
    return out


def as_target(target: str) -> str:
    """What Windows is asked to open. "example.com" is meant as a web page."""
    target = os.path.expandvars(os.path.expanduser(target))
    if (re.match(r"^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(/\S*)?$", target, re.IGNORECASE)
            and not re.search(r"\.(exe|lnk|bat|cmd|msc|url)$", target, re.IGNORECASE)
            and not os.path.exists(target)):
        return "https://" + target
    return target


def open_target(target: str):
    """Opens a page, file, folder or program like a double click would."""
    if sys.platform.startswith("win"):
        ctypes.windll.ole32.CoInitialize(None)      # some of the shell's handlers ask for it
        _allow_foreground()
    os.startfile(target)


def _allow_foreground():
    """A program started from the background may only blink in the taskbar.
    Windows lets whoever sent the last input bring a window to the front, so
    a mouse event goes out that moves nothing."""
    try:
        class Mouse(ctypes.Structure):
            _fields_ = [("dx", ctypes.c_long), ("dy", ctypes.c_long), ("data", ctypes.c_ulong),
                        ("flags", ctypes.c_ulong), ("time", ctypes.c_ulong), ("extra", ctypes.c_void_p)]

        class Input(ctypes.Structure):
            _fields_ = [("type", ctypes.c_ulong), ("mouse", Mouse)]     # type 0: a mouse
        event = Input()
        if not ctypes.windll.user32.SendInput(1, ctypes.byref(event), ctypes.sizeof(event)):
            logger.debug("Windows did not take the event")
    except Exception as e:
        logger.debug(f"No way to the front: {e}")


class Extension:
    def __init__(self, host, opener=open_target):
        self._host = host
        self._open = opener
        self.config_changed()

    def config_changed(self):
        self._entries = entries_of(self._host.config.get("launch_list"))

    def text(self, text, info):
        if not self._entries or len(text) > 120:
            return None
        for name in wanted(text):
            if plain(name) in self._entries:
                return self._go(*self._entries[plain(name)])
        return None

    def _go(self, name, target):
        failed = []

        def run():
            try:
                self._open(as_target(target))
            except Exception as e:
                failed.append(e)
                logger.warning(f"Could not open an entry: {type(e).__name__}")

        # Opening can hang on a drive that is gone. The overlay doesn't.
        thread = threading.Thread(target=run, daemon=True)
        thread.start()
        thread.join(WAIT)
        german = self._host.lang() == "de"
        if failed:
            return self._host.take(f"{name} ließ sich nicht öffnen" if german else f"Couldn’t open {name}")
        return self._host.take(f"Öffne {name}" if german else f"Opening {name}")


def activate(host):
    return Extension(host)
