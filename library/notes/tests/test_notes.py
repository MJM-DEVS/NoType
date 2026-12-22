import datetime
import importlib.util
import os

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("library_notes", os.path.join(HERE, "..", "backend", "notes.py"))
notes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(notes)

NOTE, TASK = "Notiz an mich, Neue Notiz, Note to self", "Aufgabe an mich, New task"


class Host:
    def __init__(self, folder, lang="de", **config):
        self.config = {"notes_folder": str(folder), "notes_file": "daily", "notes_note": NOTE, "notes_task": TASK, **config}
        self.sent = []
        self.lang = lambda: lang
        self.send = lambda type, data: self.sent.append((type, data))

    @staticmethod
    def take(message):
        return ("taken", message)


def make(folder, day=22, **config):
    host = Host(folder, **config)
    return notes.Extension(host, now=lambda: datetime.datetime(2026, 12, day, 14, 5)), host


def read(folder, name="2026-12-22.md"):
    with open(os.path.join(folder, name), encoding="utf-8", newline="") as f:
        return f.read()


def test_a_note_and_a_task(tmp_path):
    e, _ = make(tmp_path / "neu")
    assert e.text("Notiz an mich: der Schlüssel liegt im Büro.", {}) == ("taken", "Notiz gespeichert")
    assert e.text("Aufgabe an mich, Rechnung schreiben", {}) == ("taken", "Aufgabe notiert")
    assert read(tmp_path / "neu") == "# 2026-12-22\n\n- 14:05 Der Schlüssel liegt im Büro.\n- [ ] Rechnung schreiben\n"


@pytest.mark.parametrize("said", ["Eine Notiz an mich wäre gut.", "Notizen an mich", "Neue Notizen dazu", "Hallo zusammen."])
def test_everything_else_is_typed(tmp_path, said):
    e, _ = make(tmp_path)
    assert e.text(said, {}) is None
    assert not os.listdir(tmp_path)


def test_an_empty_note_writes_nothing(tmp_path):
    e, _ = make(tmp_path)
    assert e.text("Neue Notiz.", {}) == ("taken", "Die Notiz war leer")
    assert not os.listdir(tmp_path)


def test_one_file_with_a_heading_per_day(tmp_path):
    for day, said in ((21, "Note to self. First."), (21, "Note to self, second."), (22, "New task, third")):
        make(tmp_path, day=day, lang="en", notes_file="single")[0].text(said, {})
    assert read(tmp_path, "Notes.md") == (
        "## 2026-12-21\n\n- 14:05 First.\n- 14:05 Second.\n\n## 2026-12-22\n\n- [ ] Third\n")


def test_what_is_there_stays(tmp_path):
    (tmp_path / "2026-12-22.md").write_text("Mein Tag", encoding="utf-8")
    make(tmp_path)[0].text("Neue Notiz, erste Zeile\n\nzweite Zeile", {})
    assert read(tmp_path) == "Mein Tag\n- 14:05 Erste Zeile\n  zweite Zeile\n"


def test_a_folder_that_is_gone_keeps_the_words(tmp_path):
    (tmp_path / "datei").write_text("", encoding="utf-8")
    e, host = make(tmp_path / "datei" / "drunter")
    with pytest.raises(OSError):
        e.text("Neue Notiz, wichtig", {})
    assert [t for t, _ in host.sent] == ["notes_failed"]


def test_where_they_go(tmp_path):
    e, host = make("")
    e.handle("notes_where", {})
    where = host.sent[0][1]
    assert where["folder"].endswith("NoType Notizen") and os.path.isabs(where["folder"])
    assert where["path"].endswith("2026-12-22.md")
