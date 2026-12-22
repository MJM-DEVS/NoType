"""Extensions in the backend: loading, the hooks, and that nothing an
extension does gets in the way of dictating."""

import json

import pytest

import extensions
from extensions import Extensions, Host, folders_from

ENTRY = """
class Hooks:
    def __init__(self, host):
        self.host = host
        host.config["probe_seen"] = []
    def start(self): self.host.config["probe_seen"].append("start")
    def shutdown(self): self.host.config["probe_seen"].append("shutdown")
    def dictation(self, speaking): raise RuntimeError("oh no")
    def handle(self, cmd, data): self.host.send("probe_answer", [cmd, data])

def activate(host):
    return Hooks(host)
"""


def folder(tmp_path, name="probe", entry=ENTRY, **manifest):
    root = tmp_path / name
    (root / "backend").mkdir(parents=True)
    raw = {"id": name, "api": extensions.API, "version": "1.0.0", "backend": "backend/extension.py", **manifest}
    (root / extensions.MANIFEST).write_text(json.dumps(raw), encoding="utf-8")
    (root / "backend" / "extension.py").write_text(entry, encoding="utf-8")
    return str(root)


def load(folders, config=None, sent=None):
    config = {} if config is None else config
    sent = [] if sent is None else sent
    make = lambda f: Host(f, lambda t, d=None: sent.append((t, d)), config, None, dict, str, "")  # noqa: E731
    return Extensions(folders, make, config), config, sent


def test_folders_from_the_command_line():
    assert folders_from(["backend.exe"]) == []
    assert folders_from(["backend.py", "--extension", "a b", "--extension", "c"]) == ["a b", "c"]
    assert folders_from(["backend.py", "--extension"]) == []


def test_defaults_fill_gaps_but_never_replace_a_setting(tmp_path):
    path = folder(tmp_path, config={"probe_days": 30, "probe_on": True})
    _, config, _ = load([path], {"probe_days": 7})
    assert config["probe_days"] == 7 and config["probe_on"] is True


def test_commands_go_by_prefix(tmp_path):
    ext, _, sent = load([folder(tmp_path, prefix="pro_")])
    assert ext.handle("pro_list", {"n": 1}) is True
    assert sent == [("probe_answer", ["pro_list", {"n": 1}])]
    assert ext.handle("probe_list", {}) is False
    assert ext.handle("save_config", {}) is False


def test_an_extension_that_raises_does_not_reach_the_dictation(tmp_path):
    ext, config, _ = load([folder(tmp_path)])
    ext.call("dictation", True)
    ext.call("no_such_hook")
    ext.call("start")
    assert config["probe_seen"] == ["start"]


def test_a_broken_one_is_named_and_the_others_run(tmp_path):
    good = folder(tmp_path)
    broken = folder(tmp_path, "kaputt", entry="import gibt_es_nicht\n")
    old = folder(tmp_path, "alt", api=extensions.API + 1)
    ext, config, _ = load([broken, str(tmp_path / "fehlt"), old, good])
    assert ext.failed == ["kaputt", "fehlt", "alt"]
    ext.call("start")
    assert config["probe_seen"] == ["start"]


def test_one_without_a_backend_part_is_no_failure(tmp_path):
    ext, _, _ = load([folder(tmp_path, backend=None)])
    assert ext.failed == [] and ext.handle("probe_x", {}) is False


def test_shutdown_only_once(tmp_path):
    ext, config, _ = load([folder(tmp_path)])
    ext.shutdown()
    ext.shutdown()
    assert config["probe_seen"] == ["shutdown"]


def test_its_modules_never_take_the_place_of_ours(tmp_path):
    """config.py in the extension's folder: NoType's own is meant everywhere."""
    path = folder(tmp_path, entry="import config\ndef activate(host):\n    host.config['which'] = config.__file__\n")
    (tmp_path / "probe" / "backend" / "config.py").write_text("", encoding="utf-8")
    import config as own
    _, config, _ = load([path])
    assert config["which"] == own.__file__


TEXT = """
class Hooks:
    def __init__(self, host): self.host = host
    def text(self, text, info): return %s

def activate(host):
    return Hooks(host)
"""


def test_a_dictation_goes_from_one_to_the_next(tmp_path):
    ext, _, _ = load([folder(tmp_path, "eins", entry=TEXT % "text + ' eins'"),
                      folder(tmp_path, "zwei", entry=TEXT % "text + ' ' + info['language']")])
    assert ext.edit("Hallo", {"language": "de"}) == ("Hallo eins de", None)


@pytest.mark.parametrize("answer", ["None", "''", "'   '", "7", "1 / 0", "info.clear() or info['language']"])
def test_the_words_never_get_lost(tmp_path, answer):
    ext, _, _ = load([folder(tmp_path, "eins", entry=TEXT % answer), folder(tmp_path, "zwei", entry=TEXT % "text + '!'")])
    assert ext.edit("Hallo", {"language": "de"}) == ("Hallo!", None)


def test_a_failing_hook_does_not_put_the_words_in_the_log(tmp_path, caplog):
    ext, _, _ = load([folder(tmp_path, entry=TEXT % "int(text)")])
    ext.edit("streng geheim", {})
    assert "ValueError" in caplog.text and "geheim" not in caplog.text


def test_the_first_to_take_a_dictation_has_it(tmp_path):
    ext, _, _ = load([folder(tmp_path, "eins", entry=TEXT % "self.host.take('Notiert')"),
                      folder(tmp_path, "zwei", entry=TEXT % "text + '!'")])
    text, taken = ext.edit("Notiz Milch", {})
    assert text == "Notiz Milch" and taken.message == "Notiert"
