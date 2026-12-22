"""Snippets: a short phrase in a dictation turns into the text behind it.

"Viele Grüße, meine Signatur" types the greeting and the whole signature. The
phrase counts wherever it stands, however Whisper wrote it: case, hyphens and
spaces don't matter.
"""

import datetime
import re

WEEKDAYS = {
    "de": ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"],
    "en": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
}
MONTHS = ["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]
# What can stand in a snippet as {name}, in both languages.
PLACEHOLDERS = {"datum": "date", "date": "date", "uhrzeit": "time", "time": "time",
                "wochentag": "weekday", "weekday": "weekday"}
END = r"[.!?…]"
BETWEEN = r"[^\w.!?\n]{0,4}"     # between the words of a phrase: nothing, a space, a hyphen, "C++ "


def fill(text: str, lang: str, now=None) -> str:
    """{datum}, {uhrzeit}, {wochentag} and their English names. Any other
    word in braces stays as it is."""
    now = now or datetime.datetime.now()
    values = {
        "date": f"{now:%d.%m.%Y}" if lang == "de" else f"{MONTHS[now.month - 1]} {now.day}, {now.year}",
        "time": f"{now:%H:%M}",
        "weekday": WEEKDAYS["de" if lang == "de" else "en"][now.weekday()],
    }

    def value(match):
        kind = PLACEHOLDERS.get(match.group(1).lower())
        return values[kind] if kind else match.group(0)

    return re.sub(r"\{(\w+)\}", value, text)


def entries_of(value) -> list:
    """[(phrase, text)] from the settings, half-filled rows left out."""
    out = []
    for entry in value if isinstance(value, list) else []:
        if not isinstance(entry, dict):
            continue
        say, text = str(entry.get("say") or "").strip(), str(entry.get("text") or "")
        if re.search(r"\w", say) and text.strip():
            out.append((say, text))
    return out


class Snippets:
    def __init__(self, entries, lang="de"):
        self.lang = lang
        self._texts = {}
        patterns = []
        # The longest phrase first: "meine lange Signatur" before "meine Signatur".
        for say, text in sorted(entries, key=lambda e: -len(e[0])):
            words = re.findall(r"\w+", say)
            key = "".join(words).casefold()
            if key in self._texts:
                continue
            self._texts[key] = text
            patterns.append(BETWEEN.join(re.escape(w) for w in words))
        self._find = re.compile(rf"(?<!\w)(?:{'|'.join(patterns)})(?!\w)", re.IGNORECASE) if patterns else None

    def apply(self, text: str, now=None) -> str:
        """The dictation with every phrase replaced. In one pass, so a phrase
        inside a snippet's own text is left alone."""
        if not self._find:
            return text
        out, last = [], 0
        for match in self._find.finditer(text):
            put = self._texts.get("".join(re.findall(r"\w+", match.group(0))).casefold())
            if put is None:
                continue
            put = fill(put, self.lang, now)
            out += [text[last:match.start()], put]
            last = match.end()
            # Whisper ends every dictation with a full stop. After an address,
            # a signature or a finished sentence there is no room for one.
            stop = re.match(rf"{END}+\s*$", text[last:])
            alone = not re.search(r"\w", text[:match.start()])
            if stop and (alone or "\n" in put or not re.search(r"\s", put.strip())
                         or re.search(rf"{END}\s*$", put)):
                last = len(text)
        return "".join(out + [text[last:]])


class Extension:
    def __init__(self, host):
        self._host = host
        self.config_changed()

    def config_changed(self):
        self._snippets = Snippets(entries_of(self._host.config.get("snippets_list")), self._host.lang())

    def text(self, text, info):
        return self._snippets.apply(text)


def activate(host):
    return Extension(host)
