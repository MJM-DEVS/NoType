import importlib.util
import os

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("library_launch", os.path.join(HERE, "..", "backend", "launch.py"))
launch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launch)

LIST = [{"say": "Kalender", "open": "https://calendar.example.com"},
        {"say": "meine Seite", "open": "example.com"},
        {"say": "Projekt-Ordner", "open": r"D:\projekte"},
        {"say": "", "open": "x"}, {"say": "leer", "open": " "}]


def make(entries=LIST, lang="de", fail=False):
    opened = []

    class Host:
        config = {"launch_list": entries}
        take = staticmethod(lambda message: ("taken", message))
    Host.lang = staticmethod(lambda: lang)

    def opener(target):
        if fail:
            raise FileNotFoundError(target)
        opened.append(target)
    return launch.Extension(Host, opener), opened


@pytest.mark.parametrize("said", [
    "Öffne Kalender.", "öffne den Kalender", "Öffne bitte mal den Kalender!", "Starte Kalender",
    "Mach den Kalender auf.", "Mach mir bitte den Kalender auf", "Open the Kalender please",
    "Öffne Kalender, bitte."])
def test_what_counts_as_a_command(said):
    e, opened = make()
    assert e.text(said, {}) == ("taken", "Öffne Kalender")
    assert opened == ["https://calendar.example.com"]


@pytest.mark.parametrize("said", [
    "Kalender", "Öffne die Datei im Anhang.", "Öffne Kalender und schick mir den Termin.",
    "Kannst du den Kalender öffnen?", "Ich öffne Kalender.", "Mach die Tür auf", "Öffne", "Öffne leer",
    "Öffne " + "sehr " * 40 + "Kalender"])
def test_everything_else_is_typed(said):
    e, opened = make()
    assert e.text(said, {}) is None
    assert not opened


def test_a_name_may_start_with_a_filler_and_be_written_differently():
    e, opened = make()
    e.text("Öffne meine Seite", {})
    e.text("Öffne den Projektordner", {})
    assert opened == ["https://example.com", r"D:\projekte"]


def test_what_does_not_open_says_so():
    e, _ = make(fail=True)
    assert e.text("Öffne Kalender", {}) == ("taken", "Kalender ließ sich nicht öffnen")
    e, _ = make(lang="en")
    assert e.text("Open Kalender", {}) == ("taken", "Opening Kalender")


def test_targets(monkeypatch):
    monkeypatch.setenv("NOTYPE_TEST", r"C:\hier")
    assert launch.as_target("example.com/pfad") == "https://example.com/pfad"
    assert launch.as_target("notepad.exe") == "notepad.exe"
    assert launch.as_target("notepad") == "notepad"
    assert launch.as_target("ms-settings:sound") == "ms-settings:sound"
    if os.name == "nt":     # %NAME% is Windows' way of writing it
        assert launch.as_target(r"%NOTYPE_TEST%\a.pdf") == r"C:\hier\a.pdf"


def test_without_a_list_nothing_happens():
    e, _ = make(entries=None)
    assert e.text("Öffne Kalender", {}) is None
