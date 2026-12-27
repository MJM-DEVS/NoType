"""tools/release.py: what may go into a release and what stops one."""

import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import zipfile
from base64 import b64encode
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parent.parent
SETUP, BLOCKMAP, PORTABLE, FEED = "NoType-Setup-9.8.7.exe", "NoType-Setup-9.8.7.exe.blockmap", "NoType-9.8.7-portable.zip", "latest.yml"


def put(root, files):
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))


@pytest.fixture
def rel(tmp_path, monkeypatch):
    """The tool on a small repository of its own, version 9.8.7, already built."""
    spec = importlib.util.spec_from_file_location("release", REPO / "tools" / "release.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    root = tmp_path / "repo"
    lock = {"version": "9.8.7", "packages": {"": {"version": "9.8.7"}, "node_modules/ms": {}, "node_modules/electron": {"dev": True}}}
    source = {
        "electron/main.js": "main\n", "electron/lib/a.js": "a\n", "library/notes/main.js": "notes\n",
        "electron/test/a.test.js": "", "library/notes/tests/a.test.js": "", "electron/installer.nsh": "", "README.md": "",
        "electron/package.json": json.dumps({"version": "9.8.7"}), "electron/package-lock.json": json.dumps(lock),
    }
    put(root, source)
    put(root, {"CHANGELOG.md": "# Changelog\n\n## [Unreleased]\n\n## [9.8.7] - 2030-01-02\n\n### Added\n- New.\n\n## [9.8.6] - 2030-01-01\n\n- Old.\n"})
    blobs = {n: hashlib.sha1(b"blob %d\0" % len(t.encode()) + t.encode()).hexdigest() for n, t in source.items()}
    monkeypatch.setattr(module, "ROOT", root)
    monkeypatch.setattr(module, "tracked", lambda: blobs)
    put(root / "dist/win-unpacked", {
        **{n: "x" for n in module.NEEDED},
        "resources/backend/_internal/faster_whisper/assets/silero_vad_v6.onnx": "x", "locales/en-US.pak": "x", "ffmpeg.dll": "x",
        "resources/elevate.exe": "x", "resources/app/package.json": source["electron/package.json"],
        "resources/app/node_modules/ms/index.js": "x", "resources/app/main.js": "main\n", "resources/app/lib/a.js": "a\n",
        "resources/library/notes/main.js": "notes\n",
    })
    module.app = root / "dist/win-unpacked"
    return module


@pytest.fixture
def built(rel, tmp_path):
    """The folder with the four files."""
    rel.make_zip()
    dist = rel.ROOT / "dist"
    put(dist, {SETUP: "installer", BLOCKMAP: "map"})
    sha = b64encode(hashlib.sha512(b"installer").digest()).decode()
    put(dist, {FEED: f"version: 9.8.7\nfiles:\n  - url: {SETUP}\n    sha512: {sha}\n    size: 9\n"
                     f"path: {SETUP}\nsha512: {sha}\nreleaseDate: '2030-01-02T00:00:00.000Z'\n"})
    return dist


def test_the_version_is_the_same_everywhere(rel, capsys):
    rel.check_version("v9.8.7")
    assert capsys.readouterr().out == "9.8.7\n"
    for tag in ("9.8.7", "v9.8.6", "v9.8.7-beta"):
        with pytest.raises(rel.Wrong, match="the tag is"):
            rel.check_version(tag)
    put(rel.ROOT, {"CHANGELOG.md": "## [Unreleased]\n- New.\n"})
    with pytest.raises(rel.Wrong, match="no dated section"):
        rel.check_version()


def test_a_complete_app_passes(rel):
    rel.check_app(rel.app)
    (rel.app / "resources/app/main.js").write_bytes(b"main\r\n")    # checked out on Windows
    rel.check_app(rel.app)


@pytest.mark.parametrize("name", [
    "resources/backend/backend.exe", "resources/backend/_internal/ctranslate2/cublasLt64_12.dll",
    "resources/backend/_internal/faster_whisper/assets/silero_vad_v6.onnx", "resources/app/lib/a.js", "resources/library/notes/main.js"])
def test_something_is_missing(rel, name):
    (rel.app / name).unlink()
    with pytest.raises(rel.Wrong, match="missing|not packaged"):
        rel.check_app(rel.app)


@pytest.mark.parametrize("name", [
    "notes.txt", ".env", "resources/extensions/x/main.js", "resources/library/x/main.js", "resources/library/notes/tests/a.test.js",
    "resources/app/x.js", "resources/app/node_modules/electron/index.js", "resources/app/lib/a.js"])
def test_something_is_not_from_the_commit(rel, name):
    put(rel.app, {name: "changed"})
    with pytest.raises(rel.Wrong, match=f"not from this commit: {re.escape(name)}"):
        rel.check_app(rel.app)


def test_the_uninstaller_belongs_to_the_installed_app_only(rel):
    with pytest.raises(rel.Wrong, match="Uninstall NoType.exe is missing"):
        rel.check_app(rel.app, installed=True)
    put(rel.app, {"Uninstall NoType.exe": "x"})
    rel.check_app(rel.app, installed=True)
    with pytest.raises(rel.Wrong, match="is in the folder"):
        rel.make_zip()


def test_the_portable_zip_is_one_folder(rel):
    os.utime(rel.app / "ffmpeg.dll", (0, 0))     # before 1980
    rel.make_zip()
    with zipfile.ZipFile(rel.ROOT / "dist" / PORTABLE) as z:
        names = z.namelist()
    assert names[0] == "NoType-9.8.7/" and "NoType-9.8.7/NoType.exe" in names
    assert all(n.startswith("NoType-9.8.7/") for n in names) and not any("Uninstall" in n for n in names)


def test_the_four_files_fit_together(rel, built):
    rel.check_assets(built)
    feed = (built / FEED).read_text()
    for old, new in [("version: 9.8.7", "version: 9.8.6"), ("size: 9", "size: 8"), ("path: NoType-Setup", "path: Setup"),
                     ("- url: NoType-Setup", "- url: Setup"), ("sha512: ", "sha512: A")]:
        put(built, {FEED: feed.replace(old, new, 1)})
        with pytest.raises(rel.Wrong, match="latest.yml has"):
            rel.check_assets(built)
    put(built, {FEED: feed, SETUP: "another one"})
    with pytest.raises(rel.Wrong, match="latest.yml has"):
        rel.check_assets(built)
    (built / BLOCKMAP).unlink()
    with pytest.raises(rel.Wrong, match="blockmap is missing"):
        rel.check_assets(built)


def test_github_has_what_was_built(rel, built):
    assets = [{"name": n, "size": (built / n).stat().st_size, "digest": "sha256:" + hashlib.sha256((built / n).read_bytes()).hexdigest()}
              for n in (SETUP, BLOCKMAP, PORTABLE, FEED)]
    rel.check_uploaded(built, json.dumps({"assets": assets}))
    for wrong in (assets[1:], assets + [{"name": "x", "size": 1, "digest": "sha256:0"}], [{**assets[0], "digest": None}] + assets[1:]):
        with pytest.raises(rel.Wrong, match="GitHub has"):
            rel.check_uploaded(built, json.dumps({"assets": wrong}))


def test_notes(rel, built, tmp_path):
    out = tmp_path / "notes.md"
    rel.notes(built, out)
    text = out.read_text(encoding="utf-8")
    assert "- New." in text and "- Old." not in text      # from the changelog
    for name in (SETUP, PORTABLE):
        assert f"{hashlib.sha256((built / name).read_bytes()).hexdigest()}  {name}" in text
    put(rel.ROOT, {"docs/release-notes/9.8.7.md": "# NoType 9.8.7: A headline\n\nWritten by hand.\n"})
    rel.notes(built, out)
    assert out.read_text(encoding="utf-8").startswith("Written by hand.")
    assert rel.written_notes()[0] == "NoType 9.8.7: A headline"


def test_trying_it_is_for_ci_only(rel, monkeypatch):
    monkeypatch.delenv("CI", raising=False)
    with pytest.raises(rel.Wrong, match="only for a Windows PC in CI"):
        rel.try_it("dist")


def test_notype_accepts_the_settings_it_is_tried_with(rel, tmp_path, monkeypatch):
    """Both readers of settings.json, the backend's and the one of the main process."""
    import config
    file = tmp_path / "settings.json"
    file.write_text(json.dumps(rel.TRY_SETTINGS), encoding="utf-8")
    monkeypatch.setattr(config, "CONFIG_FILE", str(file))
    monkeypatch.setattr(config, "_config", None)
    assert config.load_config() == {**config.DEFAULT_CONFIG, **rel.TRY_SETTINGS}
    assert config.DEFAULT_CONFIG["model_size"] != rel.TRY_SETTINGS["model_size"]
    if not shutil.which("node"):
        pytest.skip("no Node.js for the other reader")
    script = "console.log(JSON.stringify(require(process.argv[1]).loadSettingsFile(process.argv[2])))"
    out = subprocess.run(["node", "-e", script, str(REPO / "electron/lib/settings-file.js"), str(file)], check=True, capture_output=True)
    read = json.loads(out.stdout)
    assert read["config"] == rel.TRY_SETTINGS and read["error"] is None and read["corrupt"] is None


def test_when_it_counts_as_started(rel):
    ready = "[NoType.Engine] INFO: Speech engine ready: {} on CPU (int8)\n"
    assert not rel.started("", "")
    assert not rel.started("INFO: Loading model: tiny (compute_type auto)", "")
    assert rel.started(ready.format("tiny"), "")
    for backend_log, main_log, why in [
        (ready.format("small"), "", "another model: small"),
        (ready.format("tiny"), "ERROR: Config unreadable (not a settings object), kept as settings.json.corrupt", "settings"),
        ("[NoType.Backend] CRITICAL: Backend failed to start", "", "crash"),
        (ready.format("tiny"), "2026-12-27 CRITICAL: Error: x", "crash"),
    ]:
        with pytest.raises(rel.Wrong, match=why):
            rel.started(backend_log, main_log)
